import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM, ResourceLoader } from 'jsdom';

// #969: update() rebuilds the slider (remove() + init(true)) but did not end a drag that was held,
// and what the press had set up stayed in place. Two defects came out of that:
//
//   1. A rebuild that binds no release handler never saw the release. Four kinds of slider bind
//      nothing: a disabled one; one whose min or max is not a number (validate() turns "abc" into
//      NaN, and an infinite min and max span NaN); one with a zero value range whose min and max are
//      not the same number (false and 0); and a blocked one with a zero value range. is_active and
//      dragging stayed true, the redraw loop kept running on requestAnimationFrame, and the next
//      mouseup the slider did see, after a later update() that binds handlers again, fired the old
//      drag's onFinish at a release that was not a drag. The press's offset inside the handle
//      (coords.p_gap) also stayed, so the arrow keys of the re-enabled slider started from it.
//   2. A press on the bar of a drag_interval slider raises min_interval to the width of the interval
//      (setTempMinInterval()) and puts the real setting back at the release. An update() in between
//      merged and validated against the temporary value (update({from: 30}) kept the interval's
//      pressed width), and the restore at the release wrote the old setting over what update() was
//      given (update({min_interval: 10}) came back as the old 5).
//
// The fix: a mouse drag held through a rebuild that binds nothing ends at the RELEASE, through a
// listener that fires no callback (IE8 also listens on the body), so a release that a re-enabled
// slider's own handlers see still fires its onFinish. A touch drag ends at the rebuild itself: the
// window never sees its touchend (measured in Chromium, see the Playwright spec). update() restores
// min_interval before it reads the options it was given.
//
// The rows come in two groups, both pinned here:
//   changed (rows H, R2h, J, K2, the key row, D2, D3, T1, T2, the touch variants of R1 and R1b, the
//          IE8 rows): the drag state is gone after the release; no late onFinish; the key row and
//          the min_interval rows are what a new slider gives;
//   unchanged (rows A, A2, B, B2, C, D, E, F, G, I, K, R1, R1b, R2, R3, T3): wherever the release
//          reaches a slider's own handlers, or the drag was ended by the release itself, it still
//          fires exactly one onFinish, with the input values and callback sequence the slider had on
//          7fa0ee4 (2.6.1 + #938 + #935). Ending the drag inside update() would drop it: pointerUp()
//          returns at once when is_active is false.
//
// The row letters are labels of this file only. Every input list and callback list below was
// measured on 7fa0ee4 for the unchanged rows, and on the fix for the changed ones.
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth and $.fn.offset (the
// pattern of press-in-place.test.mjs): a 600 px track, 16 px handles, 40 px labels. A render tick
// is drawHandles(), the call the redraw loop makes; a `move` ticks unless told not to.
//
// Pointer types: the touch variants send touchstart / touchmove / touchend to the same targets as
// the mouse rows, on the window. They pin how the handlers answer touch events triggered on the
// window. With real touch input the window never receives the lift once update() has removed the
// touched element, so they do not show that a touch drag across update() finishes in a browser (see
// the Playwright spec for the real touch input).

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};
const IE8 = 'Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1; Trident/4.0)';

const HANDLE = 16;
const COMBOS = [['3.7.1', 'mouse'], ['3.7.1', 'touch'], ['1.8.3', 'mouse'], ['1.8.3', 'touch']];
const LEFT = 37;

/** The pixel under the centre of a handle standing at `percent` of the value range (600 px track). */
const pixelOf = (percent) => Math.round(HANDLE / 2 + percent / 100 * (600 - HANDLE));
/** The pixels a pointer travels to take a handle from value `a` to value `b` on a 0 to 100 scale. */
const travel = (a, b) => pixelOf(b) - pixelOf(a);

/** One jsdom page per jQuery build with the layout stub and a counter on requestAnimationFrame. */
function page(t, jquery, kind, userAgent) {
  const dom = new JSDOM('<!doctype html><html><body><div id="wrap"></div></body></html>', Object.assign({
    runScripts: 'outside-only',
    pretendToBeVisual: true
  }, userAgent ? { resources: new ResourceLoader({ userAgent }) } : {}));
  const { window } = dom;
  const counts = { raf: 0 };
  const realRaf = window.requestAnimationFrame;
  window.requestAnimationFrame = function (callback) {
    counts.raf += 1;
    return realRaf.call(window, callback);
  };
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  const $ = window.jQuery;
  $.fn.outerWidth = function () {
    const el = this[0];
    if (!el) return null;
    const cls = ' ' + (el.className || '') + ' ';
    if (cls === ' irs ') return 600;
    if (cls.indexOf(' irs-handle ') >= 0) return HANDLE;
    return 40;
  };
  $.fn.offset = function () { return { left: 0, top: 0 }; };
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');
  const touch = kind === 'touch';
  let current = null;
  t.after(() => { if (current && current.input) current.destroy(); window.close(); });

  /**
   * Builds a slider on a fresh input and returns the gesture helpers. `hooks` maps a callback name
   * ('onChange', 'onFinish', ...) to a function called with the helpers after the callback was
   * recorded: a page that calls update() from a callback.
   */
  function build(options, hooks) {
    const wrap = window.document.getElementById('wrap');
    wrap.innerHTML = '';
    const input = window.document.createElement('input');
    wrap.appendChild(input);
    const events = [];
    const double = options.type === 'double';
    const record = (name) => (r) => {
      events.push(name.slice(2).toLowerCase() + ' ' + (double ? r.from + ';' + r.to : r.from));
      if (hooks && hooks[name]) hooks[name](s);
    };
    $(input).ionRangeSlider(Object.assign({}, options, {
      onStart: record('onStart'),
      onChange: record('onChange'),
      onFinish: record('onFinish'),
      onUpdate: record('onUpdate')
    }));
    const slider = $.data(input, 'ionRangeSlider');
    current = slider;
    slider.drawHandles();
    let x0 = 0;
    const event = (type, pageX) => (touch
      ? $.Event(type, { originalEvent: { touches: [{ pageX }], preventDefault() {} } })
      : $.Event(type, { pageX }));
    const s = {
      window,
      $,
      slider,
      events,
      /** The input's value after every gesture step: the input column of the rows. */
      seen: [],
      value: () => input.value,
      note: () => { s.seen.push(input.value); },
      tick: () => slider.drawHandles(),
      /** The pixel a press on `part` is made at: the centre of a handle, or of the bar. */
      centre: (part) => {
        const r = slider.result;
        if (part === 'bar') return pixelOf((r.from_percent + r.to_percent) / 2);
        return pixelOf(part === 's_to' ? r.to_percent : r.from_percent);
      },
      /** mousedown (touchstart) on `part`, a $cache key. */
      down: (part) => {
        x0 = s.centre(part);
        slider.$cache[part].trigger(event(touch ? 'touchstart' : 'mousedown', x0));
        s.note();
      },
      /**
       * mousemove (touchmove) on the body, `dx` pixels from the press position, then a render tick
       * unless `tick` is false (a move that the next release draws).
       */
      move: (dx, tick) => {
        slider.$cache.body.trigger(event(touch ? 'touchmove' : 'mousemove', Math.max(1, x0 + dx)));
        if (tick !== false) s.tick();
        s.note();
      },
      /** mouseup (touchend) on the window, then a render tick. With nothing held it is a release elsewhere on the page. */
      up: () => {
        slider.$cache.win.trigger($.Event(touch ? 'touchend' : 'mouseup'));
        s.tick();
        s.note();
      },
      update: (opts) => { slider.update(opts); s.note(); },
      reset: () => { slider.reset(); s.note(); },
      /** Focus on the track and one key press, then the render tick. */
      key: (which) => {
        slider.$cache.line.trigger('focus');
        slider.$cache.line.trigger($.Event('keydown', { which }));
        s.tick();
      },
      /** Counts the calls to requestAnimationFrame that `fn` makes. */
      rafDuring: (fn) => {
        const before = counts.raf;
        fn();
        return counts.raf - before;
      },
      /** The number of onFinish callbacks heard so far. */
      finishes: () => events.filter((e) => e.indexOf('finish') === 0).length
    };
    return s;
  }
  return { build, window };
}

/** One test per jQuery build and per kind of pointer; `only` limits it to one kind. */
function each(name, body, only) {
  for (const [jquery, kind] of COMBOS) {
    if (only && only !== kind) continue;
    test(`${name} [jQuery ${jquery}, ${kind}]`, (t) => body(page(t, jquery, kind).build, kind));
  }
}

const SINGLE = { min: 0, max: 100, from: 30 };
const BAR = { type: 'double', min: 0, max: 100, from: 20, to: 40, drag_interval: true, min_interval: 5 };

// =================================================================================================
// Unchanged: wherever the release reaches the slider's own handlers, it still fires one onFinish.
// Green on 7fa0ee4. The bug caught by every row but G: the drag is ended on every update()
// (is_active and dragging cleared inside update()), so the release returns early in pointerUp() and
// the onFinish of the row is gone.
// Row G cannot go red under that bug: its update() runs after the release, from onFinish. It is a
// pure freeze of the sequence of a page that updates from onFinish (the drag is over, the next one
// is a normal drag); it goes red only if update() leaves a drag state that breaks the next press.
// =================================================================================================
const UNCHANGED = [
  {
    row: 'A', what: 'update({from: 50}) during a handle drag, then a new drag',
    options: SINGLE,
    script: (s) => {
      s.down('s_single'); s.move(travel(30, 40)); s.update({ from: 50 }); s.move(travel(30, 45)); s.up();
      s.down('s_single'); s.move(travel(50, 55)); s.up();
    },
    seen: ['30', '40', '50', '50', '50', '50', '55', '55'],
    events: ['start 30', 'change 40', 'update 50', 'finish 50', 'change 55', 'finish 55']
  },
  {
    row: 'A2', what: 'update({from: 50}) during a press that never moved',
    options: SINGLE,
    script: (s) => { s.down('s_single'); s.update({ from: 50 }); s.up(); },
    seen: ['30', '50', '50'],
    events: ['start 30', 'update 50', 'finish 50']
  },
  {
    row: 'E', what: 'update({}) called from test code during a handle drag',
    options: SINGLE,
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.update({}); s.move(travel(30, 45)); s.up(); },
    seen: ['30', '40', '40', '40', '40'],
    events: ['start 30', 'change 40', 'update 40', 'finish 40']
  },
  {
    row: 'B', what: 'onChange calls update({}) on every change',
    options: SINGLE,
    hooks: { onChange: (s) => s.slider.update({}) },
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.move(travel(30, 41)); s.move(travel(30, 42)); s.up(); },
    seen: ['30', '40', '40', '40', '40'],
    events: ['start 30', 'change 40', 'update 40', 'finish 40']
  },
  {
    row: 'B2', what: 'onChange calls update({from_min: 10})',
    options: SINGLE,
    hooks: { onChange: (s) => s.slider.update({ from_min: 10 }) },
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.move(travel(30, 41)); s.up(); },
    seen: ['30', '40', '40', '40'],
    events: ['start 30', 'change 40', 'update 40', 'finish 40']
  },
  {
    row: 'C', what: 'reset() during a handle drag',
    options: SINGLE,
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.reset(); s.move(travel(30, 45)); s.up(); },
    seen: ['30', '40', '30', '30', '30'],
    events: ['start 30', 'change 40', 'update 30', 'finish 30']
  },
  {
    row: 'D', what: 'update() with no options while the bar is held',
    options: BAR,
    script: (s) => { s.down('bar'); s.move(travel(30, 40)); s.update(); s.move(travel(30, 45)); s.up(); },
    seen: ['20;40', '30;50', '30;50', '30;50', '30;50'],
    events: ['start 20;40', 'change 30;50', 'update 30;50', 'finish 30;50'],
    after: (s) => { assert.equal(s.slider.options.min_interval, 5, 'an update() that does not mention min_interval leaves the real setting in force'); }
  },
  {
    row: 'F', what: 'update({block: true}) during a handle drag',
    options: SINGLE,
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.update({ block: true }); s.move(travel(30, 45)); s.up(); },
    seen: ['30', '40', '40', '40', '40'],
    events: ['start 30', 'change 40', 'update 40', 'finish 40']
  },
  {
    row: 'G', what: 'onFinish calls update({})',
    options: SINGLE,
    hooks: { onFinish: (s) => s.slider.update({}) },
    script: (s) => {
      s.down('s_single'); s.move(travel(30, 40)); s.up();
      s.down('s_single'); s.move(travel(40, 50)); s.up();
    },
    seen: ['30', '40', '40', '40', '50', '50'],
    events: ['start 30', 'change 40', 'finish 40', 'update 40', 'change 50', 'finish 50', 'update 50']
  },
  {
    row: 'I', what: 'update({min: 5, max: 5}): a zero value range still binds the release',
    options: SINGLE,
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.update({ min: 5, max: 5 }); s.up(); },
    seen: ['30', '40', '5', '5'],
    events: ['start 30', 'change 40', 'update 5', 'finish 5']
  },
  {
    row: 'K', what: 'update({to: 90}) during a drag of the from handle',
    options: { type: 'double', min: 0, max: 100, from: 20, to: 60 },
    script: (s) => { s.down('s_from'); s.move(travel(20, 30)); s.update({ to: 90 }); s.move(travel(20, 35)); s.up(); },
    seen: ['20;60', '30;60', '30;90', '30;90', '30;90'],
    events: ['start 20;60', 'change 30;60', 'update 30;90', 'finish 30;90']
  },
  {
    // The to option on the bar's restore with a value the interval keeps its width for anyway, so
    // this commit cannot change its values (T1 and T2 below change them). Measured on 7fa0ee4 with
    // the same lists.
    // Bug caught: the drag ended inside update() (the release's finish 30;60 is gone).
    row: 'T3', what: 'update({to: 60}) while the bar is held after a drag to 30;50',
    options: BAR,
    script: (s) => { s.down('bar'); s.move(travel(30, 40)); s.update({ to: 60 }); s.up(); },
    seen: ['20;40', '30;50', '30;60', '30;60'],
    events: ['start 20;40', 'change 30;50', 'update 30;60', 'finish 30;60']
  },
  {
    // R1: the slider is disabled and enabled again inside one hold. The rebuild that enabled it
    // binds the real handlers, so the release fires its onFinish, as on 7fa0ee4. Mouse only: a
    // touch drag ends at the disabled rebuild, which is a changed row below.
    // Bug caught: the drag is ended at the disabled rebuild for a mouse press (the release drops
    // its onFinish).
    row: 'R1', what: 'update({disable: true}) then update({disable: false}) inside one hold',
    mouseOnly: true,
    options: SINGLE,
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.update({ disable: true }); s.update({ disable: false }); s.up(); },
    events: () => ['start 30', 'change 40', 'update 40', 'update 40', 'finish 40']
  },
  {
    // R1b: the same through a value range that is not a number, then a number again. The
    // `update NaN` is the literal list of 7fa0ee4. Mouse only, like R1.
    row: 'R1b', what: 'update({min: "abc"}) then update({min: 0}) inside one hold',
    mouseOnly: true,
    options: SINGLE,
    script: (s) => { s.down('s_single'); s.move(travel(30, 40)); s.update({ min: 'abc' }); s.update({ min: 0 }); s.up(); },
    events: () => ['start 30', 'change 40', 'update NaN', 'update 0', 'finish 0']
  },
  {
    // R3: a stray touchend on the window while a mouse drag is held through the disabled rebuild
    // is not the release of that drag: the mouse release still fires the onFinish.
    // Bug caught: the release listener also listens for touchend (the stray touch ends the mouse
    // drag early and the release drops its onFinish).
    row: 'R3', what: 'a touchend on the window while a mouse drag is held through a disabled rebuild',
    mouseOnly: true,
    options: SINGLE,
    script: (s) => {
      s.down('s_single'); s.move(travel(30, 40)); s.update({ disable: true });
      s.slider.$cache.win.trigger(s.$.Event('touchend'));
      s.update({ disable: false }); s.up();
    },
    events: () => ['start 30', 'change 40', 'update 40', 'update 40', 'finish 40']
  },
  {
    // R2: the release's own redraw fires the onChange that disables the slider. By then pointerUp()
    // has cleared is_active, so the drag is not "held" any more and its onFinish goes out. The move
    // is not drawn before the release (a move that is drawn is R2h below).
    // Bug caught: the rebuild ends the drag when only `dragging` is set, i.e. both is_active checks
    // widened to is_active || dragging (red in the touch variants, where the rebuild ends the
    // drag itself).
    row: 'R2', what: 'the onChange that the release itself draws calls update({disable: true})',
    options: SINGLE,
    makeHooks: () => { let used = false; return { onChange: (s) => { if (!used) { used = true; s.slider.update({ disable: true }); } } }; },
    script: (s) => { s.down('s_single'); s.move(travel(30, 40), false); s.up(); },
    events: () => ['start 30', 'change 40', 'update 40', 'finish 40']
  }
];

for (const r of UNCHANGED) {
  each(`row ${r.row}: ${r.what}, the release still fires one onFinish`, (build, kind) => {
    const s = build(r.options, r.makeHooks ? r.makeHooks() : r.hooks);
    r.script(s);
    if (r.seen) assert.deepEqual(s.seen, r.seen, 'the input after every step');
    assert.deepEqual(s.events, typeof r.events === 'function' ? r.events(kind) : r.events, 'the callbacks, in order');
    assert.equal(s.slider.is_active, false, 'the release ended the drag');
    assert.equal(s.slider.dragging, false, 'the release ended the drag');
    if (r.after) r.after(s);
  }, r.mouseOnly ? 'mouse' : undefined);
}

// =================================================================================================
// Changed: a drag held through a rebuild that binds nothing ends at the release (a touch drag, at
// the rebuild).
// =================================================================================================

// A touch drag held through a rebuild that binds nothing ends at that rebuild, so the lift that
// 7fa0ee4 would have turned into an onFinish (a touchend triggered on the window) finds nothing to
// finish. Touch only: the mouse variants are rows R1 and R1b above.
// Bug caught: the touch drag is left to a release listener (the touch variants fire an onFinish).
const TOUCH_ENDS = [
  ['R1', 'update({disable: true}) then update({disable: false}) inside one hold',
    (s) => { s.down('s_single'); s.move(travel(30, 40)); s.update({ disable: true }); s.update({ disable: false }); s.up(); },
    ['start 30', 'change 40', 'update 40', 'update 40']],
  ['R1b', 'update({min: "abc"}) then update({min: 0}) inside one hold',
    (s) => { s.down('s_single'); s.move(travel(30, 40)); s.update({ min: 'abc' }); s.update({ min: 0 }); s.up(); },
    ['start 30', 'change 40', 'update NaN', 'update 0']]
];
for (const [row, what, script, events] of TOUCH_ENDS) {
  each(`row ${row}: ${what}: a touch drag ends at the rebuild that binds nothing, no onFinish`, (build) => {
    const s = build(SINGLE);
    script(s);
    assert.deepEqual(s.events, events, 'the callbacks, in order');
    assert.equal(s.slider.is_active, false);
    assert.equal(s.slider.dragging, false);
  }, 'touch');
}

// Row H. The release a disabled slider cannot see is heard by a listener that fires no callback.
// Bug caught: the listener not bound (is_active and dragging stay true after the release, the late
// onFinish comes back); the touch branch removed (the touch variants go red).
each('row H: update({disable: true}) during a drag, a release, update({disable: false}), a release elsewhere: no onFinish', (build, kind) => {
  const s = build(SINGLE);
  s.down('s_single');
  s.move(travel(30, 40));
  assert.ok(s.rafDuring(() => s.slider.updateScene()) > 0, 'control: a held drag redraws on requestAnimationFrame, so a zero below means something');
  s.update({ disable: true });
  // A mouse drag is held until the release (the listener ends it); a touch drag ended at the rebuild.
  assert.equal(s.slider.is_active, kind === 'mouse', 'is_active while the button is held on the disabled slider');
  s.up();
  assert.equal(s.slider.is_active, false, 'is_active after the release');
  assert.equal(s.slider.dragging, false, 'dragging after the release');
  assert.equal(s.rafDuring(() => s.slider.updateScene()), 0, 'the redraw loop is back on its idle timer after the release');
  s.update({ disable: false });
  s.up(); // a release elsewhere on the page: no drag is held
  assert.deepEqual(s.events, ['start 30', 'change 40', 'update 40', 'update 40']);
  s.down('s_single');
  s.move(travel(40, 45));
  s.up();
  assert.deepEqual(s.events, ['start 30', 'change 40', 'update 40', 'update 40', 'change 45', 'finish 45']);
});

// Row R2h: the same onChange as R2, drawn during the hold (the move ticks). The disabled rebuild then
// happens while the button is down, so the drag ends at the release (a touch drag at the rebuild),
// and no onFinish follows.
// Bug caught: the release listener not bound (the drag state stays after the release).
each('row R2h: the onChange drawn during the hold calls update({disable: true}): no onFinish, no drag state after the release', (build, kind) => {
  let used = false;
  const s = build(SINGLE, { onChange: (x) => { if (!used) { used = true; x.slider.update({ disable: true }); } } });
  s.down('s_single');
  s.move(travel(30, 40));
  s.up();
  assert.deepEqual(s.events, ['start 30', 'change 40', 'update 40']);
  assert.equal(s.slider.is_active, false);
  assert.equal(s.slider.dragging, false);
  s.update({ disable: false });
  s.up();
  assert.equal(s.finishes(), 0, 'no onFinish at a later release elsewhere');
});

// Row J: a min that is not a number. During the hold the stuck state redraws NaN as a change on
// every tick (NaN never equals itself); the release ends that. No onFinish, no change NaN after the
// release, and the next drag is a normal one.
// Bug caught: the release listener not bound (the redraw loop keeps firing change NaN).
each('row J: update({min: "abc"}) during a drag: after the release no onFinish and no onChange', (build) => {
  const s = build(SINGLE);
  s.down('s_single');
  s.move(travel(30, 40));
  s.update({ min: 'abc' });
  s.tick();
  s.up();
  const heard = s.events.length;
  s.tick();
  s.tick();
  assert.equal(s.events.length, heard, 'nothing is called after the release');
  s.update({ min: 0 });
  s.up();
  assert.equal(s.finishes(), 0, 'no onFinish at the release elsewhere after the slider got its scale back');
  const before = s.events.length;
  s.down('s_single');
  s.move(travel(0, 10));
  s.up();
  assert.deepEqual(s.events.slice(before).map((e) => e.split(' ')[0]), ['change', 'finish'], 'the next drag: one onChange, one onFinish');
});

// The other kinds of slider that bind nothing, each with the ordered list.
// Bug caught: the release listener not bound (the late onFinish comes back at the release elsewhere).
const DEAF = [
  ['a max that is not a number', { max: 'abc' }, { max: 100 }],
  ['a blocked slider with a zero value range', { block: true, min: 5, max: 5 }, { block: false, min: 0, max: 100 }],
  ['a min of false and a max of 0', { min: false, max: 0 }, { min: 0, max: 100 }],
  ['an infinite min and max', { min: Infinity, max: Infinity }, { min: 0, max: 100 }]
];
for (const [what, deaf, back] of DEAF) {
  each(`row K2: update() to ${what} during a drag: no onFinish at the release, none after going back`, (build) => {
    const s = build(SINGLE);
    s.down('s_single');
    s.move(travel(30, 40));
    s.update(deaf);
    s.up();
    assert.equal(s.slider.is_active, false, 'is_active after the release');
    s.update(back);
    s.up();
    const names = s.events.map((e) => e.split(' ')[0]);
    assert.deepEqual(names, ['start', 'change', 'update', 'update'], 'start, one change, the two updates, and nothing else');
    const at = s.slider.result.from;
    s.down('s_single');
    s.move(travel(at, at < 50 ? at + 10 : at - 10));
    s.up();
    assert.deepEqual(s.events.slice(4).map((e) => e.split(' ')[0]), ['change', 'finish'], 'the next drag: one onChange, one onFinish');
  });
}

// The key row. A press in place keeps its offset inside the handle (p_gap); the arrow keys of a
// slider that was disabled and enabled again inside the hold started from it. {0, 10, step 2, 5}:
// left arrow gives 4 on a new slider (the control) and, with the fix, after the press too.
// Bug caught: p_gap not cleared by endDrag() (2 instead of 4 after the press).
each('key row: a press in place, disable, release, enable: the left arrow gives what it gives a new slider', (build) => {
  const config = { min: 0, max: 10, step: 2, from: 5 };
  const fresh = build(config);
  fresh.key(LEFT);
  assert.equal(fresh.value(), '4', 'control: a slider nobody pressed');

  const s = build(config);
  s.down('s_single');
  s.update({ disable: true });
  s.up();
  assert.equal(s.slider.coords.p_gap, 0, 'the press\'s offset is gone after the release');
  s.update({ disable: false });
  s.key(LEFT);
  assert.equal(s.value(), '4');
});

// A coincident pair: not an extra row, init() clears coincident_pending before append() runs.

// =================================================================================================
// Changed, part 2: update() puts min_interval back before it reads the options it was given.
// =================================================================================================

// Row D2.
// Bug caught: the restore removed from update() (options.min_interval is 5 again after the
// release, and the to handle drags to 30;35), or moved after the options merge (the merged 10 is
// overwritten with 5 at once).
each('row D2: update({min_interval: 10}) while the bar is held keeps 10 after the update and the release', (build) => {
  const s = build(BAR);
  s.down('bar');
  s.move(travel(30, 40));
  s.update({ min_interval: 10 });
  assert.equal(s.slider.options.min_interval, 10, 'right after update()');
  s.up();
  assert.equal(s.slider.options.min_interval, 10, 'after the release');
  assert.deepEqual(s.events, ['start 20;40', 'change 30;50', 'update 30;50', 'finish 30;50']);
  assert.equal(s.value(), '30;50');
  // The setting is in force: the to handle cannot be brought closer than 10 to the from handle.
  s.down('s_to');
  s.move(travel(50, 20));
  s.up();
  assert.equal(s.value(), '30;40', 'dragged far left, the to handle stops 10 from the from handle');
});

// Row D3.
// Bug caught: the restore removed from update() (the interval keeps its pressed width of 20: 20;40
// on 7fa0ee4 instead of 30;40).
each('row D3: update({from: 30}) while the bar is pressed gives 30;40, as it does with no press', (build) => {
  const s = build(BAR);
  s.down('bar');
  s.update({ from: 30 });
  assert.equal(s.value(), '30;40', 'during the press');
  s.up();
  assert.equal(s.value(), '30;40', 'after the release');
  assert.deepEqual(s.events, ['start 20;40', 'update 30;40', 'finish 30;40']);
  assert.equal(s.slider.options.min_interval, 5, 'the real setting is back');
});

// Rows T1, T2: the same restore for `to`. On 7fa0ee4 the interval kept its pressed width of 20 and
// moved `to` back to 50 (T1: 30;50 for update({to: 45})) or to 40 (T2: update({to: 35}) gave 20;40).
// Bug caught: the restore removed from update().
each('row T1: update({to: 45}) while the bar is held after a drag to 30;50 gives 30;45', (build) => {
  const s = build(BAR);
  s.down('bar');
  s.move(travel(30, 40));
  s.update({ to: 45 });
  s.up();
  assert.deepEqual(s.events, ['start 20;40', 'change 30;50', 'update 30;45', 'finish 30;45']);
  assert.equal(s.value(), '30;45');
});

each('row T2: update({to: 35}) while the bar is pressed in place gives 20;35', (build) => {
  const s = build(BAR);
  s.down('bar');
  s.update({ to: 35 });
  s.up();
  assert.deepEqual(s.events, ['start 20;40', 'update 20;35', 'finish 20;35']);
  assert.equal(s.value(), '20;35');
});

// update() with no press held: restoreOriginalMinInterval() has nothing to put back, and the option
// is what update() was given, which a user sees as the distance the handles keep.
// Bug caught: the restore made unconditional (min_interval becomes null, the gap stops at 0).
for (const [jquery] of COMBOS.filter((c) => c[1] === 'mouse')) {
  test(`update() with no press held keeps the min_interval it was given [jQuery ${jquery}]`, (t) => {
    const s = page(t, jquery, 'mouse').build(BAR);
    s.slider.update({ min_interval: 8 });
    assert.equal(s.slider.options.min_interval, 8);
    s.slider.update({});
    assert.equal(s.slider.options.min_interval, 8, 'an update() that does not mention it leaves it');
    s.slider.reset();
    assert.equal(s.slider.options.min_interval, 8, 'so does reset()');
    s.down('bar');
    s.up();
    assert.equal(s.slider.options.min_interval, 8, 'a press and release of the bar puts back what it found');
    s.down('s_to');
    s.move(travel(40, 0));
    s.up();
    assert.equal(s.value(), '20;28', 'dragged far left, the to handle stops 8 from the from handle');
  });
}

// =================================================================================================
// IE8: pointerDown() sets `unselectable` on every element and only a release (or the cleanup)
// clears it. jsdom loads the plugin as IE8 when the user agent says so (jQuery 1.8.3): is_old_ie
// is on, which also puts lt-ie9 on <html>; the first assertion proves that. IE8 hears the release
// on the body, so the release of these rows is a mouseup (or a mouseleave) triggered on the body
// with triggerHandler(), which does not bubble to the window.
// =================================================================================================
const unselectable = (window) => Array.prototype.filter.call(window.document.querySelectorAll('*'), (el) => el.unselectable === true).length;

/** An IE8 page with a drag held on a disabled slider; the control assertions of every IE8 row. */
function ie8HeldOnDisabled(t) {
  const p = page(t, '1.8.3', 'mouse', IE8);
  const s = p.build(SINGLE);
  assert.match(p.window.document.documentElement.className, /lt-ie9/, 'setup: the plugin loaded as IE8');
  s.down('s_single');
  s.move(travel(30, 40));
  assert.ok(unselectable(p.window) > 0, 'control: the press made elements unselectable');
  s.update({ disable: true });
  return { p, s };
}

// Bug caught: the `unselectable` line removed from endDrag(), or endDrag() missing from destroy().
test('IE8: destroy() during a drag leaves no element unselectable', (t) => {
  const p = page(t, '1.8.3', 'mouse', IE8);
  const s = p.build(SINGLE);
  assert.match(p.window.document.documentElement.className, /lt-ie9/, 'setup: the plugin loaded as IE8');
  s.down('s_single');
  s.move(travel(30, 40));
  assert.ok(unselectable(p.window) > 0, 'control: the press made elements unselectable');
  s.slider.destroy();
  assert.equal(unselectable(p.window), 0);
});

// Bug caught: the IE8 body mouseup binding removed (the drag state and the flag stay after the release).
test('IE8: update({disable: true}) during a drag, a mouseup on the body: the drag is over, no element is unselectable', (t) => {
  const { p, s } = ie8HeldOnDisabled(t);
  s.slider.$cache.body.triggerHandler('mouseup');
  assert.equal(s.slider.is_active, false);
  assert.equal(s.slider.dragging, false);
  assert.equal(unselectable(p.window), 0);
  s.update({ disable: false });
  s.up();
  assert.equal(s.finishes(), 0, 'no onFinish at a later release');
});

// Bug caught: the IE8 body mouseleave binding removed (the pointer left the body, which the plugin
// treats as the release, and the drag state stays).
test('IE8: update({disable: true}) during a drag, the pointer leaves the body: the drag is over, no onFinish later', (t) => {
  const { p, s } = ie8HeldOnDisabled(t);
  s.slider.$cache.body.triggerHandler('mouseleave');
  assert.equal(s.slider.is_active, false);
  assert.equal(s.slider.dragging, false);
  assert.equal(unselectable(p.window), 0);
  s.update({ disable: false });
  s.up();
  assert.equal(s.finishes(), 0, 'a mouseup after enabling again fires no onFinish');
});
