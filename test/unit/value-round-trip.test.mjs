import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { generate } from '../browser/matrix/generate-configs.mjs';

// #958: a value the slider reports must keep its position through every recalculation. The
// issue's slider {min: -0.395, max: 0.312, step: 0.25} has four handle positions, which report
// -0.395, -0.15, 0.1 and 0.312 (min, one step, two steps, max). In 2.6.0 a recalculation turned
// -0.15 into -0.16 and 0.1 into 0.09, then 0.07: the right arrow from min gave -0.16 and 0.09, a
// resize or update() then gave 0.07, and a slider built on 0.1 reported 0.08 in onStart and 0.07
// in onInit. The fix makes the trip from a reported value to its position and back exact, so
// every path (build, update(), reset(), resize, keys, track click, drag) keeps the value.
//
// Cause: with a negative min the conversion shifts the scale by -min, rounds to the step's
// decimals, shifts back and rounds to the step's decimals again. With min's decimals beyond the
// step's equal to exactly half a unit (0.395 = 0.39 + 0.005), the second rounding drops that
// half, and converting the reported value back brings it in as an exact tie (0.245 for -0.15),
// which binary rounding settles downward: 0.24 - 0.395 reports -0.16.
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth (the pattern of
// hidden-visible-differential.test.mjs): a 600 px track, 16 px handles, 40 px labels, and a
// resize is the idle tick's own call, drawHandles(), after the track width changes. Both jQuery
// builds run (npm 3.7.1 and the vendored 1.8.3).

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const LEFT = 37;
const RIGHT = 39;
const HANDLE = 16;

/** The issue's slider. */
const SHAPE = { min: -0.395, max: 0.312, step: 0.25 };

/** One jsdom page per jQuery build with the layout stub; `layout.track` is the track width. */
function page(t, jquery) {
  const dom = new JSDOM('<!doctype html><html><body><div id="wrap"></div></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  const $ = window.jQuery;
  const layout = { track: 600 };
  $.fn.outerWidth = function () {
    const el = this[0];
    if (!el) return null;
    const cls = ' ' + (el.className || '') + ' ';
    if (cls === ' irs ') return layout.track;
    if (cls.indexOf(' irs-handle ') >= 0) return HANDLE;
    return 40;
  };
  $.fn.offset = function () { return { left: 0, top: 0 }; };
  const open = [];
  t.after(() => { for (const s of open) if (s.input) s.destroy(); window.close(); });
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');

  /** Builds a slider on a fresh input; records every callback's from/to as it fires. */
  function build(options) {
    layout.track = 600;
    const wrap = window.document.getElementById('wrap');
    wrap.innerHTML = '';
    const input = window.document.createElement('input');
    wrap.appendChild(input);
    const events = [];
    const record = (type) => (r) => { events.push({ type, from: r.from, to: r.to }); };
    $(input).ionRangeSlider(Object.assign({}, options, {
      onStart: record('onStart'),
      onInit: record('onInit'),
      onChange: record('onChange'),
      onFinish: record('onFinish'),
      onUpdate: record('onUpdate')
    }));
    const slider = $.data(input, 'ionRangeSlider');
    open.push(slider);
    return {
      slider,
      events,
      value: () => input.value,
      tick: () => slider.drawHandles(),
      /** The idle tick after the container changed width. */
      resize: (width) => { layout.track = width; slider.drawHandles(); },
      /** One key press on the focused track, then the render tick that draws it. */
      press: (which) => {
        slider.$cache.line.trigger('focus');
        slider.$cache.line.trigger($.Event('keydown', { which }));
        slider.drawHandles();
      },
      /** A click on the track at pixel x, then the render tick. */
      click: (x) => {
        slider.pointerClick('click', { pageX: x, preventDefault() {} });
        slider.drawHandles();
      },
      /** A drag of a handle (the single one by default) to pixel x, then the render tick. */
      drag: (x, handle = 's_single') => {
        // The press is on the handle's own centre, so the drag carries no offset from the handle.
        const percent = handle === 's_to' ? slider.result.to_percent : slider.result.from_percent;
        slider.$cache[handle].trigger($.Event('mousedown', { pageX: pixelOf(percent) }));
        slider.$cache.body.trigger($.Event('mousemove', { pageX: x }));
        slider.drawHandles();
        slider.$cache.win.trigger($.Event('mouseup'));
        slider.drawHandles();
      }
    };
  }
  return { build, layout };
}

/** The pixel under the centre of a handle standing at `percent` of the value range (600 px track). */
const pixelOf = (percent) => Math.round(HANDLE / 2 + percent / 100 * (600 - HANDLE));

/** The first `onStart` and `onInit` as [from, to] pairs. */
const startAndInit = (s) => ['onStart', 'onInit'].map((type) => {
  const e = s.events.find((x) => x.type === type);
  return e && [e.from, e.to];
});

for (const jquery of Object.keys(JQUERY)) {
  // The issue's key presses. Bug caught: the #958 correction in convertToValue() removed (the
  // presses report -0.16 and 0.09, and the resize turns 0.09 into 0.07).
  test(`#958 (jQuery ${jquery}): two right arrows from min report -0.15 and 0.1, kept by a resize and update()`, (t) => {
    const s = page(t, jquery).build(SHAPE);
    s.tick();
    assert.equal(s.value(), '-0.395');

    s.press(RIGHT);
    assert.equal(s.value(), '-0.15');
    s.press(RIGHT);
    assert.equal(s.value(), '0.1');
    assert.deepEqual(s.events.filter((e) => e.type === 'onFinish').map((e) => e.from), [-0.15, 0.1]);

    s.resize(450);
    assert.equal(s.value(), '0.1');
    s.slider.update({});
    s.tick();
    assert.equal(s.value(), '0.1');
    assert.equal(s.events[s.events.length - 1].type, 'onUpdate');
    assert.equal(s.events[s.events.length - 1].from, 0.1);

    // The left arrow walks back over the same values.
    s.press(LEFT);
    assert.equal(s.value(), '-0.15');
    s.press(LEFT);
    assert.equal(s.value(), '-0.395');
  });

  // Starting values that are handle positions. reset() is tested from a moved handle: a key press
  // takes the handle off its start (-0.15 to 0.1, 0.1 to -0.15), then reset() brings it back.
  // Bug caught: the correction removed (-0.15 starts at -0.16; 0.1 reports 0.08 in onStart and
  // 0.07 in onInit); or reset() not restoring the original from (the value stays where the key
  // press put it).
  test(`#958 (jQuery ${jquery}): a slider built on -0.15 or 0.1 reports it in onStart, onInit, the input, update() and reset()`, (t) => {
    const p = page(t, jquery);
    for (const [from, key, moved] of [[-0.15, RIGHT, '0.1'], [0.1, LEFT, '-0.15']]) {
      const s = p.build(Object.assign({}, SHAPE, { from }));
      assert.deepEqual(startAndInit(s), [[from, 0.312], [from, 0.312]], `from ${from}`);
      assert.equal(s.value(), String(from));
      s.resize(500);
      assert.equal(s.value(), String(from), `from ${from} after a resize`);
      s.slider.update({ from });
      s.tick();
      s.press(key);
      assert.equal(s.value(), moved, `from ${from}: setup, the key press moves the handle`);
      s.slider.reset();
      s.tick();
      assert.deepEqual(s.events.filter((e) => e.type === 'onUpdate').map((e) => e.from), [from, from], `from ${from}: onUpdate of update() and reset()`);
      assert.equal(s.value(), String(from), `from ${from} after reset()`);
    }
  });

  // The double type on two handle positions; reset() is tested with both handles moved (the left
  // arrow takes `from` to min, a drag takes `to` to max). Bug caught: the correction removed (the
  // pair starts at -0.16 / 0.08 and onInit reports 0.07); or reset() not restoring the original
  // pair (`this.updateResult()` in reset() cut down to `this.updateFrom()` leaves `to` where the
  // drag put it).
  test(`#958 (jQuery ${jquery}): a double slider on -0.15 and 0.1 keeps both through the build, a resize, update() and reset()`, (t) => {
    const s = page(t, jquery).build(Object.assign({ type: 'double', from: -0.15, to: 0.1 }, SHAPE));
    assert.deepEqual(startAndInit(s), [[-0.15, 0.1], [-0.15, 0.1]]);
    assert.equal(s.value(), '-0.15;0.1');
    s.resize(420);
    s.slider.update({});
    s.tick();
    s.press(LEFT);
    assert.equal(s.value(), '-0.395;0.1', 'setup: the key press moves from to min');
    s.resize(600);   // pixelOf() assumes the 600 px track
    s.drag(pixelOf(100), 's_to');
    assert.equal(s.value(), '-0.395;0.312', 'setup: the drag moves to to max');
    s.slider.reset();
    s.tick();
    assert.deepEqual(s.events.filter((e) => e.type === 'onUpdate').map((e) => [e.from, e.to]), [[-0.15, 0.1], [-0.15, 0.1]]);
    assert.equal(s.value(), '-0.15;0.1');
  });

  // A click on the track and a drag to the third position. Bug caught: the correction removed
  // (both give 0.09, which the resize turns into 0.07).
  test(`#958 (jQuery ${jquery}): a track click and a drag to the third position report 0.1, kept by a resize`, (t) => {
    const p = page(t, jquery);
    const third = pixelOf(100 * 0.5 / 0.707);   // two steps of 0.25 over the range of 0.707

    const clicked = p.build(SHAPE);
    clicked.tick();
    clicked.click(third);
    assert.equal(clicked.value(), '0.1');
    clicked.resize(480);
    assert.equal(clicked.value(), '0.1');

    const dragged = p.build(SHAPE);
    dragged.tick();
    dragged.drag(third);
    assert.equal(dragged.value(), '0.1');
    dragged.resize(480);
    assert.equal(dragged.value(), '0.1');
  });

  // Start values no handle position reports are out of scope (#900): they land where they did
  // before the fix, 0 on -0.02 and 0.09 on 0.07 (green before and after). Bug caught: the fit
  // also accepting the value a unit above the computed one, not only the values the step
  // positions report: 0 would then start on 0.
  test(`#958 (jQuery ${jquery}): start values off the positions land where they did, 0 on -0.02 and 0.09 on 0.07 (#900)`, (t) => {
    const p = page(t, jquery);
    for (const [from, lands] of [[0, -0.02], [0.09, 0.07]]) {
      const s = p.build(Object.assign({}, SHAPE, { from }));
      assert.deepEqual(startAndInit(s), [[lands, 0.312], [lands, 0.312]], `from ${from}`);
      assert.equal(s.value(), String(lands));
    }
  });

  // A second slider of the same kind, checked on two positions that already kept their values
  // (-616.73 and -616.48, one and two steps above min; green before the fix too). It is no
  // control for the rest of its positions: on 09e27e6, 42 of its 1,706 came back changed (e.g.
  // -582.73 as -582.74, -192.48 as -192.49). Bug caught: the final rounding of a fractional
  // step widened to min's decimals (one step reports -616.725), the change #760 kept out of the
  // 2.x patches.
  test(`#958 (jQuery ${jquery}): a second slider of the same kind, {min: -616.975, max: -190.913, step: 0.25}: -616.73 and -616.48 stay put`, (t) => {
    const p = page(t, jquery);
    for (const from of [-616.73, -616.48]) {
      const s = p.build({ min: -616.975, max: -190.913, step: 0.25, from });
      assert.deepEqual(startAndInit(s), [[from, -190.913], [from, -190.913]]);
      s.resize(450);
      s.slider.update({});
      s.tick();
      assert.equal(s.value(), String(from));
    }
    const keys = p.build({ min: -616.975, max: -190.913, step: 0.25 });
    keys.tick();
    keys.press(RIGHT);
    keys.press(RIGHT);
    assert.equal(keys.value(), '-616.48');
  });
}

// ---- the lasting guard: every reachable value survives the trip to its position and back -----

/** Deterministic PRNG (mulberry32), so the generated settings are the same on every run. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Settings with negative and fractional min/max and fractional steps, step_from_min on and off,
 * both types, plus the issue's shapes and the #760/#869/#893 shapes.
 */
function generated(count) {
  const rng = mulberry32(958);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const round = (x, d) => +x.toFixed(d);
  const list = [
    SHAPE,
    Object.assign({ step_from_min: true }, SHAPE),
    { min: -616.975, max: -190.913, step: 0.25 },
    { min: -39.9, max: 111, step: 1 },
    { min: 0.01, max: 10, step: 1 },
    { min: -198.53, max: 100, step: 0.5 },
    { min: 0.5, max: 10.5, step: 1 },
    { min: 0.5, max: 10.5, step: 1, step_from_min: true }
  ];
  while (list.length < count) {
    const step = pick([1, 0.5, 0.25, 0.1, 0.05, 2.5, 0.2, 0.01, 0.125, 5, 0.3, 1.5, 0.75, 0.02]);
    let min = round((rng() < 0.65 ? -1 : 1) * rng() * pick([1, 10, 100, 1000]), pick([0, 1, 2, 3]));
    // One in four: the issue's kind exactly, a negative min whose decimals beyond the step's
    // are a single 5 (-0.395 with step 0.25).
    const sd = (String(step).split('.')[1] || '').length;
    if (sd && rng() < 0.25) min = -round(round(rng() * pick([1, 10, 100, 1000]), sd) + 5 / Math.pow(10, sd + 1), sd + 1);
    const span = round(step * (2 + Math.floor(rng() * 30)) + (rng() < 0.6 ? rng() * step : 0), pick([0, 1, 2, 3]));
    const max = round(min + Math.max(span, step), pick([0, 1, 2, 3]));
    if (!(max > min)) continue;
    const config = { min, max, step };
    if (rng() < 0.3) config.step_from_min = true;
    if (rng() < 0.3) config.type = 'double';
    list.push(config);
  }
  return list;
}

/** The matrix generator's settings (seed 1), reduced to what positions depend on. */
function matrixSettings() {
  return generate(1).map((entry) => {
    const c = entry.effective || entry.config;
    const out = {};
    for (const key of ['min', 'max', 'step', 'step_from_min', 'values', 'type']) {
      if (c[key] !== undefined) out[key] = c[key];
    }
    return out;
  });
}

/**
 * The values a handle can reach: the value reported at each step position k (k * p_step, as
 * calcWithStep() places it, the last one clamped to 100), which includes min and max. Empty for a
 * scale of more than 5000 steps (seven of the matrix's settings, e.g. 0..10000 with step 1).
 */
function reachable(slider) {
  const p = slider.coords.p_step;
  const values = [];
  if (!(p > 0) || 100 / p > 5000) return values;
  for (let k = 0; k * p < 100 + p; k++) {
    const v = slider.convertToValue(slider.calcWithStep(Math.min(100, k * p)));
    if (values[values.length - 1] !== v) values.push(v);
  }
  return values;
}

/**
 * Every step position as {percent, value}, as calcWithStep() places it and convertToValue()
 * reports it (not collapsed, unlike reachable()). Empty on a scale of more than 5000 steps.
 */
function positionsOf(slider) {
  const p = slider.coords.p_step;
  const list = [];
  if (!(p > 0) || 100 / p > 5000) return list;
  for (let k = 0; ; k++) {
    const percent = slider.calcWithStep(Math.min(100, k * p));
    list.push({ percent, value: slider.convertToValue(percent) });
    if (percent >= 100) break;
  }
  return list;
}

// #938: the position of max is not always 100 %. It is (max - min) / ((max - min) / 100), which
// works out a hair off 100 on some sliders (3.3 -> 99.99999999999999), and max is reported at
// that position all the same: it comes back unchanged like every other value. (Until #938 such a
// position was rounded to the step, and 16 of these settings reported a lower value for max.)
// The number of settings with such a max is pinned, so the check keeps covering them. The pins
// below (this one, the 7 long scales, the counts) depend on the settings: generated(400) plus the
// browser matrix generator's seed-1 settings (test/browser/matrix/generate-configs.mjs), so a
// change to either of them moves them.
const MAX_OFF_100 = 54;

// Bugs caught: the #958 correction in convertToValue() removed (the issue's -0.15 and 0.1 and
// the second slider's -582.73 come back a unit off, -0.15 as -0.16; on 09e27e6, 40 of the 88
// generated settings of the same kind fail, 204 values in all: 202 of them by one unit of the
// step's last decimal, the other two come back as min, half a unit away: {min: -155.805, max:
// -155.78, step: 0.01} brings -155.8 back as -155.805, and {min: -93.75, max: -92.35, step: 0.1}
// brings -93.7 back as -93.75); or the #938 return in convertToValue() removed (max comes back as
// a lower value on 16 of the settings whose max sits a hair off 100 %).
// The second half pins what a step position reports: the fit never changes the value a step
// position itself converts to (bug caught: fitStepValue() returning a neighbouring position's
// value without checking that it converts back to this very position, so every step position
// of the issue's kind reports its neighbour).
test('#958: every value a handle can reach comes back unchanged from its position (generated settings)', (t) => {
  const p = page(t, '3.7.1');
  const settings = generated(400).concat(matrixSettings());
  let values = 0;
  let positions = 0;
  let halfUnit = 0;
  let maxOff = 0;
  const long = [];
  const failures = [];
  const fitMoved = [];
  for (const config of settings) {
    const s = p.build(config).slider;
    const o = s.options;
    if (o.max === o.min) continue;
    if (!reachable(s).length) {
      long.push(JSON.stringify(config));
      s.destroy();
      continue;
    }
    // Count the settings of the issue's kind: a negative min whose decimals beyond a
    // fractional step's are a single 5.
    const sd = String(o.step).split('.')[1];
    const md = String(o.min).split('.')[1];
    if (o.min < 0 && sd && md && md.length === sd.length + 1 && md[md.length - 1] === '5') halfUnit++;
    // #938: max is checked like every other value, also when its position is a hair off 100 %.
    // (reachable() ends on max except where float noise ends its count one position early, as
    // on {min: -1.05, max: -0.75, step: 0.1}.)
    const list = reachable(s);
    if (list.indexOf(o.max) === -1) list.push(o.max);
    if (s.convertToPercent(o.max) !== 100) maxOff++;
    for (const v of list) {
      const back = s.convertToValue(s.convertToPercent(v));
      values++;
      if (back !== v) failures.push(`${JSON.stringify(config)}: ${v} -> ${back}`);
    }
    // Every step position strictly between the ends reports the same value with the fit and
    // without it (`convertToValue(p, true)` skips the fit): the fit exists for the values that
    // come back to a position, not to change what a position reports.
    for (let k = 1; k * s.coords.p_step < 100; k++) {
      const pos = s.calcWithStep(k * s.coords.p_step);
      if (!(pos > 0 && pos < 100)) continue;
      positions++;
      const fitted = s.convertToValue(pos);
      const plain = s.convertToValue(pos, true);
      if (fitted !== plain) fitMoved.push(`${JSON.stringify(config)}: position ${pos} reports ${plain}, with the fit ${fitted}`);
    }
    s.destroy();
  }
  // Non-empty guards: the property ran over the settings, the values, the step positions and
  // the issue's kind. Actual counts when written: 528 settings, 29406 values, 28426 step positions,
  // 88 of the issue's kind, 7 long scales, 54 with max a hair off 100 %; the floors sit just under
  // them.
  assert.ok(settings.length >= 525, `only ${settings.length} settings`);
  assert.ok(values >= 29400, `only ${values} values`);
  assert.ok(positions >= 28000, `only ${positions} step positions`);
  assert.ok(halfUnit >= 85, `only ${halfUnit} settings of the issue's kind`);
  assert.equal(long.length, 7, `scales left out for length: ${long.join(' ')}`);
  assert.deepEqual(failures, []);
  assert.deepEqual(fitMoved, []);
  assert.equal(maxOff, MAX_OFF_100, 'settings with max a hair off 100 %');
});

// The same values through the paths, and where the handle lands. Per setting: starts on several
// positions; the right arrow three times from min (each press moves `from` to the next value of
// reachable(), or to max) and the left arrow back; a drag of a handle to a middle step position
// and a click on three step positions, each expected on the value that position reports. A
// double setting also checks `to` (it stays at max through the key walk, and gets its own drag);
// its three clicks must move exactly one handle, which must land on the clicked position's value
// while the other keeps its own (which handle a click moves is not checked here: it is pinned in
// track-click-handle.test.mjs and the browser contract suite). After
// every leg the value must also survive a resize and update(). Bug caught: the correction
// removed (a start, a press, a click or a drag on the issue's kind of setting lands on a value
// off the position, or moves on the next recalculation); or a key press landing one position off;
// or a click shifted by one step on the double path (an inter-handle click lands a position off).
//
// A setting whose max works out a hair off 100 % (#938) is counted and pinned, and gets one more
// leg: a handle started on max reports max, at that position, and keeps it (the position is the
// slider's own convertToPercent(max) here; its number is pinned in max-reachable.test.mjs). A
// landing on max is asserted like any other, and so is a double's `to` at max. Bug caught: the
// #938 return in convertToValue() removed (the start on max reports a lower value on 8 of those
// settings).
//
// Left out of the landing checks, counted and pinned (every setting still gets its key walk,
// its starts and the stability check after every leg):
// - a setting of more than 100 steps (the three long scales, {min: -616.975, max: -190.913,
//   step: 0.25}, {min: -39.9, max: 111, step: 1} and {min: -198.53, max: 100, step: 0.5}): a
//   pixel is no longer one position, so the drag and the clicks are not asserted;
// - a setting of two step positions (min and max, 7 settings, single and double): no middle
//   position exists to aim the drag or the clicks at;
// - a position whose neighbour is less than 1 % (about 6 px) away, which a pixel cannot single
//   out (e.g. {min: -6.38, max: 143.7, step: 5}, whose last step sits 0.05 % short of max): no
//   drag or click is aimed at it.
// The pins (23 settings with max off 100 %, 3 long, 7 two-position, 40 crowded positions, 1 click
// on a handle per build) ride on generated(160) alone, the first 160 settings of the seeded list.
// The crowded count went from 28 to 40 because the clicks on double settings add 12 crowded
// positions.
const PATH_SETTINGS = 160;
const PATH_MAX_OFF_100 = 23;
const PATH_LONG = 3;
const PATH_TWO_POSITIONS = 7;
const PATH_CROWDED = 40;
const PATH_ON_HANDLE = 1;

for (const jquery of Object.keys(JQUERY)) {
  test(`#958 (jQuery ${jquery}): a start, keys, a click and a drag land on the reachable values and keep them through a resize and update() (generated settings)`, (t) => {
    const p = page(t, jquery);
    const settings = generated(PATH_SETTINGS);
    const wrong = [];
    let checks = 0;
    let landings = 0;
    let maxOff = 0;
    let long = 0;
    let twoPositions = 0;
    let crowded = 0;
    let onHandle = 0;
    const settle = (s) => { s.resize(470); s.resize(600); s.slider.update({}); s.tick(); };
    for (const config of settings) {
      const probe = p.build(config);
      const all = reachable(probe.slider);
      const o = probe.slider.options;
      const double = config.type === 'double';
      const flatMax = probe.slider.convertToPercent(o.max) !== 100;
      const label = JSON.stringify(config);
      const places = positionsOf(probe.slider);
      if (flatMax) {
        // #938: started on max, the handle reports max at max's own position, which is not 100 %
        // here, and a resize and update() keep both.
        maxOff++;
        const onMax = p.build(Object.assign({}, config, double ? { from: o.min, to: o.max } : { from: o.max }));
        const position = probe.slider.convertToPercent(o.max);
        const read = () => {
          const r = onMax.slider.result;
          return double ? `${r.to} at ${r.to_percent}` : `${r.from} at ${r.from_percent}`;
        };
        const built = read();
        settle(onMax);
        checks++;
        if (built !== `${o.max} at ${position}` || read() !== built) wrong.push(`start on max ${label}: ${built}, then ${read()}, expected ${o.max} at ${position}`);
      }
      if (places.length > 101) long++;

      /** Asserts the handles' values after a leg, then that a resize and update() keep them. */
      const expectAt = (what, s, from, to, lands = true) => {
        const check = (when) => {
          const r = s.slider.result;
          checks++;
          if (from !== undefined && r.from !== from) wrong.push(`${what} ${label}: ${when} from ${r.from}, expected ${from}`);
          if (double && to !== undefined && r.to !== to) wrong.push(`${what} ${label}: ${when} to ${r.to}, expected ${to}`);
        };
        if (lands) landings++;
        check('lands on');
        const before = s.value();
        settle(s);
        if (s.value() !== before) wrong.push(`${what} ${label}: ${before} -> ${s.value()} after a resize and update()`);
        check('keeps');
      };

      // A handful of positions per setting (the first ones, the middle, the last but one), and
      // every position on a setting of the issue's kind (negative min with more decimals than a
      // fractional step), where a value can move.
      const sd = String(config.step).split('.')[1];
      const md = String(config.min).split('.')[1];
      const kind = config.min < 0 && sd && md && md.length > sd.length;
      const picks = (kind ? all.slice(1, 25) : [all[1], all[2], all[Math.floor(all.length / 2)], all[all.length - 2]])
        .filter((v) => v !== undefined && v !== o.max);
      for (const v of picks) {
        const s = p.build(Object.assign({}, config, double ? { from: v, to: o.max } : { from: v }));
        const seen = startAndInit(s).map((pair) => pair[0]);
        settle(s);
        checks++;
        if (seen[0] !== v || seen[1] !== v || s.slider.result.from !== v) wrong.push(`start ${v} ${label}: ${seen.join(',')} -> ${s.slider.result.from}`);
      }

      // The key walk: right to the next reachable values, then left back over them.
      const keys = p.build(Object.assign({}, config, { from: o.min, to: o.max }));
      keys.tick();
      const n = Math.min(3, all.length - 1);
      for (let i = 1; i <= n; i++) {
        keys.press(RIGHT);
        expectAt(`key right ${i}`, keys, all[i], o.max);
      }
      for (let i = n - 1; i >= 0; i--) {
        keys.press(LEFT);
        expectAt(`key left ${n - i}`, keys, all[i], o.max);
      }

      // Drag and click: the pointer is put on the centre of a step position, so the expected
      // value is the one that position reports.
      if (places.length > 101) continue;
      const mid = Math.max(1, Math.floor(places.length / 2));
      if (mid >= places.length - 1) { twoPositions++; continue; }
      const pixelAt = (k) => pixelOf(places[k].percent);
      /** A position the pointer can single out: its neighbours are at least 1 % (about 6 px) away. */
      const apart = (k) => places[k].percent - places[k - 1].percent >= 1 && places[k + 1].percent - places[k].percent >= 1;
      if (apart(mid)) {
        const dragged = p.build(config);
        dragged.tick();
        dragged.drag(pixelAt(mid), double ? 's_from' : 's_single');
        expectAt('drag', dragged, places[mid].value, o.max);
        if (double) {
          const toDragged = p.build(config);
          toDragged.tick();
          toDragged.drag(pixelAt(mid), 's_to');
          expectAt('drag to', toDragged, o.min, places[mid].value);
        }
      } else {
        crowded++;
      }
      for (const k of [1, mid, places.length - 2]) {
        if (!apart(k)) { crowded++; continue; }
        const clicked = p.build(config);
        clicked.tick();
        const start = { from: clicked.slider.result.from, to: clicked.slider.result.to };
        clicked.click(pixelAt(k));
        if (!double) {
          expectAt(`click at position ${k}`, clicked, places[k].value);
          continue;
        }
        // A double click moves exactly one handle (which one is pinned elsewhere, see the header),
        // and the other must stay where it was. A click on the position a handle already stands on
        // moves nothing, and both keep their values. That happens once per build: in
        // {min: 7.75, max: 12.3, step: 0.5} two positions report 12.3. (Until #938 it happened
        // three times: in two settings whose max is a hair off 100 % `to` started on the last
        // step position's value instead of max.) Nothing lands there, so it is counted apart
        // (`onHandle`, pinned) and adds no landing.
        const r = clicked.slider.result;
        const moved = (r.from !== start.from) + (r.to !== start.to);
        if (moved === 0 && (places[k].value === start.from || places[k].value === start.to)) {
          onHandle++;
          expectAt(`click at position ${k} (on a handle)`, clicked, start.from, start.to, false);
        } else if (moved !== 1) {
          wrong.push(`click at position ${k} ${label}: ${moved} handles moved (${start.from};${start.to} -> ${r.from};${r.to})`);
        } else if (r.from !== start.from) {
          expectAt(`click at position ${k}`, clicked, places[k].value, start.to);
        } else {
          expectAt(`click at position ${k}`, clicked, start.from, places[k].value);
        }
      }
    }
    // Non-empty guards: the checks ran, and the exclusions are the counted ones. Actual counts
    // when written: 4346 checks, 1523 landings asserted; the floors sit just under them.
    assert.ok(checks >= 4340, `only ${checks} checks`);
    assert.ok(landings >= 1520, `only ${landings} landings asserted`);
    assert.deepEqual(wrong, []);
    assert.equal(maxOff, PATH_MAX_OFF_100, 'settings with max off 100 %');
    assert.equal(long, PATH_LONG, 'settings of more than 100 steps');
    assert.equal(twoPositions, PATH_TWO_POSITIONS, 'settings of two step positions');
    assert.equal(crowded, PATH_CROWDED, 'positions a pointer cannot single out');
    assert.equal(onHandle, PATH_ON_HANDLE, 'clicks on a position a handle already stands on');
  });
}

// The correction runs only on the kind of slider that drifted: a negative min with more decimals
// than a fractional step. Every other slider must never reach fitStepValue(), so a value it
// reports cannot change; one row per clause of the gate `abs && string && min_decimals > string &&
// !no_fit`: a min that is not negative, a whole-number step, and equal decimals (min_decimals
// not above the step's). The spy wraps the prototype method; the last row proves the spy sees the
// call on the issue's slider. Bug caught: the gate in convertToValue() widened, by dropping the
// sign clause, the fractional-step clause, or `>` becoming `>=`, which sends such a slider
// through the fit.
for (const jquery of Object.keys(JQUERY)) {
  test(`#958 (jQuery ${jquery}): the fit runs on the issue's kind of slider only (a spy on fitStepValue)`, (t) => {
    const p = page(t, jquery);
    const proto = Object.getPrototypeOf(p.build(SHAPE).slider);
    const original = proto.fitStepValue;
    let calls = 0;
    proto.fitStepValue = function () { calls++; return original.apply(this, arguments); };
    t.after(() => { proto.fitStepValue = original; });
    const exercise = (config) => {
      calls = 0;
      const s = p.build(config);
      s.tick();
      s.press(RIGHT);
      s.press(RIGHT);
      s.click(pixelOf(50));
      s.slider.update({});
      s.tick();
      return calls;
    };
    assert.equal(exercise({ min: 0.395, max: 3, step: 0.25 }), 0, 'a min that is not negative');
    assert.equal(exercise({ min: -0.395, max: 10, step: 1 }), 0, 'a whole-number step');
    assert.equal(exercise({ min: -0.25, max: 3, step: 0.25 }), 0, 'as many decimals in min as in the step');
    assert.ok(exercise(SHAPE) > 0, 'the spy sees the call on the issue\'s slider');
  });
}
