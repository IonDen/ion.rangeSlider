import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #982: the slider notices a new container width on its next redraw (up to 300 ms later). A click on
// the track in that gap was calculated with the old width: {min: 0, max: 100, from: 30} on a track
// that had just gone from 600 to 400 px, clicked at 80 %, went to 53, and onChange did not fire. A
// slider built in a hidden container and clicked right after it was shown ignored the click.
//
// The fix: such a click draws the slider at its present width first, as a press on a handle does
// (#973, press-before-resize-drawn.test.mjs), and then behaves like any click.
//
// The reference is the same click made after the redraw, plus literals. The value under a click at 80 %
// of a 400 px track with a 20 px handle is (320 - 10) / (400 - 20) = 81.6 %, so 82.
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth and $.fn.offset: every
// slider sits in its own box, which has the width and the left edge a row gives it, with 20 px
// handles and 40 px labels.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const RIGHT = 39;
const SINGLE = { min: 0, max: 100, from: 30 };
const DOUBLE = { type: 'double', min: 0, max: 100, from: 20, to: 50 };
const INTERVAL = { ...DOUBLE, drag_interval: true };
/**
 * The start value sits off the step scale, and a width change settles it once more: built at 600 px
 * it reads -0.4, the resize takes it to -0.3. So this resize fires the DOM change event.
 */
const SETTLES = { min: -1.15, max: -0.15, step: 0.9, from: -0.75 };

/** One jsdom page per jQuery build with the layout stub. */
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
  const boxes = new Map();
  /** The box an element stands in; an element that was removed from the page has no size. */
  const boxOf = (el) => (el && boxes.get(el.closest('.box'))) || { width: 0, left: 0 };
  $.fn.outerWidth = function () {
    const cls = ` ${this[0].className || ''} `;
    if (cls === ' irs ') return boxOf(this[0]).width;
    return cls.includes(' irs-handle ') ? 20 : 40;
  };
  $.fn.offset = function () { return { left: boxOf(this[0]).left, top: 0 }; };

  /**
   * Builds a slider in a box of its own, `width` px wide. `hooks` maps a callback or a DOM event of
   * the input to what its first call runs, once, with the slider and its box.
   */
  function build(options, width, hooks = {}) {
    const el = window.document.createElement('div');
    el.className = 'box';
    window.document.body.appendChild(el);
    const box = { width, left: 0 };
    boxes.set(el, box);
    const input = window.document.createElement('input');
    el.appendChild(input);

    const heard = [];
    const pending = { ...hooks };
    let slider;
    const hear = (name, text) => {
      heard.push(text);
      const action = pending[name];
      if (action) { delete pending[name]; action(slider, box); }
    };
    const record = (name) => (r) => hear(name, `${name} ${r.from};${r.to}`);
    $(input).ionRangeSlider({
      ...options, onChange: record('onChange'), onFinish: record('onFinish'), onUpdate: record('onUpdate')
    });
    slider = $.data(input, 'ionRangeSlider');
    $(input).on('change input', (e) => hear(e.type, `dom ${e.type}`));

    return {
      slider,
      heard,
      value: () => input.value,
      /** The box changes its width; nothing is drawn until the next tick. */
      resize: (px) => { box.width = px; },
      /** The redraw of the idle timer; after destroy() it does nothing. */
      tick: () => slider.updateScene(),
      /** A mousedown or touchstart on `part` of the slider as it stands now, left undrawn. */
      click: (x, part = 'line', kind = 'mouse', button = 0) => {
        slider.$cache[part].trigger(kind === 'touch'
          ? $.Event('touchstart', { originalEvent: { touches: [{ pageX: x }], preventDefault() {} } })
          : $.Event('mousedown', { pageX: x, button }));
      },
      /** An arrow key on the focused track, left undrawn. */
      key: (which) => {
        slider.$cache.line.trigger('focus');
        slider.$cache.line.trigger($.Event('keydown', { which }));
      },
      /** What waits for the redraw, the width last measured and the width last drawn. */
      state: () => ({ target: slider.target, w_rs: slider.coords.w_rs, w_rs_old: slider.coords.w_rs_old }),
      /** Where the handles, the bar and the value labels are drawn; null for a destroyed slider. */
      drawn: () => slider.options && ['s_single', 's_from', 's_to', 'bar', 'single', 'from', 'to']
        .map((part) => slider.$cache[part] && slider.$cache[part][0])
        .filter(Boolean)
        .map((node) => `${node.className}: ${node.style.left} ${node.style.width}`),
      /** Whether the slider believes that a press is still held. */
      armed: () => slider.is_active || slider.dragging
    };
  }
  return { build, $ };
}

/**
 * A slider built `from` px wide whose box becomes `to` px wide, then a click at the fraction `at` of
 * the new width (or at the pixel `x`) and the redraw. The click comes before the redraw of the resize,
 * or after it with `late`. `before` runs right before the resize, and what was heard up to its end is
 * dropped. `state` is what the slider must know right before the early click: the resize is not drawn.
 */
function run(p, config, { from = 600, to = 400, at, x = Math.round(at * to), part, kind, before, hooks, state }, late, about) {
  const s = p.build(config, from, hooks);
  if (before) { before(s); s.heard.length = 0; }
  s.resize(to);
  if (late) {
    s.tick();
    // A slider destroyed by the page code of that redraw has no options and is drawn no more.
    if (s.slider.options) {
      const { w_rs, w_rs_old } = s.state();
      assert.deepEqual({ w_rs, w_rs_old }, { w_rs: to, w_rs_old: to }, `setup: ${about}: the change is drawn`);
    }
  } else {
    assert.deepEqual(s.state(), state || { target: null, w_rs: from, w_rs_old: from }, `setup: ${about}: the change is not drawn`);
  }
  s.click(x, part, kind);
  s.tick();
  return { value: s.value(), heard: s.heard, drawn: s.drawn(), armed: s.armed() };
}

/**
 * The early click against the late one and against the literals. Bug caught by the last line: is_active
 * or dragging left on by the click, which is no held press.
 */
function expectAsLate(p, config, row, value, heard, about) {
  const late = run(p, config, row, true, about);
  assert.equal(late.value, value, `setup: ${about}: the click after the redraw`);
  const early = run(p, config, row, false, about);
  assert.equal(early.value, value, `${about}: the value`);
  assert.deepEqual(early.heard, heard, `${about}: the callbacks`);
  assert.deepEqual(early, late, `${about}: everything as after the redraw`);
  assert.equal(early.armed, false, `${about}: no press is left held`);
}

const DOM = ['dom change', 'dom input'];
/** What one click that changes the value fires, `end` as "from;to". */
const clicked = (end) => [...DOM, `onChange ${end}`, `onFinish ${end}`];
const pair = (value) => (value.includes(';') ? value : `${value};100`);

// [name, config, the part under the pointer, the place clicked, the input on 400 px, on 600 px]
const CLICKS = [
  ['single, at 80 %', SINGLE, 'line', 0.8, '82', '81'],
  ['single, on the bar at 20 %', SINGLE, 'bar', 0.2, '18', '19'],
  ['double, at 80 %: to is nearer', DOUBLE, 'line', 0.8, '20;82', '20;81'],
  ['double, at 20 %: from is nearer', DOUBLE, 'line', 0.2, '18;50', '19;50'],
  // On the width of 600 px the same pixel of a 400 px track is at 27 %, nearer to from.
  ['double, on the bar at 40 %: to is nearer', DOUBLE, 'bar', 0.4, '20;39', '20;40'],
  ['drag_interval, at 80 %', INTERVAL, 'line', 0.8, '67;97', '66;96'],
  ['drag_interval, at 20 %', INTERVAL, 'line', 0.2, '3;33', '4;34']
];

for (const jquery of Object.keys(JQUERY)) {
  // ---- the width has changed -------------------------------------------------------------------

  // Bug caught: the draw at the top of pointerClick() removed (53 for 82 and no onChange), or placed
  // after `this.target = target;` (the draw takes the target, the click is lost). Touch takes the same
  // way, so one width is enough; bug caught: the draw made for a mousedown only.
  for (const [width, kind, from, to] of [
    ['narrower', 'mouse', 600, 400],
    ['wider', 'mouse', 400, 600],
    ['narrower', 'touch', 600, 400]
  ]) {
    test(`#982 (jQuery ${jquery}, ${kind}): a click before the redraw is what it is after it, container ${width}`, (t) => {
      const p = page(t, jquery);
      for (const [name, config, part, at, on400, on600] of CLICKS) {
        const value = to === 400 ? on400 : on600;
        expectAsLate(p, config, { from, to, part, kind, at }, value, clicked(pair(value)), name);
      }
    });
  }

  // jQuery 3.3 and later report 0 for a hidden container, older builds 100 px. The plugin does the same
  // with either number on every build, so both are run on both. A slider that was never drawn has a bar
  // with no width, so its bar is not clicked.
  // Bug caught: a slider that was never drawn left out of the condition (`width && this.coords.w_rs_old
  // && (...)`): the click is ignored, with one onFinish.
  test(`#982 (jQuery ${jquery}): a click on a slider built hidden and just shown is what it is after the redraw`, (t) => {
    const p = page(t, jquery);
    for (const [hidden, state] of [
      [0, { target: 'base_geometry', w_rs: 0, w_rs_old: 0 }],
      [100, { target: null, w_rs: 100, w_rs_old: 100 }]
    ]) {
      for (const [name, config, part, at, , value] of CLICKS) {
        if (hidden === 0 && part === 'bar') continue;
        expectAsLate(p, config, { from: hidden, to: 600, part, at, state }, value, clicked(pair(value)), `${name}, hidden width ${hidden}`);
      }
    }
  });

  // ---- shown again at the width it was drawn at ------------------------------------------------

  // A redraw while the slider is hidden measures the width 0 and draws nothing.
  // Characterization at the old width (green before the fix: the click waited for the redraw, which
  // had no resize to settle). Bug caught: the click ended after its draw (`this.updateScene(); return;`).
  // At another width the click was ignored. Bug caught: the draw removed.
  test(`#982 (jQuery ${jquery}): a click on a slider hidden for a redraw and shown again is what it is after the redraw`, (t) => {
    const p = page(t, jquery);
    const row = { before: (s) => { s.resize(0); s.tick(); }, state: { target: null, w_rs: 0, w_rs_old: 600 } };
    for (const [name, config, part, at, on400, on600] of CLICKS) {
      expectAsLate(p, config, { ...row, to: 600, part, at }, on600, clicked(pair(on600)), `${name}, at the old width`);
      expectAsLate(p, config, { ...row, to: 400, part, at }, on400, clicked(pair(on400)), `${name}, at another width`);
    }
  });

  // update() on a hidden slider settles the value and leaves the drawing for later. A click took the
  // place of that drawing: onChange did not fire, the DOM events of the new value were missing, and on a
  // double slider the other handle stood at its old place.
  // Bug caught: the comparison with coords.w_rs removed (hidden width 0: the width is the one last drawn).
  test(`#982 (jQuery ${jquery}): after hide, update() and show, a click before the redraw is what it is after it`, (t) => {
    const p = page(t, jquery);
    for (const [hidden, state] of [
      [0, { target: 'base_geometry', w_rs: 0, w_rs_old: 600 }],
      [100, { target: null, w_rs: 100, w_rs_old: 100 }]
    ]) {
      for (const [name, config, change, value] of [
        ['single', SINGLE, { from: 60 }, '81'],
        ['single, update({})', SINGLE, {}, '81'],
        ['double', DOUBLE, { from: 40, to: 70 }, '40;81'],
        ['drag_interval', INTERVAL, { from: 40, to: 70 }, '66;96']
      ]) {
        const before = (s) => { s.resize(hidden); s.slider.update(change); s.tick(); };
        // With no width a new value is not drawn, and its DOM events come with the click's draw.
        const settled = hidden === 0 && change.from ? DOM : [];
        expectAsLate(p, config, { to: 600, at: 0.8, before, state }, value,
          [...settled, ...clicked(pair(value))], `${name}, hidden width ${hidden}`);
      }
    }
  });

  // ---- something else waits for the same redraw ------------------------------------------------

  // An arrow key, a resize, a second arrow key and a click, with no redraw in between. The second key draws
  // the resize (#988), and the first key with it. The click then takes the place of the second key, which
  // still waits, as it does with no resize at all (the first row). The nine keys before make the second key
  // the tenth calculation in a row, the one that measures the track by itself: it used to leave the new
  // width measured and the old one drawn.
  // Bug caught: the draw at the top of moveByKey() removed (the second key is calculated on another width
  // than the one drawn, and the events of the first key report its value).
  test(`#982 (jQuery ${jquery}): an arrow key that waits, a resize, a second arrow key, then a click: the click is calculated on the new width`, (t) => {
    const p = page(t, jquery);
    for (const [to, value, heard] of [
      [600, '81', clicked('81;100')], [400, '82', [...clicked('39;100'), ...clicked('82;100')]]
    ]) {
      const s = p.build(SINGLE, 600);
      for (let i = 0; i < 8; i++) { s.key(RIGHT); s.tick(); }
      assert.equal(s.value(), '38', 'setup');
      s.heard.length = 0;
      s.key(RIGHT);
      s.resize(to);
      s.slider.$cache.line.trigger(p.$.Event('keydown', { which: RIGHT }));
      s.click(0.8 * to);
      s.tick();
      assert.equal(s.value(), value, `${to} px`);
      assert.deepEqual(s.heard, heard, `${to} px`);
    }
  });

  // The late reference: the redraw takes the first click (with its onChange, since #988 also when it is
  // drawn with the resize) and the second click is one of its own. Before the fix the second click
  // replaced the first and was calculated with the old width (12 here).
  // Bug caught: the draw left out while a click waits (`!this.is_click && width && (...)`).
  test(`#982 (jQuery ${jquery}): a click, a resize and a second click before one redraw: both clicks count, as after the redraw`, (t) => {
    const p = page(t, jquery);
    // 80 % of the 600 px track, then 20 % of the 400 px one.
    const row = { at: 0.2, before: (s) => s.click(480) };
    for (const [name, config, target, first, value] of [
      ['single', SINGLE, 'single', '81;100', '18'],
      ['double', DOUBLE, 'to', '20;81', '18;81'],
      ['drag_interval', INTERVAL, 'both_one', '66;96', '3;33']
    ]) {
      expectAsLate(p, config, { ...row, state: { target, w_rs: 600, w_rs_old: 600 } }, value,
        [...clicked(first), ...clicked(pair(value))], name);
    }
  });

  // The draw calls the onFinish of the first click inside the second one.
  // Bugs caught: the stop for a destroyed slider removed (an error), for a disabled or a blocked one
  // (the second click counts), and the click ended after its draw (update({}) and reset(): 18 is lost).
  test(`#982 (jQuery ${jquery}): update(), reset() or destroy() from the onFinish of a click that waits, then a second click: as after the redraw`, (t) => {
    const p = page(t, jquery);
    const row = { at: 0.2, before: (s) => s.click(480), state: { target: 'single', w_rs: 600, w_rs_old: 600 } };
    // The click waited when the resize was drawn, and it fires its onChange (#988; not before).
    const first = clicked('81;100');
    for (const [name, onFinish, value, heard] of [
      ['update({})', (sl) => sl.update({}), '18', [...first, 'onUpdate 81;100', ...clicked('18;100')]],
      ['reset()', (sl) => sl.reset(), '18', [...first, 'onUpdate 30;100', ...DOM, ...clicked('18;100')]],
      ['destroy()', (sl) => sl.destroy(), '81', first],
      ['update({disable: true})', (sl) => sl.update({ disable: true }), '81', [...first, 'onUpdate 81;100']],
      ['update({block: true})', (sl) => sl.update({ block: true }), '81', [...first, 'onUpdate 81;100']]
    ]) {
      expectAsLate(p, SINGLE, { ...row, hooks: { onFinish } }, value, heard, name);
    }
  });

  // ---- the resize changes the value ------------------------------------------------------------

  // Bug caught: the draw removed (one pair of DOM events and no onChange).
  test(`#982 (jQuery ${jquery}): a resize that settles the value on the step scale, then a click: the settled value, then the clicked one`, (t) => {
    const p = page(t, jquery);
    expectAsLate(p, SETTLES, { at: 0.8 }, '-0.2', [...DOM, ...clicked('-0.2;-0.15')], 'at 80 %');
    expectAsLate(p, SETTLES, { at: 0.2 }, '-1.15', [...DOM, ...clicked('-1.15;-0.15')], 'at 20 %');
  });

  // The settling draw runs inside the click, and its change event runs page code there. After the calls
  // listed here, the late click counts on a slider that was rebuilt, and not on one that is disabled,
  // blocked or destroyed.
  // Bugs caught: the stop for a destroyed slider removed (an error), for a disabled or a blocked one (the
  // click counts), and the click ended when the draw rebuilt the slider (update({}) and reset()).
  test(`#982 (jQuery ${jquery}): update(), reset() or destroy() from the change event of the settling draw: the click ends as after the redraw`, (t) => {
    const p = page(t, jquery);
    // The input event of the outer draw follows the rebuild. #985: a rebuild that keeps the settled
    // value reports nothing, one that sets another value reports it with a pair of its own, and the
    // draw of a resize fires no onChange.
    const rebuilt = (value) => ['dom change', `onUpdate ${value};-0.15`, 'dom input'];
    const moved = (value) => ['dom change', `onUpdate ${value};-0.15`, 'dom change', 'dom input', 'dom input'];
    for (const [name, change, value, heard] of [
      ['update({})', (sl) => sl.update({}), '-1.15', [...rebuilt('-0.3'), ...clicked('-1.15;-0.15')]],
      ['update({from: -0.9})', (sl) => sl.update({ from: -0.9 }), '-1.15', [...moved('-0.9'), ...clicked('-1.15;-0.15')]],
      ['reset()', (sl) => sl.reset(), '-1.15', [...moved('-0.6'), ...clicked('-1.15;-0.15')]],
      ['destroy()', (sl) => sl.destroy(), '-0.3', DOM],
      ['update({disable: true})', (sl) => sl.update({ disable: true }), '-0.3', rebuilt('-0.3')],
      ['update({block: true})', (sl) => sl.update({ block: true }), '-0.3', rebuilt('-0.3')]
    ]) {
      expectAsLate(p, SETTLES, { at: 0.2, hooks: { change } }, value, heard, name);
    }
  });

  // Page code in that draw can also move the slider on the page. The box goes 240 px to the right, so
  // the pointer at 320 px is at 20 % of the track.
  // Bug caught: the offset of the track read before the draw (-0.2, the value at 80 %).
  test(`#982 (jQuery ${jquery}): a change listener of the settling draw moves the slider: the click counts from its new place`, (t) => {
    const p = page(t, jquery);
    const change = (sl, box) => { box.left = 240; };
    expectAsLate(p, SETTLES, { x: 320, hooks: { change } }, '-1.15', [...DOM, ...clicked('-1.15;-0.15')], 'moved');
  });

  // ---- no draw ---------------------------------------------------------------------------------

  // Characterization (green before the fix): with no width there is nothing to draw, and the click is
  // calculated on the last drawn width. Reference: 2.6.3, as literals, except that the click fires its
  // onChange also when the slider is shown at another width (#988; not before).
  // Bug caught: `width &&` removed from the condition: drawHandles() writes the width 0 into coords.w_rs,
  // and the click is ignored when the slider is shown at another width.
  test(`#982 (jQuery ${jquery}): a click while the track has no width counts as before when the slider is shown`, (t) => {
    const p = page(t, jquery);
    for (const [to, heard] of [[600, clicked('81;100')], [400, clicked('81;100')]]) {
      const s = p.build(SINGLE, 600);
      s.resize(0);
      assert.deepEqual(s.state(), { target: null, w_rs: 600, w_rs_old: 600 }, 'setup');
      s.click(480);
      s.tick();
      assert.deepEqual(s.heard, [], `shown at ${to}: nothing is drawn while there is no width`);
      s.resize(to);
      s.tick();
      assert.equal(s.value(), '81', `shown at ${to}`);
      assert.deepEqual(s.heard, heard, `shown at ${to}`);
      assert.equal(s.armed(), false, `shown at ${to}`);
    }
  });

  // Characterization (green before the fix). Bug caught: the draw placed before the check for the right
  // mouse button: the settled value's DOM events fire inside the press.
  test(`#982 (jQuery ${jquery}): a press with the right mouse button on the track after a resize does nothing`, (t) => {
    const p = page(t, jquery);
    const s = p.build(SETTLES, 600);
    s.resize(400);
    s.click(320, 'line', 'mouse', 2);
    assert.equal(s.value(), '-0.4');
    assert.deepEqual(s.heard, []);
    s.tick();
    assert.equal(s.value(), '-0.3', 'the redraw settles the resize');
    assert.deepEqual(s.heard, DOM);
  });

  // Bug caught: the width read from the first slider on the page instead of the clicked one
  // (`$(".irs .irs").outerWidth(false)`): 53 for 82 on the second slider.
  test(`#982 (jQuery ${jquery}): of two sliders on a page only the clicked one changes`, (t) => {
    const p = page(t, jquery);
    const first = p.build(SINGLE, 600);
    const second = p.build(SINGLE, 600);
    second.resize(400);
    assert.deepEqual(second.state(), { target: null, w_rs: 600, w_rs_old: 600 }, 'setup');
    second.click(320);
    for (const s of [first, second]) s.tick();
    assert.equal(second.value(), '82');
    assert.deepEqual(second.heard, clicked('82;100'));
    assert.equal(first.value(), '30');
    assert.deepEqual(first.heard, []);

    // A click on the first one leaves a resize of the second to the second's own redraw.
    // Bug caught: the click also draws the other sliders of the page.
    second.heard.length = 0;
    second.resize(600);
    first.click(120);
    // Its target is still the handle of its own click above; a draw would clear it.
    assert.deepEqual(second.state(), { target: 'single', w_rs: 400, w_rs_old: 400 }, 'a click on the first does not draw the second');
    for (const s of [first, second]) s.tick();
    assert.equal(first.value(), '19');
    assert.deepEqual(first.heard, clicked('19;100'));
    assert.equal(second.value(), '82');
    assert.deepEqual(second.heard, []);
  });
}
