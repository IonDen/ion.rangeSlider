import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { generate } from '../browser/matrix/generate-configs.mjs';
import { midValue } from '../browser/matrix/script.mjs';

// #888, #897: a slider built, updated or reset while its container is hidden must end up
// exactly where the same slider does when it was never hidden. That covers what it hands its
// callbacks (every key of every payload except the input and slider refs, compared strictly:
// a key present but undefined on one side and missing on the other is a difference), the text
// in its input, and, once it is shown, where it draws its handles, bar and value labels and
// which of the min/max labels it shows (the labels' inline left and visibility, which the
// layout stub below makes deterministic).
//
// Layout is stubbed through $.fn.outerWidth: the track is 600 px (or 400 px, see below),
// handles 16 px and labels 40 px while the container is "shown", and everything is 0 while it
// is "hidden", which is what jQuery 3.3 and later report for an element inside a display:none
// container. "Showing" the container is the idle tick's own call, drawHandles(). Both jQuery
// builds run (the npm 3.7.1 and the vendored 1.8.3); with this stub both measure a hidden
// track as zero.
//
// Every configuration runs through the cross-product
//   {built hidden, drawn at 600 px then hidden} x {no call, update({from: middle}), reset()}
//   x {shown at 600 px, shown at 400 px}
// against its never-hidden twin:
//   - drawn then hidden: the twin is built at 600 px, gets the same call with the container
//     shown, and in the 400 px cells is then resized to 400 px (the idle tick's relayout).
//   - built hidden: the twin is built visible at the width the hidden slider is first shown
//     at, and gets the same call. A slider built hidden has never had a width before it is
//     shown, so there is no earlier width to resize its twin from; building the twin at 600
//     and resizing it to 400 would compare a slider that settled its pair once more (every
//     resize settles it again) against one that never saw 600.
// reset() goes back to the configured pair, which validate() leaves where it is when it is
// off the scale, so it settles that pair from scratch. The configurations are the browser
// matrix generator's (seeds 1 to 3, deterministic), its named cases once, and the shapes the
// reviews of #888 found by hand.
//
// Bugs caught (each proven with testkit mutate, see the report of #888):
//   - calc()'s widthless branch without its calcResult() call (the input and payloads of a
//     slider built hidden are whatever validate() left: #888/#897 back);
//   - the widthless branch nulling this.target (the round-2 shape): a slider drawn, hidden,
//     updated and shown again at the same width keeps its old handle position;
//   - drawHandles() settling a pending "base_geometry" pair again on the first draw (the
//     round-3 shape): a slider built hidden and updated or reset while hidden ends a pass
//     further on than its twin (the {min: -100.25, ...} case below);
//   - init() without the second base pass for a slider it could not draw: the hidden build's
//     onInit carries the first pass's from_percent.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const PRETTIFY_SOURCES = { __prettify_src: 'prettify', __prettify_grid_src: 'prettify_grid', __prettify_min_max_src: 'prettify_min_max' };
const CALLBACKS = ['onStart', 'onInit', 'onChange', 'onFinish', 'onUpdate'];

/** The matrix generator's configurations for seeds 1 to 3 (named cases once) plus the hand-found shapes. */
function configurations() {
  const list = [];
  for (const seed of [1, 2, 3]) {
    for (const entry of generate(seed)) {
      if (seed > 1 && entry.id[0] === 'n') continue;
      list.push({ id: `s${seed}-${entry.id}`, config: entry.config, attrs: entry.attrs || {}, effective: entry.effective });
    }
  }
  const byHand = [
    // #888 review: onInit.from_percent of a hidden build came from one base pass, a visible
    // build's from two (init()'s calc() and the first drawHandles()).
    { type: 'single', min: -100.25, max: 100.75, step: 2.5, from: -77.69 },
    { type: 'double', min: -100.25, max: 100.75, step: 2.5, from: -77.69, to: 12.31 },
    // #888 review: hidden, updated, shown again at the same width.
    { min: 0, max: 100, from: 10 },
    { type: 'double', min: 0, max: 100, from: 10, to: 30 },
    // #888 itself, and a values-mode limit between two entries.
    { values: [10, 20, 30, 40, 50], from: 1 },
    { type: 'double', values: ['10', '20', '30', '40', '50'], from: 1, to: 3, from_min: 2.4 }
  ];
  byHand.forEach((config, i) => list.push({ id: `h${i + 1}`, config, attrs: {}, effective: config }));
  // update() to a value off the step scale: validate() leaves it there and calc() settles it,
  // so a second settling (one pass too many) shows (#888 review repros).
  const offScaleUpdates = [
    [{ min: -0.75, max: 0.25, step: 0.5 }, { from: 0.18 }],
    [{ min: -100.25, max: 100.75, step: 2.5, from: -77.69 }, { from: -12.31 }],
    [{ type: 'double', min: -100.25, max: 100.75, step: 2.5, from: -77.69, to: 12.31 }, { from: -40.31 }]
  ];
  offScaleUpdates.forEach(([config, update], i) => list.push({ id: `u${i + 1}`, config, attrs: {}, effective: config, update }));
  return list;
}

const CONFIGS = configurations();

/** One jsdom window per jQuery build, with the layout stub and the page global a site demo reads. */
function page(jquery) {
  const dom = new JSDOM('<!doctype html><html><body><div id="wrap"></div></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  window.lang = 'en-US';
  const $ = window.jQuery;
  const layout = { hidden: false, track: 600 };
  $.fn.outerWidth = function () {
    const el = this[0];
    if (!el) return null;
    if (layout.hidden) return 0;
    const cls = ' ' + (el.className || '') + ' ';
    if (cls === ' irs ') return layout.track;
    if (cls.indexOf(' irs-handle ') >= 0) return 16;
    return 40;
  };
  return { window, $, layout };
}

/** The configuration's options as live values, with recorders on every callback. */
function optionsOf(window, entry, log) {
  const options = {};
  for (const key of Object.keys(entry.config)) {
    if (PRETTIFY_SOURCES[key]) options[PRETTIFY_SOURCES[key]] = window.eval(`(${entry.config[key]})`);
    else options[key] = entry.config[key];
  }
  for (const name of CALLBACKS) {
    options[name] = (data) => {
      const copy = {};
      for (const key of Object.keys(data)) {
        if (key !== 'input' && key !== 'slider') copy[key] = data[key];
      }
      log.push({ type: name, data: copy });
    };
  }
  return options;
}

/** Builds the configuration on a fresh input in the page and returns what the scenario reads. */
function build(env, entry) {
  const { window, $ } = env;
  const wrap = window.document.getElementById('wrap');
  wrap.innerHTML = '';
  const input = window.document.createElement('input');
  for (const name of Object.keys(entry.attrs)) input.setAttribute(name, entry.attrs[name]);
  wrap.appendChild(input);
  const log = [];
  $(input).ionRangeSlider(optionsOf(window, entry, log));
  return { slider: $.data(input, 'ionRangeSlider'), input, log };
}

/** Where the slider draws its handles, bar and value labels, as the inline styles it wrote. */
function geometry(slider) {
  const c = slider.$cache;
  const handles = slider.options.type === 'single' ? [c.s_single] : [c.s_from, c.s_to];
  const style = (el) => ({ left: el[0].style.left, visibility: el[0].style.visibility });
  return {
    handles: handles.map((h) => h[0].style.left),
    bar: [c.bar[0].style.left, c.bar[0].style.width],
    labels: { single: style(c.single), from: style(c.from), to: style(c.to), min: style(c.min), max: style(c.max) }
  };
}

/** The state a scenario ends in: every payload so far, the input text, the drawn geometry. */
function report(run) {
  return { payloads: run.log, input: run.input.value, geometry: geometry(run.slider) };
}

const ORIGINS = ['built hidden', 'drawn then hidden'];
const CALLS = {
  'no call': null,
  'update()': (slider, entry) => slider.update(entry.update || { from: midValue(entry.effective) }),
  'reset()': (slider) => slider.reset()
};
const WIDTHS = { 'shown at 600 px': 600, 'shown at 400 px': 400 };

/** The hidden run and its never-hidden twin for one cell, as [hidden, visible] reports. */
function cell(env, entry, origin, call, width) {
  const act = CALLS[call];
  // The twin.
  env.layout.hidden = false;
  env.layout.track = origin === 'built hidden' ? width : 600;
  const twin = build(env, entry);
  if (act) act(twin.slider, entry);
  twin.slider.drawHandles();
  env.layout.track = width;
  twin.slider.drawHandles();
  const seen = report(twin);
  twin.slider.destroy();

  // The hidden run.
  env.layout.track = 600;
  env.layout.hidden = origin === 'built hidden';
  const run = build(env, entry);
  env.layout.hidden = true;
  if (act) act(run.slider, entry);
  env.layout.hidden = false;
  env.layout.track = width;
  run.slider.drawHandles();
  const shown = report(run);
  run.slider.destroy();
  return [shown, seen];
}

test(`the differential covers at least 300 configurations (${CONFIGS.length})`, () => {
  assert.ok(CONFIGS.length >= 300, `only ${CONFIGS.length} configurations`);
});

for (const jquery of Object.keys(JQUERY)) {
  for (const origin of ORIGINS) {
    for (const call of Object.keys(CALLS)) {
      for (const width of Object.keys(WIDTHS)) {
        test(`hidden equals visible: ${origin}, ${call}, ${width} (jQuery ${jquery}, ${CONFIGS.length} configurations)`, (t) => {
          const env = page(jquery);
          t.after(() => env.window.close());
          assert.equal(env.$.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');
          const mismatches = [];
          for (const entry of CONFIGS) {
            const [hidden, visible] = cell(env, entry, origin, call, WIDTHS[width]);
            // Guard: the twin must have been built and have reported, or two empty reports
            // would compare equal.
            assert.deepEqual(visible.payloads.slice(0, 2).map((e) => e.type), ['onStart', 'onInit'], `setup: ${entry.id}'s twin must report onStart and onInit first`);
            try {
              assert.deepStrictEqual(hidden, visible);
            } catch (error) {
              mismatches.push(`${entry.id}: ${error.message.split('\n').slice(0, 40).join('\n')}`);
            }
          }
          assert.equal(mismatches.length, 0, `${mismatches.length} configurations differ (${mismatches.map((m) => m.split(':')[0]).slice(0, 20).join(' ')}); the first:\n${mismatches[0]}`);
        });
      }
    }
  }
}

// Only the "base" pass settles the pair without a width. A pointer target means a place on a
// track that has no width yet, so calc() leaves it alone and it is applied on the first draw
// with a width, as before #888 (when calc() left every target alone without a width). Here the
// slider was drawn, its container hidden (the idle tick measures 0), and a click on the track
// comes in programmatically; once shown, the click lands at 400 px of 600, the value 67.
// Characterization of the pre-#888 behaviour for pointer targets.
// Mutation caught: calc()'s widthless branch -> `if (this.target === "base") {` becomes
// `if (true) {`, the base pass swallows the click's target and the slider stays on 10.
for (const jquery of Object.keys(JQUERY)) {
  test(`a track click that comes while the slider has no width is applied once it is shown, as before #888 (jQuery ${jquery})`, (t) => {
    const env = page(jquery);
    t.after(() => env.window.close());
    env.$.fn.offset = function () { return { left: 0, top: 0 }; };
    const run = build(env, { config: { min: 0, max: 100, from: 10 }, attrs: {} });
    env.layout.hidden = true;
    run.slider.drawHandles();
    assert.equal(run.slider.coords.w_rs, 0, 'setup: the idle tick must have measured no width');

    run.slider.pointerClick('click', { pageX: 400, preventDefault() {} });
    env.layout.hidden = false;
    run.slider.drawHandles();

    assert.equal(run.input.value, '67');
    assert.deepEqual(run.log.map((e) => e.type), ['onStart', 'onInit', 'onChange', 'onFinish']);
    run.slider.destroy();
  });
}
