import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #985: a jQuery listener for the input's change or input event calls update(). On 2.6.4 the slider
// fired both events first and stored the value it had just reported (old_from, old_to) after them.
// The redraw inside update() found the old value still stored and fired the same events again, which
// ran the listener again: about 600 rebuilds, then a RangeError. Two sliders that copied their value
// to each other looped as one slider did. The redraw inside the listener's update() also cleared
// is_update and is_resize, so onChange fired after the page's own update({from: 70}), and after a
// resize whose redraw changed the value.
//
// Now a redraw does not report the pair whose events are being fired at that moment (sent_from,
// sent_to), and whether onChange is due is decided before the events. After a click, a key or a drag the
// rest stays as on 2.6.4: a listener that sets another value once, one that goes back to the value before
// the change, and a single listener that throws.
//
// Bugs caught, by group:
//   - "keeps the value", "linked": the comparison with sent_from and sent_to removed (the same change
//     is reported again, up to the listener's limit of calls);
//   - "double": the same, and the comparison of only one of the two (a change of the other value is lost);
//   - "goes back", "undo": old_from and old_to stored before the events (the value gone back to is
//     reported too, and an undo listener never ends);
//   - "twice", "throws": sent_from and sent_to not cleared after the events (a later change is lost);
//   - "page's own": `!this.is_update` read after the events (onChange fires);
//   - "resize": `!this.is_resize` read after the events (onChange fires);
//   - "limit": the row of the page's own update() catches what "page's own" catches; the click was
//     right on 2.6.4 as well (characterization, see the row);
//   - "leaves the slider alone": the change or the input trigger removed.
// The rows of "goes back", "undo", "twice", "throws" and "leaves the slider alone" were right on 2.6.4 as
// well (characterization).
//
// Two facts about the order, both pinned below. The redraw inside the listener's update() is the one
// that finds the click or the key waiting for its onFinish, so onFinish comes before the onChange of
// the same gesture. And an event or a callback that follows the listener's update() carries the value
// the listener set, because the slider and the input hold that value by then.
//
// The listeners are persistent: they answer every event, and stop calling the slider after CAP calls.
// So a loop shows up as a wrong list of events and not as a stack overflow.
//
// jsdom has no layout, so the geometry is stubbed the way destroy-in-callback.test.mjs does it: 20 px
// handles on a 600 px track. A redraw is a direct call of updateScene(), the function the idle timer
// and the animation frame call.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const RIGHT = 39;
const CAP = 10;
const SINGLE = { min: 0, max: 100, from: 30 };
const DOUBLE = { type: 'double', min: 0, max: 100, from: 20, to: 60 };
/**
 * The start value sits off the step scale, and a width change settles it once more: built at 600 px
 * it reads -0.4, a resize to 400 px takes it to -0.3. So this resize changes the value.
 */
const SETTLES = { min: -1.15, max: -0.15, step: 0.9, from: -0.75 };

/** Pixels on the 600 px track: the centre of a 20 px handle that stands at 30, 71 and 80 of 0 to 100. */
const AT_30 = 184, AT_71 = 422, AT_80 = 474;

/** One jsdom page per jQuery build with the layout stub. All its sliders write into one log, `heard`. */
function page(t, jquery) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => window.close());
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  const $ = window.jQuery;
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');
  let track = 600;
  $.fn.outerWidth = function () {
    const cls = ` ${this[0].className || ''} `;
    if (cls === ' irs ') return track;
    return cls.includes(' irs-handle ') ? 20 : 40;
  };
  $.fn.offset = function () { return { left: 0, top: 0 }; };
  const heard = [];

  /**
   * Builds and draws a slider. Its callbacks and the DOM events of its input go to `heard`, each with
   * the value it carries: 'onChange 71', 'change 71', and with `name` in front when there is one.
   */
  function build(options, name = '') {
    const wrap = window.document.createElement('div');
    window.document.body.appendChild(wrap);
    const input = window.document.createElement('input');
    wrap.appendChild(input);
    const hear = (type, value) => heard.push(`${name}${type} ${value}`);
    const record = (type) => (r) => hear(type, options.type === 'double' ? `${r.from};${r.to}` : `${r.from}`);
    $(input).ionRangeSlider({
      ...options, onChange: record('onChange'), onFinish: record('onFinish'), onUpdate: record('onUpdate')
    });
    const slider = $.data(input, 'ionRangeSlider');
    $(input).on('change input', (e) => hear(e.type, input.value));

    const redraw = () => slider.updateScene();
    const release = () => { $(window.document.body).trigger('mouseup'); };
    return {
      slider,
      value: () => input.value,
      /** A persistent listener: `action` runs on every `type` event of the input, CAP times at most. */
      listen: (type, action) => {
        let calls = 0;
        $(input).on(type, () => {
          calls += 1;
          if (calls <= CAP) action(slider, input);
        });
      },
      click: (pageX) => {
        slider.$cache.line.trigger($.Event('mousedown', { pageX }));
        redraw();
      },
      key: (which) => {
        slider.$cache.line.trigger('focus').trigger($.Event('keydown', { which }));
        redraw();
      },
      /** A press on `handle` at `from`, one move to `to` and its redraw, the release. */
      drag: (handle, from, to) => {
        slider.$cache[handle].trigger($.Event('mousedown', { pageX: from }));
        slider.$cache.body.trigger($.Event('mousemove', { pageX: to }));
        redraw();
        release();
      },
      release,
      /** The container gets another width, and the idle timer notices it. */
      resize: (px) => { track = px; redraw(); }
    };
  }
  return { build, heard };
}

const keep = (slider) => slider.update({});
const limit = (slider, input) => { if (Number(input.value) > 50) slider.update({ from: 50 }); };

for (const jquery of Object.keys(JQUERY)) {
  /** One slider, one persistent listener, one action: the whole log and the value in the input. */
  const row = (title, { config = SINGLE, start, on, listener, run, heard, value }) => {
    test(`#985 (jQuery ${jquery}): ${title}`, (t) => {
      const p = page(t, jquery);
      const s = p.build(config);
      assert.equal(s.value(), start, 'setup: the start value');
      assert.deepEqual(p.heard, [], 'setup: the build is not heard');
      s.listen(on, listener);
      run(s);
      assert.deepEqual(p.heard, heard);
      assert.equal(s.value(), value);
    });
  };

  // ---- the listener keeps the value ------------------------------------------------------------

  for (const [name, run, value, expected] of [
    ['a click', (s) => s.click(AT_71), '71', {
      change: ['change 71', 'onUpdate 71', 'onFinish 71', 'input 71', 'onChange 71'],
      input: ['change 71', 'input 71', 'onUpdate 71', 'onFinish 71', 'onChange 71']
    }],
    ['an arrow key', (s) => s.key(RIGHT), '31', {
      change: ['change 31', 'onUpdate 31', 'onFinish 31', 'input 31', 'onChange 31'],
      input: ['change 31', 'input 31', 'onUpdate 31', 'onFinish 31', 'onChange 31']
    }],
    ['a drag and its release', (s) => s.drag('s_single', AT_30, AT_71), '71', {
      change: ['change 71', 'onUpdate 71', 'input 71', 'onChange 71', 'onFinish 71'],
      input: ['change 71', 'input 71', 'onUpdate 71', 'onChange 71', 'onFinish 71']
    }]
  ]) {
    for (const on of ['change', 'input']) {
      row(`keeps the value: ${name}, update({}) from the ${on} event: one change, one input, one onChange`, {
        start: '30', on, listener: keep, run, heard: expected[on], value
      });
    }
  }

  for (const [on, heard] of [
    ['change', ['onUpdate 70', 'change 70', 'onUpdate 70', 'input 70']],
    ['input', ['onUpdate 70', 'change 70', 'input 70', 'onUpdate 70']]
  ]) {
    row(`page's own update(): update({from: 70}), update({}) from the ${on} event: one change, one input, no onChange`, {
      start: '30', on, listener: keep, run: (s) => s.slider.update({ from: 70 }), heard, value: '70'
    });
  }

  // The listener answers from the reset() on: an earlier update({}) would make the clicked value the
  // one reset() goes back to.
  test(`#985 (jQuery ${jquery}): page's own reset(): after a click, update({}) from the change event: one change, one input, no onChange`, (t) => {
    const p = page(t, jquery);
    const s = p.build(SINGLE);
    s.click(AT_71);
    assert.equal(s.value(), '71', 'setup: the click');
    p.heard.length = 0;
    s.listen('change', keep);
    s.slider.reset();
    assert.deepEqual(p.heard, ['onUpdate 30', 'change 30', 'onUpdate 30', 'input 30']);
    assert.equal(s.value(), '30');
  });

  // ---- a double type slider --------------------------------------------------------------------

  for (const [name, run, value, heard] of [
    ['a click that moves from', (s) => s.click(AT_30), '30;60',
      ['change 30;60', 'onUpdate 30;60', 'onFinish 30;60', 'input 30;60', 'onChange 30;60']],
    ['a click that moves to', (s) => s.click(AT_80), '20;80',
      ['change 20;80', 'onUpdate 20;80', 'onFinish 20;80', 'input 20;80', 'onChange 20;80']],
    ['the page\'s own update({from: 30})', (s) => s.slider.update({ from: 30 }), '30;60',
      ['onUpdate 30;60', 'change 30;60', 'onUpdate 30;60', 'input 30;60']],
    ['the page\'s own update({to: 80})', (s) => s.slider.update({ to: 80 }), '20;80',
      ['onUpdate 20;80', 'change 20;80', 'onUpdate 20;80', 'input 20;80']]
  ]) {
    row(`double: ${name}, update({}) from the change event: one change, one input`, {
      config: DOUBLE, start: '20;60', on: 'change', listener: keep, run, heard, value
    });
  }

  // The listener moves the handle the click did not move, so one value of the pair stays the same.
  // Bugs caught: only sent_from compared (the first row), only sent_to compared (the second one): the
  // new pair is not reported.
  for (const [name, run, listener, value, heard] of [
    ['a click that moves from, update({to: 50})', (s) => s.click(AT_30), (slider) => slider.update({ to: 50 }), '30;50',
      ['change 30;60', 'onUpdate 30;50', 'change 30;50', 'onUpdate 30;50', 'onFinish 30;50', 'input 30;50', 'input 30;50', 'onChange 30;50']],
    ['a click that moves to, update({from: 30})', (s) => s.click(AT_80), (slider) => slider.update({ from: 30 }), '30;80',
      ['change 20;80', 'onUpdate 30;80', 'change 30;80', 'onUpdate 30;80', 'onFinish 30;80', 'input 30;80', 'input 30;80', 'onChange 30;80']]
  ]) {
    row(`double: ${name} from the change event: the new pair is reported once`, {
      config: DOUBLE, start: '20;60', on: 'change', listener, run, heard, value
    });
  }

  // ---- the listener sets another value ---------------------------------------------------------

  // The value from before the change is not reported: the page set it itself, and 2.6.4 did not report
  // it either. From the change event, the input event of the 71 still follows, and the input holds 30
  // by then.
  const WENT_BACK = {
    change: ['change 71', 'onUpdate 30', 'onFinish 30', 'input 30', 'onChange 30'],
    input: ['change 71', 'input 71', 'onUpdate 30', 'onFinish 30', 'onChange 30']
  };
  for (const on of ['change', 'input']) {
    for (const [name, listener] of [
      ['update({from: 30})', (slider) => slider.update({ from: 30 })],
      ['reset()', (slider) => slider.reset()]
    ]) {
      row(`goes back: a click, ${name} from the ${on} event: the listener hears the 71 and is not called for the 30`, {
        start: '30', on, listener, run: (s) => s.click(AT_71), heard: WENT_BACK[on], value: '30'
      });
    }

    // Bug caught: sent_from and sent_to left in place after the events: the second click is not reported.
    row(`twice: two clicks on 71, update({from: 30}) from the ${on} event: the second click is reported like the first`, {
      start: '30', on, listener: (slider) => slider.update({ from: 30 }), value: '30',
      run: (s) => { s.click(AT_71); s.click(AT_71); }, heard: [...WENT_BACK[on], ...WENT_BACK[on]]
    });

    // The listener remembers the new value first and then puts the previous one back, so each call would
    // answer the one before it if the 30 were reported.
    test(`#985 (jQuery ${jquery}): undo: a click, a listener for the ${on} event that puts the previous value back runs once`, (t) => {
      const p = page(t, jquery);
      const s = p.build(SINGLE);
      let last = 30;
      s.listen(on, (slider) => {
        const previous = last;
        last = slider.result.from;
        slider.update({ from: previous });
      });
      s.click(AT_71);
      assert.deepEqual(p.heard, WENT_BACK[on]);
      assert.equal(s.value(), '30');
    });
  }

  // The click was right on 2.6.4 as well (characterization): 50 is neither the old value nor the
  // clicked one. Bug caught by it: onChange dropped once the listener has redrawn the slider
  // (`if (by_user && this.force_redraw)`). After the page's own update() 2.6.4 fired onChange. Bug
  // caught by that row: `!this.is_update` read after the events.
  row('limit: a click on 71, a change listener that takes over 50 to 50: one change each, one onChange', {
    start: '30', on: 'change', listener: limit, run: (s) => s.click(AT_71), value: '50',
    heard: ['change 71', 'onUpdate 50', 'change 50', 'input 50', 'onFinish 50', 'input 50', 'onChange 50']
  });
  row('limit: the page\'s own update({from: 70}), a change listener that takes over 50 to 50: one change each, no onChange', {
    start: '30', on: 'change', listener: limit, run: (s) => s.slider.update({ from: 70 }), value: '50',
    heard: ['onUpdate 70', 'change 70', 'onUpdate 50', 'change 50', 'input 50', 'input 50']
  });

  // ---- the listener throws ---------------------------------------------------------------------

  // The error leaves the redraw of the move before the 71 is stored, so the redraw of the release
  // reports the 71 again, with its input event and onChange.
  // Bugs caught: old_from and old_to stored before the events, or sent_from and sent_to cleared only
  // after events that did not throw (the release fires onFinish alone).
  test(`#985 (jQuery ${jquery}): throws: a drag, a change listener that throws once: the release reports the value again`, (t) => {
    const p = page(t, jquery);
    const s = p.build(SINGLE);
    const boom = new Error('change listener threw');
    let armed = true;
    s.listen('change', () => { if (armed) { armed = false; throw boom; } });
    assert.throws(() => s.drag('s_single', AT_30, AT_71), (e) => e === boom, 'the error reaches the page');
    assert.deepEqual(p.heard, ['change 71']);
    s.release();
    assert.deepEqual(p.heard, ['change 71', 'change 71', 'input 71', 'onChange 71', 'onFinish 71']);
    assert.equal(s.slider.is_active, false, 'is_active');
    assert.equal(s.slider.dragging, false, 'dragging');
  });

  // ---- a resize --------------------------------------------------------------------------------

  for (const [on, heard] of [
    ['change', ['change -0.3', 'onUpdate -0.3', 'input -0.3']],
    ['input', ['change -0.3', 'input -0.3', 'onUpdate -0.3']]
  ]) {
    row(`resize: its redraw changes the value, update({}) from the ${on} event: one change, one input, no onChange`, {
      config: SETTLES, start: '-0.4', on, listener: keep, run: (s) => s.resize(400), heard, value: '-0.3'
    });
  }

  // ---- two sliders -----------------------------------------------------------------------------

  for (const [name, run, value, expected] of [
    ['a click on the first', (first) => first.click(AT_71), '71', [
      'A change 71', 'B onUpdate 71', 'B change 71', 'A onUpdate 71', 'A onFinish 71',
      'B input 71', 'A input 71', 'A onChange 71'
    ]],
    ['the page\'s own update({from: 70}) of the first', (first) => first.slider.update({ from: 70 }), '70', [
      'A onUpdate 70', 'A change 70', 'B onUpdate 70', 'B change 70', 'A onUpdate 70',
      'B input 70', 'A input 70'
    ]]
  ]) {
    test(`#985 (jQuery ${jquery}): linked: two sliders copy from to each other on change, ${name}: both end on ${value}, each reports it once`, (t) => {
      const p = page(t, jquery);
      const first = p.build(SINGLE, 'A ');
      const second = p.build(SINGLE, 'B ');
      first.listen('change', (slider, input) => second.slider.update({ from: Number(input.value) }));
      second.listen('change', (slider, input) => first.slider.update({ from: Number(input.value) }));
      run(first);
      assert.deepEqual(p.heard, expected);
      assert.equal(first.value(), value);
      assert.equal(second.value(), value);
    });
  }

  // ---- the listener leaves the slider alone ----------------------------------------------------

  // Characterization (green on 2.6.4). Bug caught: the change or the input trigger removed.
  for (const [name, run, value, heard] of [
    ['a click', (s) => s.click(AT_71), '71', ['change 71', 'input 71', 'onChange 71', 'onFinish 71']],
    ['the page\'s own update({from: 70})', (s) => s.slider.update({ from: 70 }), '70', ['onUpdate 70', 'change 70', 'input 70']]
  ]) {
    row(`leaves the slider alone: ${name}: one change and one input`, {
      start: '30', on: 'change', listener: () => {}, run, heard, value
    });
  }
}
