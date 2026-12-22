import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #974: destroy() called from a callback, or from a page listener for the input's DOM change or
// input event, ends the slider at once, but the code that fired it still has work to do. On 2.6.3
// that work ran on the nulled fields and threw. Measured on 2.6.3, with either jQuery build:
//
//   gesture                          destroy() from onChange   from onFinish   from DOM change/input
//   click on the track               throws                    quiet           throws
//   drag, the move is drawn          quiet                     quiet           throws
//   release that draws the last move throws                    quiet           throws
//   arrow key                        throws                    quiet           throws
//   press right after a track click  throws                    quiet           throws
//
//   destroy() from onFinish also throws on a release that draws an arrow key or a click on the
//   track made while the handle was held.
//   destroy() from onUpdate: quiet when page code calls update() or reset(); throws when onChange
//   or a DOM change/input listener calls them, on every gesture above but the drag whose move is
//   drawn.
//
// No later callback of the slider ever fired, because the error came first. Now nothing is thrown
// and still nothing fires. Three guards do it, and each has a row below that only it can turn green:
//   - callOnChange():  a drawn drag move, destroy() from a DOM change listener;
//   - callOnFinish():  a click or an arrow key, destroy() from onChange;
//   - pointerUp():     a release that draws the last move, destroy() from onChange.
//
// The "quiet" rows were right on 2.6.3 as well (characterization). They hold as long as nothing
// after a callback reads a field that destroy() nulls. Bug caught by them: a line that does,
// after the callbacks in drawHandles() (`this.is_finish = this.options.disable && false;`), or,
// for the drag and the release with destroy() from onFinish, after the callback in pointerUp()
// (`this.dragging = this.options.disable && false;`), or, for destroy() from onUpdate, after the
// callback in init() (`if (this.options.disable) { this.no_op = 1; }`).
//
// jsdom has no layout, so the geometry is stubbed the way press-before-click-drawn.test.mjs does
// it: a 600 px track with 20 px handles. The slider redraws from a timer or an animation frame,
// and an error thrown there does not reach the test. So a redraw here is a direct call of
// updateScene(), the function the timer and the frame call, and every event goes through a
// jQuery trigger: either way the error is thrown into the test, which collects it.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const RIGHT = 39;
const SINGLE = { min: 0, max: 10, step: 1, from: 5 };
const INTERVAL = { type: 'double', min: 0, max: 10, step: 1, from: 3, to: 5, drag_interval: true };

/** Pixels on the 600 px track: the centre of a 20 px handle that stands at 2, 4, 5, 7 and 8 of 0 to 10. */
const AT_2 = 126, AT_4 = 242, AT_5 = 300, AT_7 = 416, AT_8 = 474;

const destroy = (slider) => slider.destroy();

/**
 * One slider on one jsdom page. `hooks` maps a callback or a DOM event of the input to what its
 * first call runs, once ({ onChange: destroy }). `heard` holds every callback and DOM event since
 * the build, a DOM event with the value the input shows at that moment, and `errors` every message
 * thrown by an event, a redraw or a method call.
 */
function build(t, jquery, options, hooks = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="wrap"><input></div></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => window.close());
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  const $ = window.jQuery;
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');
  $.fn.outerWidth = function () {
    const cls = ` ${this[0].className || ''} `;
    if (cls === ' irs ') return 600;
    return cls.includes(' irs-handle ') ? 20 : 40;
  };
  $.fn.offset = function () { return { left: 0, top: 0 }; };

  const input = window.document.querySelector('input');
  const heard = [];
  const errors = [];
  const pending = { ...hooks };
  let slider;
  const hear = (name, text) => {
    heard.push(text);
    const action = pending[name];
    if (action) { delete pending[name]; action(slider, $, input, heard); }
  };
  const pair = (r) => (options.type === 'double' ? `${r.from};${r.to}` : `${r.from}`);
  $(input).ionRangeSlider({
    ...options,
    onChange: (r) => hear('onChange', `onChange ${pair(r)}`),
    onFinish: (r) => hear('onFinish', `onFinish ${pair(r)}`),
    onUpdate: (r) => hear('onUpdate', `onUpdate ${pair(r)}`)
  });
  slider = $.data(input, 'ionRangeSlider');
  $(input).on('change input', (e) => hear(e.type, `dom ${e.type} ${input.value}`));

  const attempt = (run) => { try { run(); } catch (e) { errors.push(e.message); } };
  /** The newest slider's element; the parts of a destroyed slider are gone from the page. */
  const part = (selector) => $(`.irs ${selector}`).first();
  const s = {
    slider,
    $,
    heard,
    errors,
    value: () => input.value,
    /** Adds hooks after the build, for a row that needs a drawn gesture before the one it tests. */
    hook: (more) => { Object.assign(pending, more); },
    hooked: () => Object.keys(pending).length === 0,
    handedBack: () => $('.irs').length === 0 && !$.data(input, 'ionRangeSlider'),
    press: (selector, pageX) => attempt(() => part(selector).trigger($.Event('mousedown', { pageX }))),
    move: (pageX) => attempt(() => $(window.document.body).trigger($.Event('mousemove', { pageX }))),
    /** The release goes to the handle while there is one, and to the page once it is removed. */
    release: () => attempt(() => {
      const handle = part('.irs-handle');
      (handle.length ? handle : $(window.document.body)).trigger('mouseup');
    }),
    key: (which) => attempt(() => { part('.irs-line').trigger('focus').trigger($.Event('keydown', { which })); }),
    redraw: (of = slider) => attempt(() => of.updateScene()),
    /** A method called by page code. */
    call: (method, arg) => attempt(() => slider[method](arg))
  };
  return s;
}

/**
 * The five gestures on SINGLE. `value` is what each leaves in the input, `all` everything it is
 * heard to do up to its first onFinish.
 */
const GESTURES = {
  'a click on the track': {
    value: '2',
    all: ['dom change 2', 'dom input 2', 'onChange 2', 'onFinish 2'],
    run: (s) => {
      s.press('.irs-line', AT_2);
      s.redraw();
    }
  },
  'a drag whose move is drawn': {
    value: '7',
    all: ['dom change 7', 'dom input 7', 'onChange 7', 'onFinish 7'],
    run: (s) => {
      s.press('.irs-handle', AT_5);
      s.move(AT_7);
      s.redraw();
      s.release();
    }
  },
  'a release that draws the last move': {
    value: '7',
    all: ['dom change 7', 'dom input 7', 'onChange 7', 'onFinish 7'],
    run: (s) => {
      s.press('.irs-handle', AT_5);
      s.move(AT_7);
      assert.equal(s.value(), '5', 'setup: the move is not drawn before the release');
      s.release();
    }
  },
  'an arrow key': {
    value: '6',
    all: ['dom change 6', 'dom input 6', 'onChange 6', 'onFinish 6'],
    run: (s) => {
      s.key(RIGHT);
      s.redraw();
    }
  },
  'a press on the handle before the click on the track is drawn': {
    value: '2',
    all: ['dom change 2', 'dom input 2', 'onChange 2', 'onFinish 2'],
    run: (s) => {
      s.press('.irs-line', AT_2);
      assert.equal(s.value(), '5', 'setup: the click is not drawn before the press');
      s.press('.irs-handle', AT_5);
      s.release();
    }
  }
};

/**
 * How much of a gesture's `all` is heard when destroy() is called from each place: everything up
 * to that place and nothing after it. From a change listener the input event of the same value
 * change still arrives, as on 2.6.3. Without a new slider on the input it carries the same value;
 * with one it carries the new slider's (see the rows that build one).
 */
const UP_TO = { onChange: 3, onFinish: 4, change: 2, input: 2 };

for (const jquery of Object.keys(JQUERY)) {
  /**
   * The end of a destroyed slider: no error, the literal log, the value, the input handed back. The
   * log is what proves "no later callback". No redraw is sent to the destroyed slider here: after a
   * pointer or key gesture nothing is left for it to draw, and in the onUpdate rows init() itself
   * calls updateScene() after the callback.
   */
  const quietEnd = (s, expected, value) => {
    assert.equal(s.hooked(), true, 'setup: every hook ran');
    assert.deepEqual(s.errors, []);
    assert.deepEqual(s.heard, expected);
    assert.equal(s.value(), value);
    assert.equal(s.handedBack(), true, 'no container and no slider in the data of the input');
  };

  const quiet = (gesture, where) => {
    const from = where.startsWith('on') ? where : `a DOM ${where} listener`;
    test(`#974 (jQuery ${jquery}): ${gesture}, destroy() from ${from}: no error, no later callback`, (t) => {
      const { value, all, run } = GESTURES[gesture];
      const s = build(t, jquery, SINGLE, { [where]: destroy });
      run(s);
      quietEnd(s, all.slice(0, UP_TO[where]), value);
    });
  };

  // Bug caught: the guard of callOnFinish() removed (click, arrow key and early press, from
  // onChange and change), of callOnChange() removed (every gesture, from change) or of pointerUp()
  // removed (the release, from onChange and change): an error is thrown. The other rows are
  // characterization, see the top of the file.
  for (const gesture of Object.keys(GESTURES)) {
    for (const where of ['onChange', 'onFinish', 'change']) quiet(gesture, where);
  }

  // Both DOM events fire back to back before callOnChange(), so one gesture is enough for the
  // second. Bug caught, and by this row alone when the input event is still sent: the options
  // checked between the two triggers in drawHandles() instead of in callOnChange(). That check
  // sees a destroy() from the change listener and misses one from the input listener.
  quiet('a drag whose move is drawn', 'input');

  // destroy() from onUpdate, update() and reset() called by page code. Right on 2.6.3 as well
  // (characterization). Bug caught: a line after callOnUpdate() in init() that reads the options
  // (`if (this.options.disable) { this.no_op = 1; }`), or the options check of updateScene()
  // removed: init() ends with a call of it.
  for (const [name, run, expected, value] of [
    ['update({from: 8}) from page code', (s) => s.call('update', { from: 8 }), ['onUpdate 8'], '8'],
    ['reset() from page code', (s) => s.call('reset'), ['onUpdate 5'], '5'],
    ['update({from: 8}) from page code while the handle is held', (s) => {
      s.press('.irs-handle', AT_5);
      assert.equal(s.slider.is_active, true, 'setup: the handle is held');
      s.call('update', { from: 8 });
      s.move(AT_7);
      s.release();
    }, ['onUpdate 8'], '8']
  ]) {
    test(`#974 (jQuery ${jquery}): ${name}, destroy() from onUpdate: no error, no later callback`, (t) => {
      const s = build(t, jquery, SINGLE, { onUpdate: destroy });
      run(s);
      quietEnd(s, expected, value);
    });
  }

  // The same one level deeper: the draw of the click goes on after the update() that its onChange
  // made. Bug caught: the guard of callOnFinish() removed; on 2.6.3 this threw.
  test(`#974 (jQuery ${jquery}): a click on the track whose onChange calls update(), destroy() from onUpdate: no error, no later callback`, (t) => {
    const s = build(t, jquery, SINGLE, { onChange: (slider) => slider.update({}), onUpdate: destroy });
    s.press('.irs-line', AT_2);
    s.redraw();
    quietEnd(s, ['dom change 2', 'dom input 2', 'onChange 2', 'onUpdate 2'], '2');
  });

  // reset() between a click on the track and its draw. The slider stands on 7 first, so the draw
  // that follows the reset changes the value (7 to 5) and the page hears a change event. That draw
  // skips callOnChange() (it is an update's) and still has the click's onFinish to fire. Bug
  // caught: the guard of callOnFinish() removed; on 2.6.3 this threw.
  test(`#974 (jQuery ${jquery}): reset() before a click on the track is drawn, destroy() from a DOM change listener: no error, no later callback`, (t) => {
    const s = build(t, jquery, SINGLE);
    s.press('.irs-line', AT_7);
    s.redraw();
    assert.equal(s.value(), '7', 'setup: the slider stands on 7');
    s.heard.length = 0;
    s.hook({ change: destroy });
    s.press('.irs-line', AT_2);
    assert.equal(s.value(), '7', 'setup: the click is not drawn before the reset');
    s.call('reset');
    quietEnd(s, ['onUpdate 5', 'dom change 5', 'dom input 5'], '5');
  });

  // The release of an interval drag puts min_interval back right after its draw, before it looks
  // at the container. Bug caught: the guard of pointerUp() placed below
  // restoreOriginalMinInterval(), which writes to the nulled options.
  test(`#974 (jQuery ${jquery}): a release that draws the last move of an interval drag, destroy() from onChange: no error, no later callback`, (t) => {
    const s = build(t, jquery, INTERVAL, { onChange: destroy });
    s.press('.irs-bar', AT_4);
    s.move(AT_7);
    assert.equal(s.value(), '3;5', 'setup: the move is not drawn before the release');
    s.release();
    quietEnd(s, ['dom change 6;8', 'dom input 6;8', 'onChange 6;8'], '6;8');
  });

  // An arrow key pressed while the handle is held, drawn by the release: the onFinish of the key
  // runs inside that draw. Bug caught: the guard of pointerUp() removed; on 2.6.3 this threw, as
  // did a click on the track made while the handle is held, which takes the same route.
  test(`#974 (jQuery ${jquery}): a release that draws an arrow key, destroy() from onFinish: no error, no later callback`, (t) => {
    const s = build(t, jquery, SINGLE, { onFinish: destroy });
    s.press('.irs-handle', AT_5);
    s.key(RIGHT);
    assert.equal(s.value(), '5', 'setup: the key is not drawn before the release');
    s.release();
    quietEnd(s, ['dom change 6', 'dom input 6', 'onChange 6', 'onFinish 6'], '6');
  });

  // destroy() and a new slider on the same input, inside the callback. The new slider starts on
  // the value the page gives it, hears nothing of the old gesture, and answers the next one; the
  // old slider stays silent. Bug caught: a guard that asks the input for its slider
  // (`if (!$.data(this.$cache.input[0], "ionRangeSlider"))` in callOnFinish()) and not this
  // instance: the input has a slider again, so the old one goes on and throws.
  // From a change listener the input event of the old change comes after the new slider is built,
  // so it carries the new slider's value, 4.
  for (const [gesture, where, expected] of [
    ['a click on the track', 'onChange', ['dom change 2', 'dom input 2', 'onChange 2']],
    ['a release that draws the last move', 'onChange', ['dom change 7', 'dom input 7', 'onChange 7']],
    ['an arrow key', 'onChange', ['dom change 6', 'dom input 6', 'onChange 6']],
    ['a click on the track', 'change', ['dom change 2', 'dom input 4']],
    ['a release that draws the last move', 'change', ['dom change 7', 'dom input 4']],
    ['an arrow key', 'change', ['dom change 6', 'dom input 4']]
  ]) {
    const from = where === 'change' ? 'a DOM change listener' : where;
    test(`#974 (jQuery ${jquery}): ${gesture}, destroy() and a new slider from ${from}: the new slider answers the next click, the old one stays silent`, (t) => {
      const s = build(t, jquery, SINGLE, {
        [where]: (slider, $, input, heard) => {
          slider.destroy();
          $(input).ionRangeSlider({
            ...SINGLE,
            from: 4,
            onChange: (r) => heard.push(`new onChange ${r.from}`),
            onFinish: (r) => heard.push(`new onFinish ${r.from}`)
          });
        }
      });
      GESTURES[gesture].run(s);
      assert.deepEqual(s.errors, []);
      assert.deepEqual(s.heard, expected);
      assert.equal(s.value(), '4', 'the new slider wrote its own start value');

      const next = s.$.data(s.$('input')[0], 'ionRangeSlider');
      assert.notEqual(next, s.slider, 'setup: the input has the new slider');
      s.heard.length = 0;
      s.press('.irs-line', AT_8);
      s.redraw(next);
      s.release();
      assert.deepEqual(s.errors, []);
      assert.deepEqual(s.heard, ['dom change 8', 'dom input 8', 'new onChange 8', 'new onFinish 8']);
      assert.equal(s.value(), '8');
    });
  }
}
