import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { scaleDecimals, scalePoint } from '../browser/lib/scale.mjs';

// #938: max is a value the slider can hold (readme settings table: "max: Maximum value"). On
// {min: 0, max: 3.3, step: 1} the values are 0, 1, 2, 3 and 3.3, yet in 2.6.1 a slider built on
// from: 3.3, update({from: 3.3}), reset(), the right arrow, a click at the end of the track and a
// drag to it all reported 3.
//
// Cause: a handle's value is read from its position in percent, and only a position of exactly
// 100 reported max. The position of max is (max - min) / ((max - min) / 100), which binary
// floating point does not always make 100: 3.3 / 0.033 is 99.99999999999999, and on
// {min: -0.05, max: 200.95, step: 0.5} it is 100.00000000000001. Any position other than 100 was
// rounded to the step, so 3.3 came back as 3 and 200.95 as 200.9. Two callers produce that
// position: calcBaseReal() (a build, update(), reset(), a resize) and checkDiapason() (keys, a
// click, a drag, a per-handle limit). The fix reports max at max's own position and leaves every
// position where it was, so the percent of a handle on max is the one it had: 99.99999999999999
// on the first slider, 100.00000000000001 on the second, exactly 100 where the division is exact.
//
// Not covered here, on purpose: where the left arrow goes from max. It can skip the last whole
// step (issue #936) and this fix does not touch the left arrow path; the tests below only check
// that such a press goes where it went before.
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth (the pattern of
// value-round-trip.test.mjs): a 600 px track, 16 px handles, 40 px labels; a resize is the idle
// tick's own call, drawHandles(), after the track width changes.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const LEFT = 37;
const RIGHT = 39;
const HANDLE = 16;

/** The issue's slider, and the position 3.3 has on it: 3.3 / 0.033. */
const SHAPE = { min: 0, max: 3.3, step: 1 };
const END = 99.99999999999999;

/** One jsdom page per jQuery build with the layout stub. `before` may replace prototype methods. */
function page(t, jquery, before) {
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
  let current = null;
  t.after(() => { if (current && current.input) current.destroy(); window.close(); });
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');

  /** Builds a slider on a fresh input (the previous one is destroyed); records every callback. */
  function build(options) {
    if (current && current.input) current.destroy();
    layout.track = 600;
    const wrap = window.document.getElementById('wrap');
    wrap.innerHTML = '';
    const input = window.document.createElement('input');
    wrap.appendChild(input);
    const events = [];
    const record = (type) => (r) => {
      events.push({ type, from: r.from, to: r.to, from_percent: r.from_percent, to_percent: r.to_percent });
    };
    $(input).ionRangeSlider(Object.assign({}, options, {
      onStart: record('onStart'),
      onInit: record('onInit'),
      onChange: record('onChange'),
      onFinish: record('onFinish'),
      onUpdate: record('onUpdate')
    }));
    const slider = $.data(input, 'ionRangeSlider');
    current = slider;
    return {
      slider,
      events,
      value: () => input.value,
      tick: () => slider.drawHandles(),
      /** The idle tick after the container changed width. */
      resize: (width) => { layout.track = width; slider.drawHandles(); },
      /** update() and the render tick that draws it. */
      update: (options) => { slider.update(options); slider.drawHandles(); },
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
      },
      /** A drag of the bar between the handles (drag_interval), pressed at its middle, to pixel x. */
      dragBar: (x) => {
        const middle = (slider.result.from_percent + slider.result.to_percent) / 2;
        slider.$cache.bar.trigger($.Event('mousedown', { pageX: pixelOf(middle) }));
        slider.$cache.body.trigger($.Event('mousemove', { pageX: x }));
        slider.drawHandles();
        slider.$cache.win.trigger($.Event('mouseup'));
        slider.drawHandles();
      }
    };
  }
  if (before) before(Object.getPrototypeOf(build({}).slider));
  return { build, layout };
}

/** The pixel under the centre of a handle standing at `percent` of the value range (600 px track). */
const pixelOf = (percent) => Math.round(HANDLE / 2 + percent / 100 * (600 - HANDLE));
/** The right end of the track: where a handle on max has its centre. */
const TRACK_END = pixelOf(100);
/** A pixel to the right of the track: a drag there stops the handle on the end of the track. */
const PAST_END = 700;

/** The `from` side of a callback's data. */
const fromOf = (e) => e && { from: e.from, from_percent: e.from_percent };
/** Both sides of a callback's data. */
const pairOf = (e) => e && { from: e.from, to: e.to, from_percent: e.from_percent, to_percent: e.to_percent };
/** The callbacks of one type, in order. */
const all = (s, type) => s.events.filter((e) => e.type === type);
/** The last callback of one type. */
const last = (s, type) => all(s, type).pop();
/** What the slider holds now: the input and the `from` side of result. */
const held = (s) => ({ input: s.value(), from: s.slider.result.from, from_percent: s.slider.result.from_percent });

for (const jquery of Object.keys(JQUERY)) {
  // ---- the issue's slider, through calcBaseReal(): a build, update(), reset(), a resize ---------

  // Bug caught: the #938 return in convertToValue() removed (every row reports 3 at 90.909 %).
  test(`#938 (jQuery ${jquery}): built on from 3.3, the slider reports 3.3 in onStart, onInit and the input, and keeps it through a resize`, (t) => {
    const s = page(t, jquery).build(Object.assign({ from: 3.3 }, SHAPE));

    assert.deepEqual(fromOf(last(s, 'onStart')), { from: 3.3, from_percent: END });
    assert.deepEqual(fromOf(last(s, 'onInit')), { from: 3.3, from_percent: END });
    assert.equal(s.value(), '3.3');
    s.tick();
    s.resize(450);
    assert.deepEqual(held(s), { input: '3.3', from: 3.3, from_percent: END });
  });

  // reset() is tested from a moved handle: a drag takes it to 1 first. Bug caught: as above (the
  // update and the reset report 3).
  test(`#938 (jQuery ${jquery}): update({from: 3.3}) and reset() report 3.3 in onUpdate and the input`, (t) => {
    const p = page(t, jquery);

    const updated = p.build(SHAPE);
    updated.tick();
    assert.equal(updated.value(), '0', 'setup: the slider starts on min');
    updated.update({ from: 3.3 });
    assert.deepEqual(fromOf(last(updated, 'onUpdate')), { from: 3.3, from_percent: END });
    assert.deepEqual(held(updated), { input: '3.3', from: 3.3, from_percent: END });
    updated.update({});
    assert.deepEqual(fromOf(last(updated, 'onUpdate')), { from: 3.3, from_percent: END }, 'after update({})');

    const reset = p.build(Object.assign({ from: 3.3 }, SHAPE));
    reset.tick();
    reset.drag(pixelOf(100 / 3.3));
    assert.equal(reset.value(), '1', 'setup: the drag moves the handle to 1');
    reset.slider.reset();
    reset.tick();
    assert.deepEqual(fromOf(last(reset, 'onUpdate')), { from: 3.3, from_percent: END });
    assert.equal(reset.value(), '3.3');
  });

  // ---- the issue's slider, through checkDiapason(): keys, a click, a drag, a limit -------------

  // The last whole step stays a value of its own: from 2 the right arrow gives 3, which a resize
  // and update() keep (this half is green before the fix too), and one more press gives 3.3.
  // Bug caught: the #938 return removed (the second press reports 3 at 99.99999999999999 % and
  // update() puts the handle back at 90.909 %); or the return comparing with a tolerance wide
  // enough to take in the step before (`percent > 90`): the first press reports 3.3.
  test(`#938 (jQuery ${jquery}): from 2 the right arrow gives 3, then 3.3, and update() and a resize keep each`, (t) => {
    const s = page(t, jquery).build(Object.assign({ from: 2 }, SHAPE));
    s.tick();

    s.press(RIGHT);
    assert.equal(s.value(), '3');
    s.update({});
    s.resize(450);
    assert.deepEqual(held(s), { input: '3', from: 3, from_percent: 90.9090909090909 });

    s.press(RIGHT);
    assert.equal(s.value(), '3.3');
    assert.deepEqual(all(s, 'onFinish').map(fromOf), [
      { from: 3, from_percent: 90.9090909090909 },
      { from: 3.3, from_percent: END }
    ]);
    s.update({});
    s.resize(600);
    assert.deepEqual(held(s), { input: '3.3', from: 3.3, from_percent: END });

    // The end of the track: one more press stays on max.
    s.press(RIGHT);
    assert.equal(s.value(), '3.3');
  });

  // Bug caught: the #938 return removed (the click and the drag report 3, and the resize then
  // moves the handle from the end of the track back to 90.909 %).
  test(`#938 (jQuery ${jquery}): a click at the right end of the track and a drag to it report 3.3, kept by a resize`, (t) => {
    const p = page(t, jquery);

    const clicked = p.build(SHAPE);
    clicked.tick();
    clicked.click(TRACK_END);
    assert.equal(clicked.value(), '3.3');
    assert.deepEqual(all(clicked, 'onFinish').map(fromOf), [{ from: 3.3, from_percent: END }]);
    clicked.resize(450);
    assert.deepEqual(held(clicked), { input: '3.3', from: 3.3, from_percent: END });

    const dragged = p.build(SHAPE);
    dragged.tick();
    dragged.drag(PAST_END);
    assert.equal(dragged.value(), '3.3');
    assert.deepEqual(fromOf(last(dragged, 'onChange')), { from: 3.3, from_percent: END });
    assert.deepEqual(all(dragged, 'onFinish').map(fromOf), [{ from: 3.3, from_percent: END }]);
    dragged.resize(450);
    assert.deepEqual(held(dragged), { input: '3.3', from: 3.3, from_percent: END });
  });

  // A limit equal to max cuts nothing off. Bug caught: the #938 return removed (both report 3).
  test(`#938 (jQuery ${jquery}): with from_max 3.3 the handle reaches 3.3 by a click and by its start value`, (t) => {
    const p = page(t, jquery);

    const clicked = p.build(Object.assign({ from_max: 3.3 }, SHAPE));
    clicked.tick();
    clicked.click(TRACK_END);
    assert.deepEqual(held(clicked), { input: '3.3', from: 3.3, from_percent: END });

    const built = p.build(Object.assign({ from_max: 3.3, from: 3.3 }, SHAPE));
    assert.deepEqual(fromOf(last(built, 'onStart')), { from: 3.3, from_percent: END });
    assert.equal(built.value(), '3.3');
  });

  // ---- double type ------------------------------------------------------------------------------

  // Bug caught: the #938 return removed (the pair is built as 1;3, the drag gives 0;3 and the
  // update 3;3).
  test(`#938 (jQuery ${jquery}): double type holds to on 3.3 (built, dragged) and both handles on 3.3 (update)`, (t) => {
    const p = page(t, jquery);

    const built = p.build(Object.assign({ type: 'double', from: 1, to: 3.3 }, SHAPE));
    const start = { from: 1, to: 3.3, from_percent: 30.3030303030303, to_percent: END };
    assert.deepEqual(pairOf(last(built, 'onStart')), start);
    assert.deepEqual(pairOf(last(built, 'onInit')), start);
    assert.equal(built.value(), '1;3.3');

    const dragged = p.build(Object.assign({ type: 'double', from: 0, to: 1 }, SHAPE));
    dragged.tick();
    dragged.drag(PAST_END, 's_to');
    assert.equal(dragged.value(), '0;3.3');
    assert.deepEqual(all(dragged, 'onFinish').map(pairOf), [{ from: 0, to: 3.3, from_percent: 0, to_percent: END }]);

    dragged.update({ from: 3.3, to: 3.3 });
    assert.deepEqual(pairOf(last(dragged, 'onUpdate')), { from: 3.3, to: 3.3, from_percent: END, to_percent: END });
    assert.equal(dragged.value(), '3.3;3.3');
    dragged.resize(450);
    assert.equal(dragged.value(), '3.3;3.3');
  });

  // ---- one more slider per direction of the float error -----------------------------------------

  // {min: 1, max: 4.3, step: 1}: 4.3 sits at 99.99999999999999 % and was reported as 4.
  // {min: -0.05, max: 200.95, step: 0.5}: 200.95 sits at 100.00000000000001 % and was reported as
  // 200.9. Each is checked through update(), a click at the end and its start value. Bug caught:
  // the #938 return removed; or the return taking only a position below 100
  // (`percent === this.convertToPercent(max)` narrowed with `&& percent < 100`): the second
  // slider reports 200.9.
  for (const [config, percent] of [[{ min: 1, max: 4.3, step: 1 }, 99.99999999999999], [{ min: -0.05, max: 200.95, step: 0.5 }, 100.00000000000001]]) {
    test(`#938 (jQuery ${jquery}): ${JSON.stringify(config)} holds max, at ${percent} %`, (t) => {
      const p = page(t, jquery);
      const max = config.max;
      const on = { input: String(max), from: max, from_percent: percent };

      const updated = p.build(config);
      updated.tick();
      assert.equal(updated.value(), String(config.min), 'setup: the slider starts on min');
      updated.update({ from: max });
      assert.deepEqual(held(updated), on, 'update({from: max})');
      updated.update({});
      updated.resize(450);
      assert.deepEqual(held(updated), on, 'after update({}) and a resize');

      const clicked = p.build(config);
      clicked.tick();
      clicked.click(TRACK_END);
      assert.deepEqual(held(clicked), on, 'a click at the end of the track');
      assert.deepEqual(all(clicked, 'onFinish').map(fromOf), [{ from: max, from_percent: percent }]);

      const built = p.build(Object.assign({ from: max }, config));
      assert.deepEqual(fromOf(last(built, 'onStart')), { from: max, from_percent: percent }, 'built on max');
    });
  }

  // ---- step_from_min -----------------------------------------------------------------------------

  // readme note "step_from_min": the values are min plus whole steps, "plus max". With the option
  // the issue's slider reported 3 on every path, as it did without it. Bug caught: the #938
  // return placed after the step_from_min branch of convertToValue() instead of before it (every
  // row reports 3).
  test(`#938 (jQuery ${jquery}): with step_from_min the issue's slider holds 3.3 on every path`, (t) => {
    const p = page(t, jquery);
    const config = Object.assign({ step_from_min: true }, SHAPE);
    const on = { input: '3.3', from: 3.3, from_percent: END };

    const built = p.build(Object.assign({ from: 3.3 }, config));
    assert.deepEqual(fromOf(last(built, 'onStart')), { from: 3.3, from_percent: END }, 'built on 3.3');

    const updated = p.build(config);
    updated.tick();
    updated.update({ from: 3.3 });
    assert.deepEqual(held(updated), on, 'update({from: 3.3})');
    updated.update({});
    updated.resize(450);
    assert.deepEqual(held(updated), on, 'after update({}) and a resize');

    const keys = p.build(Object.assign({ from: 2 }, config));
    keys.tick();
    keys.press(RIGHT);
    assert.equal(keys.value(), '3', 'the right arrow from 2');
    keys.press(RIGHT);
    assert.deepEqual(held(keys), on, 'the right arrow from 3');

    const clicked = p.build(config);
    clicked.tick();
    clicked.click(TRACK_END);
    assert.deepEqual(held(clicked), on, 'a click at the end of the track');

    const dragged = p.build(config);
    dragged.tick();
    dragged.drag(PAST_END);
    assert.deepEqual(held(dragged), on, 'a drag to the end of the track');
  });

  // Two sliders that hold max without step_from_min (the value at max's position, rounded to
  // the step's decimals, comes out as max itself; green before the fix) and lost it with the
  // option: 3.3 came back as 3.25,
  // the last whole step, and 28.5 as 27.5. Bug caught: the #938 return placed after the
  // step_from_min branch (the rows with the option report 3.25 and 27.5).
  for (const [config, percent, was] of [[{ min: 0, max: 3.3, step: 0.25 }, 99.99999999999999, 3.25], [{ min: 0, max: 28.5, step: 2.5 }, 100.00000000000001, 27.5]]) {
    test(`#938 (jQuery ${jquery}): ${JSON.stringify(config)} holds max with step_from_min as it does without it (it reported ${was})`, (t) => {
      const p = page(t, jquery);
      const max = config.max;
      const on = { input: String(max), from: max, from_percent: percent };

      for (const options of [config, Object.assign({ step_from_min: true }, config)]) {
        const label = options.step_from_min ? 'with step_from_min' : 'without step_from_min';
        const updated = p.build(options);
        updated.tick();
        updated.update({ from: max });
        assert.deepEqual(held(updated), on, `update({from: max}) ${label}`);
        updated.update({});
        assert.deepEqual(held(updated), on, `update({}) ${label}`);

        const clicked = p.build(options);
        clicked.tick();
        clicked.click(TRACK_END);
        assert.deepEqual(held(clicked), on, `a click at the end of the track ${label}`);
      }
    });
  }

  // ---- a handle on max that moved by itself -------------------------------------------------------

  // The 2.6.1 notes: on a slider whose negative min has more decimals than a fractional step, "a
  // handle on max" could still move without being touched. {min: -0.15, max: 4.15, step: 0.5}:
  // update({from: 4.15}) reported 4 and the next update({}) 3.9; a click at the end reported 4.1,
  // then 3.9. {min: -0.395, max: 32.905, step: 0.25}: 32.89, then 32.88; a click 32.9, then
  // 32.88. Now each holds max through update({}), a second update({}) and a resize. Bug caught:
  // the #938 return removed (the values above come back).
  for (const [config, percent] of [[{ min: -0.15, max: 4.15, step: 0.5 }, 99.99999999999999], [{ min: -0.395, max: 32.905, step: 0.25 }, 100.00000000000001]]) {
    test(`#938 (jQuery ${jquery}): ${JSON.stringify(config)} holds max through update({}), a second update({}) and a resize`, (t) => {
      const p = page(t, jquery);
      const max = config.max;
      const on = { input: String(max), from: max, from_percent: percent };

      const updated = p.build(config);
      updated.tick();
      updated.update({ from: max });
      assert.deepEqual(held(updated), on, 'update({from: max})');
      updated.update({});
      assert.deepEqual(held(updated), on, 'update({})');
      updated.update({});
      assert.deepEqual(held(updated), on, 'a second update({})');
      updated.resize(450);
      assert.deepEqual(held(updated), on, 'a resize');

      const clicked = p.build(config);
      clicked.tick();
      clicked.click(TRACK_END);
      assert.deepEqual(held(clicked), on, 'a click at the end of the track');
      clicked.update({});
      assert.deepEqual(held(clicked), on, 'the click, then update({})');
      clicked.update({});
      clicked.resize(450);
      assert.deepEqual(held(clicked), on, 'the click, then a second update({}) and a resize');
    });
  }

  // ---- a value range of a whole number of steps -------------------------------------------------

  // {min: -0.05, max: 1.65, step: 0.1} is 17 steps wide, and the 17th step position is max's own
  // position, 99.99999999999999 %. It reported 1.6, the value the 16th position reports, so max
  // was out of reach. Now the last position reports 1.65 and the one before it still reports 1.6:
  // a drag to the 16th position lands on 1.6, the right arrow from there on 1.65. Bugs caught: the
  // #938 return removed (the arrow, the click and the update report 1.6); or the return comparing
  // with a tolerance of a few percent (`percent > 90`): the drag to the 16th position reports
  // 1.65.
  test(`#938 (jQuery ${jquery}): {min: -0.05, max: 1.65, step: 0.1}: the last of 17 step positions reports 1.65, the one before it 1.6`, (t) => {
    const p = page(t, jquery);
    const config = { min: -0.05, max: 1.65, step: 0.1 };
    const on = { input: '1.65', from: 1.65, from_percent: 99.99999999999999 };

    const s = p.build(config);
    s.tick();
    s.drag(pixelOf(1600 / 17));
    assert.equal(s.value(), '1.6', 'a drag to the 16th position');
    s.press(RIGHT);
    assert.deepEqual(held(s), on, 'the right arrow from the 16th position');
    s.update({});
    s.resize(450);
    assert.deepEqual(held(s), on, 'after update({}) and a resize');

    const clicked = p.build(config);
    clicked.tick();
    clicked.click(TRACK_END);
    assert.deepEqual(held(clicked), on, 'a click at the end of the track');

    const updated = p.build(config);
    updated.tick();
    updated.update({ from: 1.65 });
    assert.deepEqual(held(updated), on, 'update({from: 1.65})');
  });

  // ---- unchanged: sliders whose max sits at exactly 100 % ----------------------------------------

  // Green before and after the fix. On all four the division is exact and max sits at 100 %;
  // the fourth is also a long scale, where the value below max is only 0.025 % away from it.
  // Max was always held on them, and the value below max keeps its own position and value. Bug caught: the #938 return
  // comparing with a tolerance instead of exactly: `percent > 90` reports 10.5 for 10 on the
  // first slider, and `Math.abs(percent - this.convertToPercent(this.options.max)) < 0.1` reports
  // 2000.5 for 2000 on the fourth.
  test(`#938 (jQuery ${jquery}): sliders with max at exactly 100 % hold it as before, and the value below max stays itself (unchanged)`, (t) => {
    const p = page(t, jquery);
    const rows = [
      [{ min: 0, max: 10.5, step: 1 }, 10, 95.23809523809524],
      [{ min: 0, max: 0.7, step: 0.2 }, 0.6, 85.71428571428572],
      [{ min: 0, max: 1.1, step: 0.5 }, 1, 90.9090909090909],
      [{ min: 0, max: 2000.5, step: 0.5 }, 2000, 99.9750062484379]
    ];
    for (const [config, below, belowPercent] of rows) {
      const label = JSON.stringify(config);
      const max = config.max;
      const on = { input: String(max), from: max, from_percent: 100 };

      const updated = p.build(config);
      updated.tick();
      updated.update({ from: max });
      assert.deepEqual(held(updated), on, `${label}: update({from: max})`);
      updated.update({});
      updated.resize(450);
      assert.deepEqual(held(updated), on, `${label}: after update({}) and a resize`);

      const clicked = p.build(config);
      clicked.tick();
      clicked.click(TRACK_END);
      assert.deepEqual(held(clicked), on, `${label}: a click at the end of the track`);

      const under = p.build(Object.assign({ from: below }, config));
      const value = { input: String(below), from: below, from_percent: belowPercent };
      assert.deepEqual(held(under), value, `${label}: built on ${below}`);
      under.tick();
      under.update({});
      under.resize(450);
      assert.deepEqual(held(under), value, `${label}: ${below} after update({}) and a resize`);
    }
  });

  // Where the last step position is the position of max, a hair off 100 %, on a slider that did
  // not report max there, that position now reports max: on {min: 0.2, max: 17.2, step: 1} both
  // are 99.99999999999999 %. 2.6.1 reported a stand-in value there, 17, so the track ended
  // 15, 16, 17 and grid_snap drew a label 17 next to 17.2 (19 labels). It now reports max: the
  // track ends 15, 16, 17.2 and the labels end 15, 16, 17.2 (18). A start value of 17 still
  // builds 17, at its own position. The second slider is the reference: its division is exact
  // (max at 100 %), and it has always ended 8, 9, 10.2 with 11 labels and no 10; its rows are
  // green before and after.
  // Bug caught: the #938 return in convertToValue() removed (the first slider ends 16, 17 again
  // and gets its 19th label back).
  test(`#938 (jQuery ${jquery}): on a whole number of steps the last step position reports max: {min: 0.2, max: 17.2, step: 1} ends 15, 16, 17.2, as {min: 0.2, max: 10.2, step: 1} always ended 8, 9, 10.2`, (t) => {
    const p = page(t, jquery);
    const rows = [
      {
        config: { min: 0.2, max: 17.2, step: 1 },
        start: 15,
        walk: [{ from: 16, from_percent: 92.94117647058823 }, { from: 17.2, from_percent: 99.99999999999999 }],
        under: { input: '17', from: 17, from_percent: 98.82352941176471 },
        labels: 18,
        end: ['15', '16', '17.2']
      },
      {
        config: { min: 0.2, max: 10.2, step: 1 },
        start: 8,
        walk: [{ from: 9, from_percent: 88 }, { from: 10.2, from_percent: 100 }],
        under: { input: '10', from: 10, from_percent: 98 },
        labels: 11,
        end: ['8', '9', '10.2']
      }
    ];
    for (const row of rows) {
      const label = JSON.stringify(row.config);
      const max = row.config.max;

      const walked = p.build(Object.assign({ from: row.start }, row.config));
      walked.tick();
      const walk = [];
      for (let i = 0; i < 2; i++) {
        walked.press(RIGHT);
        walk.push(fromOf(walked.slider.result));
      }
      assert.deepEqual(walk, row.walk, `${label}: the right arrow twice from ${row.start}`);

      const dragged = p.build(row.config);
      dragged.tick();
      dragged.drag(PAST_END);
      assert.deepEqual(held(dragged), { input: String(max), from: max, from_percent: row.walk[1].from_percent }, `${label}: a drag to the end`);

      const under = p.build(Object.assign({ from: row.under.from }, row.config));
      assert.deepEqual(held(under), row.under, `${label}: built on ${row.under.from}`);
      under.tick();
      under.update({});
      assert.deepEqual(held(under), row.under, `${label}: ${row.under.from} after update({})`);

      const grid = p.build(Object.assign({ grid: true, grid_snap: true }, row.config));
      const texts = Array.from(grid.slider.$cache.grid[0].querySelectorAll('.irs-grid-text'), (e) => e.textContent);
      assert.equal(texts.length, row.labels, `${label}: grid_snap labels`);
      assert.deepEqual(texts.slice(-3), row.end, `${label}: the last three grid_snap labels`);
    }
  });

  // A value 2.6.1 reported at the end of the track is a value it wrote into the input, so a
  // saved form holds it and it has to load as it did. On these two sliders max's position is a
  // step position a hair under 100 %, where 2.6.1 reported 8.5 and 8.1; as a start value or a
  // limit each converts to its own position, a little before max's, through fitStepValue().
  // Bug caught: fitStepValue() probing the step positions with the #938 return active
  // (`this.convertToValue(p, true)` without the third argument): the probe then answers max at
  // max's position, 8.5 matches no position any more, plain rounding gives 8.4 and the build's
  // next conversion 8.3 (8.1 ends on 8).
  test(`#938 (jQuery ${jquery}): a value 2.6.1 reported at the end of the track loads as before: 8.5 on {min: -0.05, max: 8.55, step: 0.2} and 8.1 on {min: -0.05, max: 8.15, step: 0.1}, and the right arrow from it gives max`, (t) => {
    const p = page(t, jquery);
    const rows = [
      [{ min: -0.05, max: 8.55, step: 0.2 }, 8.5, 99.41860465116278],
      [{ min: -0.05, max: 8.15, step: 0.1 }, 8.1, 99.39024390243901]
    ];
    for (const [config, value, percent] of rows) {
      const label = JSON.stringify(config);
      const max = config.max;
      const on = { input: String(value), from: value, from_percent: percent };

      const s = p.build(Object.assign({ from: value }, config));
      assert.deepEqual(held(s), on, `${label}: built on ${value}`);
      s.tick();
      s.update({});
      s.resize(450);
      assert.deepEqual(held(s), on, `${label}: ${value} after update({}) and a resize`);
      s.press(RIGHT);
      assert.deepEqual(held(s), { input: String(max), from: max, from_percent: 99.99999999999999 }, `${label}: the right arrow from ${value}`);

      const limited = p.build(Object.assign({ from: max, from_max: value }, config));
      assert.deepEqual(held(limited), on, `${label}: from_max ${value}, built on max`);
      limited.tick();
      limited.drag(PAST_END);
      assert.deepEqual(held(limited), on, `${label}: from_max ${value}, a drag to the end`);
    }
  });

  // The left arrow from max is not this fix's business (#936 may change where it goes), but the
  // fix must not move it: built on 3.3, the first press lands where a press from that same
  // position lands with the 2.6.1 functions (BEFORE_938, below). 2.6.1 put a handle on that
  // position by a drag to the end, a click at the end of the track or the right arrow from 3,
  // and reported 3 there. Both pages share the key path itself, so the row says nothing about
  // a change to moveByKey() or gridPercentOf().
  // Bug caught: the #938 return answering max for a position that is not max's and that a press
  // lands on (a tolerance as wide as `percent > 50`): the press from 3.3 then reports 3.3 again.
  test(`#938 (jQuery ${jquery}): built on 3.3, the first left arrow press lands where the 2.6.1 functions land from the same position`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_938); });

    const s = now.build(Object.assign({ from: 3.3 }, SHAPE));
    s.tick();
    assert.deepEqual(fromOf(s.slider.result), { from: 3.3, from_percent: END });

    const old = before.build(SHAPE);
    old.tick();
    old.drag(PAST_END);
    assert.deepEqual(fromOf(old.slider.result), { from: 3, from_percent: END }, 'the 2.6.1 functions: a drag to the end stands on the same position');

    s.press(LEFT);
    old.press(LEFT);
    assert.deepEqual(held(s), held(old));
  });

  // Bug caught by the three rows below: the #938 return in convertToValue() removed (each reads
  // 3 where it expects 3.3).
  test(`#938 (jQuery ${jquery}): double type with to_max 3.3 holds to on 3.3, built and dragged back to the end`, (t) => {
    const p = page(t, jquery);
    const on = { from: 0, to: 3.3, from_percent: 0, to_percent: END };
    const s = p.build(Object.assign({ type: 'double', from: 0, to: 3.3, to_max: 3.3 }, SHAPE));
    assert.equal(s.value(), '0;3.3');
    assert.deepEqual(pairOf(last(s, 'onStart')), on);
    s.tick();
    s.drag(pixelOf(50), 's_to');
    assert.equal(s.value(), '0;2');
    s.drag(PAST_END, 's_to');
    assert.equal(s.value(), '0;3.3');
    assert.deepEqual(pairOf(last(s, 'onFinish')), on);
    s.update({});
    assert.equal(s.value(), '0;3.3');
  });

  test(`#938 (jQuery ${jquery}): with drag_interval the pair 1;2 dragged to the end stands on 2;3.3, and a pair built on 2;3.3 holds it`, (t) => {
    const p = page(t, jquery);
    const on = { from: 2, to: 3.3, from_percent: 60.6060606060606, to_percent: END };
    const s = p.build(Object.assign({ type: 'double', from: 1, to: 2, drag_interval: true }, SHAPE));
    s.tick();
    s.dragBar(PAST_END);
    assert.equal(s.value(), '2;3.3');
    assert.deepEqual(pairOf(last(s, 'onFinish')), on);
    s.update({});
    s.resize(450);
    assert.equal(s.value(), '2;3.3');

    const built = p.build(Object.assign({ type: 'double', from: 2, to: 3.3, drag_interval: true }, SHAPE));
    assert.equal(built.value(), '2;3.3');
    assert.deepEqual(pairOf(last(built, 'onStart')), on);
  });

  test(`#938 (jQuery ${jquery}): with min_interval 1 the to handle holds 3.3, built and dragged to the end`, (t) => {
    const p = page(t, jquery);
    const built = p.build(Object.assign({ type: 'double', from: 0, to: 3.3, min_interval: 1 }, SHAPE));
    assert.equal(built.value(), '0;3.3');
    assert.deepEqual(pairOf(last(built, 'onStart')), { from: 0, to: 3.3, from_percent: 0, to_percent: END });

    const s = p.build(Object.assign({ type: 'double', from: 1, to: 2, min_interval: 1 }, SHAPE));
    s.tick();
    s.drag(PAST_END, 's_to');
    assert.equal(s.value(), '1;3.3');
    assert.deepEqual(pairOf(last(s, 'onFinish')), { from: 1, to: 3.3, from_percent: 30.3030303030303, to_percent: END });
    s.update({});
    assert.equal(s.value(), '1;3.3');
  });

  // 4.1 is the value 2.6.1 reported at the end of this track: the value range is 43 steps, and
  // the last step point is max's own position, 99.99999999999999 %. gridPercentOf() starts a
  // press from the step point that reports the handle's value, and for 4.1 that point is max's
  // position, so the left arrow goes one step down from there, to 4.
  // Bug caught: gridPercentOf() asking the step points with the #938 return active
  // (`this.convertToValue(p)` without `no_max`): the last point answers 4.15, no point reports
  // 4.1, the press starts from 4.1's own position half a step lower and lands on 3.9, then 3.8.
  test(`#938 (jQuery ${jquery}): {min: -0.15, max: 4.15, step: 0.1}: from 4.1 the left arrow gives 4, then 3.9, as in 2.6.1`, (t) => {
    const p = page(t, jquery);
    const s = p.build({ min: -0.15, max: 4.15, step: 0.1, from: 4.1 });
    s.tick();
    assert.deepEqual(held(s), { input: '4.1', from: 4.1, from_percent: 98.83720930232556 });
    s.press(LEFT);
    assert.deepEqual(held(s), { input: '4', from: 4, from_percent: 96.51162790697673 });
    s.press(LEFT);
    assert.deepEqual(held(s), { input: '3.9', from: 3.9, from_percent: 94.18604651162788 });
  });

  // With min_interval the partner of a handle on max is held at the interval from max itself:
  // to on 3.3, from dragged to the end stops at the position of 2.3 (max less the interval),
  // which reports 2, and the pair reads 2;3.3 (2.6.1 held from under the stand-in value: 2;3).
  // The pair still reads 2;3.3 after update({}) and a resize. That is what a slider that
  // always held an off-scale max does, on the 2.6.1 functions as well:
  // {min: 0, max: 10.2, step: 1} gives 9;10.2 with from at the position of 9.2.
  // Bugs caught: the #938 return in convertToValue() removed (the first pair reads 2;3), and
  // checkMinInterval() reading the partner as 2.6.1 did, with
  // `this.convertToValue(p_next, false, true)`: the pair still reads 2;3.3, but from stops at
  // 60.6060606060606 %, not at the position of 2.3.
  test(`#938 (jQuery ${jquery}): with min_interval 1 and to on max, from dragged to the end gives 2;3.3 and keeps it, as 9;10.2 on {min: 0, max: 10.2, step: 1}`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_938); });

    const s = now.build(Object.assign({ type: 'double', from: 0, to: 3.3, min_interval: 1 }, SHAPE));
    s.tick();
    s.drag(PAST_END, 's_from');
    assert.equal(s.value(), '2;3.3');
    assert.equal(s.slider.result.from_percent, s.slider.convertToPercent(2.3), 'from stops at the position of 2.3');
    assert.equal(s.slider.result.from_percent, 69.69696969696969);
    s.update({});
    assert.equal(s.value(), '2;3.3', 'after update({})');
    s.resize(450);
    assert.equal(s.value(), '2;3.3', 'after a resize');

    for (const [name, p] of [['the 2.6.1 functions', before], ['the plugin', now]]) {
      const r = p.build({ type: 'double', min: 0, max: 10.2, step: 1, from: 0, to: 10.2, min_interval: 1 });
      r.tick();
      r.drag(PAST_END, 's_from');
      assert.equal(r.value(), '9;10.2', `the reference on ${name}`);
      assert.equal(r.slider.result.from_percent, r.slider.convertToPercent(9.2), `the reference on ${name}: from stops at the position of 9.2`);
      assert.equal(r.slider.result.from_percent, 90.19607843137254, `the reference on ${name}`);
      r.update({});
      r.resize(450);
      assert.equal(r.value(), '9;10.2', `the reference on ${name}, after update({}) and a resize`);
    }
  });
}

// ---- a sweep: max is held on every slider, through both callers ----------------------------------

const MINS = [0, 1, 0.5, 0.05, 10, -1, -0.5, -0.05, -10, -2.5];
const WIDTHS = [3.3, 3.4, 3.25, 4.3, 10.5, 0.7, 1.1, 28.5, 2.8, 7.7, 1.7, 201];
const STEPS = [1, 0.5, 0.1, 0.2, 2.5];

/** min, max and step for every min, width and step above (a step wider than the range is left out). */
function sweep() {
  const list = [];
  for (const min of MINS) {
    for (const width of WIDTHS) {
      for (const step of STEPS) {
        if (step > width) continue;
        list.push({ min, max: +(min + width).toFixed(3), step });
      }
    }
  }
  return list;
}

// Every slider of the sweep, with step_from_min off and on: update({from: max}) reports max
// (calcBaseReal()'s position of max) and keeps it through update({}) and a resize, and so does a
// click at the end of the track (checkDiapason()'s position of max). The expected value is the
// slider's own max setting. If the two callers ever disagreed on the float for max's position on
// one of these sliders, the return would know only one of them and that slider would fail here.
// The guard counts the sliders whose max does not sit at exactly 100 %, the only ones the fix
// can matter for, so the sweep cannot quietly lose them. Bug caught: the #938 return removed (in
// 2.6.1 this fails on 102 of the 1,120 settings: 26 without step_from_min, e.g. {min: 0, max: 3.4,
// step: 1} reports 3, and 76 with it, e.g. {min: 0, max: 1.7, step: 0.5} reports 1.5).
test('#938: every slider of a sweep holds max after update({from: max}) and after a click at the end, with step_from_min off and on', (t) => {
  const p = page(t, '3.7.1');
  const failures = [];
  const failed = new Set();
  let failedWithOption = 0;
  let sliders = 0;
  let offHundred = 0;
  for (const base of sweep()) {
    for (const config of [base, Object.assign({ step_from_min: true }, base)]) {
      const label = JSON.stringify(config);
      const max = base.max;
      sliders++;
      /** Records a slider that does not hold max at this point. */
      const expectMax = (s, what) => {
        if (s.slider.result.from === max && s.value() === String(max)) return;
        failures.push(`${label}: ${what} reports ${s.value()}`);
        if (!failed.has(label) && config.step_from_min) failedWithOption++;
        failed.add(label);
      };

      const updated = p.build(config);
      updated.tick();
      if (updated.slider.convertToPercent(max) !== 100) offHundred++;
      updated.update({ from: max });
      expectMax(updated, 'update({from: max})');
      updated.update({});
      updated.resize(450);
      expectMax(updated, 'update({from: max}), then update({}) and a resize');

      const clicked = p.build(config);
      clicked.tick();
      clicked.click(TRACK_END);
      expectMax(clicked, 'a click at the end');
      clicked.update({});
      expectMax(clicked, 'a click at the end, then update({})');
    }
  }
  t.diagnostic(`sweep: ${sliders} settings, ${offHundred} with max off 100 %, ${failed.size} do not hold max (${failed.size - failedWithOption} without step_from_min, ${failedWithOption} with it)`);
  // Actual counts when written: 1,120 settings (560 sliders, each with step_from_min off and
  // on), 444 of them with max off 100 %.
  assert.equal(sliders, 1120, 'settings in the sweep');
  assert.ok(offHundred >= 440, `only ${offHundred} settings with max off 100 %`);
  assert.deepEqual(failures.slice(0, 8), [], `${failed.size} settings do not hold max (${failures.length} checks)`);
});

// ---- nothing else moves ---------------------------------------------------------------------------

// The three functions that turn a value into a position and back, as they were in 2.6.1 (without
// comments). The tests below install them on a second page, so that page behaves as 2.6.1 did
// whatever these three functions become; every other function comes from the source on both
// pages (the 2.6.1 convertToValue() takes two arguments and ignores the third the source's
// probes pass). This copy is the 2.6.1 reference and must never be edited to follow the source:
// when a later change is meant to move a value these tests compare, the test's expectation
// says so, and the copy stays as it is.
const BEFORE_938 = {
  convertToPercent: function (value, no_min) {
    var diapason = this.options.max - this.options.min,
      one_percent = diapason / 100,
      val, percent;

    if (!diapason) {
      this.no_diapason = true;
      return 0;
    }

    if (no_min) {
      val = value;
    } else {
      val = value - this.options.min;
    }

    percent = val / one_percent;

    return this.toFixed(percent);
  },

  calcBaseReal: function () {
    var w = (this.options.max - this.options.min) / 100,
      f = 0,
      t = 0;

    if (this.options.min !== this.options.max) {
      f = (this.result.from - this.options.min) / w;
      t = (this.result.to - this.options.min) / w;
    }

    this.coords.p_single_real = this.toFixed(f);
    this.coords.p_from_real = this.toFixed(f);
    this.coords.p_to_real = this.toFixed(t);

    this.coords.p_single_real = this.checkDiapason(this.coords.p_single_real, this.options.from_min, this.options.from_max);
    this.coords.p_from_real = this.checkDiapason(this.coords.p_from_real, this.options.from_min, this.options.from_max);
    this.coords.p_to_real = this.checkDiapason(this.coords.p_to_real, this.options.to_min, this.options.to_max);
  },

  convertToValue: function (percent, no_fit) {
    var min = this.options.min,
      max = this.options.max,
      min_decimals = this.getDecimalPlaces(min),
      max_decimals = this.getDecimalPlaces(max),
      min_length, max_length,
      avg_decimals = 0,
      abs = 0;

    if (percent === 0) {
      return this.options.min;
    }
    if (percent === 100) {
      return this.options.max;
    }

    if (this.options.step_from_min) {
      var step_offset = (this.options.max - this.options.min) / 100 * percent,
        step_count = Math.round(step_offset / this.options.step),
        step_value = this.options.min + (step_count * this.options.step),
        step_precision = Math.max(this.getDecimalPlaces(this.options.step), min_decimals, max_decimals);

      if (step_precision) {
        step_value = +step_value.toFixed(step_precision);
      } else {
        step_value = this.toFixed(step_value);
      }

      if (step_value < this.options.min) {
        step_value = this.options.min;
      } else if (step_value > this.options.max) {
        step_value = this.options.max;
      }

      return step_value;
    }

    if (min_decimals) {
      min_length = min_decimals;
      avg_decimals = min_length;
    }
    if (max_decimals) {
      max_length = max_decimals;
      avg_decimals = max_length;
    }
    if (min_length && max_length) {
      avg_decimals = (min_length >= max_length) ? min_length : max_length;
    }

    if (min < 0) {
      abs = Math.abs(min);
      min = +(min + abs).toFixed(avg_decimals);
      max = +(max + abs).toFixed(avg_decimals);
    }

    var number = ((max - min) / 100 * percent) + min,
      string = this.getDecimalPlaces(this.options.step),
      precision,
      result;

    if (string) {
      number = +number.toFixed(string);
    } else {
      number = number / this.options.step;
      number = number * this.options.step;

      number = +number.toFixed(0);
    }

    if (abs) {
      number -= abs;
    }

    precision = string ? string : Math.max(min_decimals, max_decimals);

    if (precision) {
      result = +number.toFixed(precision);
    } else {
      result = this.toFixed(number);
    }

    if (result < this.options.min) {
      result = this.options.min;
    } else if (result > this.options.max) {
      result = this.options.max;
    }

    if (abs && string && min_decimals > string && !no_fit) {
      result = this.fitStepValue(percent, result);
    }

    return result;
  }
};

// #937 deliberately changes what rounded grid points report, including the
// steps reached by the arrows. Give the two #938 comparisons the documented
// values at these positions using the browser suite's independent scale oracle.
// Keep the frozen 2.6.1 functions above and all off-grid positions unchanged.
function beforeWithRoundedSteps(proto) {
  Object.assign(proto, BEFORE_938);
  proto.convertToValue = function (percent) {
    const { min, max, step, step_from_min } = this.options;
    const rounded = min > 0 && !step_from_min && min !== +min.toFixed(scaleDecimals(this.options));
    if (rounded && percent > 0 && percent < 100 && this.calcWithStep(percent) === percent) {
      const k = Math.round((max - min) * percent / 100 / step);
      return Math.min(max, scalePoint(k, this.options));
    }
    return BEFORE_938.convertToValue.apply(this, arguments);
  };
}

/** Everything a slider reports along the paths below, as text, for a comparison of two pages. */
function journey(p, config, starts) {
  const { min, max } = config;
  const log = [];
  const note = (what, s) => {
    const r = s.slider.result;
    log.push(`${what}: ${s.value()} | ${r.from} at ${r.from_percent} | ${r.to} at ${r.to_percent}`);
  };
  const heard = (s) => s.events.map((e) => `${e.type} ${e.from};${e.to} at ${e.from_percent};${e.to_percent}`).join(', ');

  // Built on max: the left arrow three times (the first press is the one from max), back with
  // the right arrow, then reset().
  let s = p.build(Object.assign({ from: max }, config));
  log.push(`built on max: ${heard(s)}`);
  s.tick();
  for (let i = 1; i <= 3; i++) { s.press(LEFT); note(`left ${i} from max`, s); }
  for (let i = 1; i <= 4; i++) { s.press(RIGHT); note(`right ${i}`, s); }
  s.slider.reset();
  s.tick();
  note('reset()', s);

  // Start values across the range, each through a resize and update().
  for (const value of starts) {
    s = p.build(Object.assign({ from: value }, config));
    log.push(`built on ${value}: ${heard(s)}`);
    s.tick();
    s.resize(470);
    s.update({});
    note(`${value} after a resize and update()`, s);
  }

  // A click at the end, a drag to the middle and back to the end, then the left arrow.
  s = p.build(config);
  s.tick();
  s.click(TRACK_END);
  note('a click at the end', s);
  s.drag(pixelOf(50));
  note('a drag to the middle', s);
  s.drag(PAST_END);
  note('a drag to the end', s);
  s.press(LEFT);
  note('the left arrow after the drag', s);
  log.push(`heard: ${heard(s)}`);

  // What the last three step positions report, read straight from convertToValue(), and a drag
  // to 98 % of the track, which lands on the last of them.
  s = p.build(config);
  s.tick();
  const pStep = s.slider.coords.p_step;
  const count = Math.floor(100 / pStep);
  for (let k = Math.max(1, count - 2); k <= count; k++) {
    const percent = s.slider.calcWithStep(k * pStep);
    log.push(`step position ${k}: ${s.slider.convertToValue(percent)} at ${percent}`);
  }
  s.drag(pixelOf(98));
  note('a drag to 98 %', s);

  // Limits equal to max, and a double pair: from walked up, to dragged down and back.
  s = p.build(Object.assign({ from_max: max, from: max }, config));
  note('from_max = max, built on max', s);
  s = p.build(Object.assign({ type: 'double', from: min, to: max, to_max: max }, config));
  note('double with to_max = max', s);
  s.tick();
  s.press(RIGHT);
  note('double: the right arrow on from', s);
  s.drag(pixelOf(50), 's_to');
  note('double: to dragged to the middle', s);
  s.drag(PAST_END, 's_to');
  note('double: to dragged to the end', s);
  s.update({ from: max, to: max });
  note('double: both handles on max', s);
  return log;
}

// Nothing moves on a slider that holds max today. Two pages run the same journeys (above): one
// with the plugin as it is, one with the 2.6.1 functions plus the #937 grid values. On every
// setting (a slider, with step_from_min off or on) where the 2.6.1 page holds max, the two must
// report the same values, percents and callback data at every point of the journey, the left
// arrow from max included (wherever it goes: see #936). The start values are four step
// positions as 2.6.1 places them: the first, the middle one and the last two. The pool: seven
// named sliders, every third slider of the sweep, and the sliders of family() (a negative min
// with more decimals than the step, the kind the other comparison is about) whose max is off
// 100 %; no slider twice.
// Bug caught: the fix made by moving max's position to exactly 100 % instead (convertToPercent()
// answering 100 for a value equal to max, and calcBaseReal() taking its positions from it): on
// {min: 0, max: 28.5, step: 1} max then stands at 100 %, not 100.00000000000001 %, and the left
// arrow from it lands on 27, not 28; all 445 of the 677 settings whose max is off 100 %
// differ. Also caught: the #938 return comparing with a tolerance (`percent > 90`, or within
// 0.1 % of max's position), which reports max for the step position before it. However small
// the tolerance, it is wrong:
// {min: 0.25, max: 13.25, step: 1} is in the named sliders for that. Its max stands at exactly
// 100 %, and its 13th step position at 99.99999999999999 % reports 13; with
// `Math.abs(percent - this.convertToPercent(this.options.max)) < 1e-9` that position, and a drag
// to 98 % of the track, report 13.25.
test('#938: on sliders that hold max in 2.6.1 every value, percent and callback is the same with the fix (a sweep, against the 2.6.1 functions)', (t) => {
  const now = page(t, '3.7.1');
  const before = page(t, '3.7.1', beforeWithRoundedSteps);
  const differences = [];
  let compared = 0;
  let namedCompared = 0;
  let notHeld = 0;
  let offHundred = 0;
  // Compared first, by name: the two sliders whose left arrow from max is pinned in
  // key-step-rounded-scale.test.mjs (28 from 28.5; 2 from 3.5), the four with max at exactly
  // 100 %, and the one with a step position a hair under such a max. Then every third slider of
  // the sweep, then the family.
  const named = [
    { min: 0, max: 28.5, step: 1 },
    { min: 0, max: 3.5, step: 1 },
    { min: 0, max: 10.5, step: 1 },
    { min: 0, max: 0.7, step: 0.2 },
    { min: 0, max: 1.1, step: 0.5 },
    { min: 0.5, max: 13.5, step: 1 },
    { min: 0.25, max: 13.25, step: 1 }
  ];
  // Max off 100 %: the same division the plugin does.
  const offHundredOf = (c) => (c.max - c.min) / ((c.max - c.min) / 100) !== 100;
  const ofFamily = family().filter(offHundredOf);
  const sliders = unique(named.concat(sweep().filter((config, i) => i % 3 === 0), ofFamily));
  let familyCompared = 0;
  let threeDecimals = 0;
  for (const base of sliders) {
    for (const config of [base, Object.assign({ step_from_min: true }, base)]) {
      const max = base.max;
      const probe = before.build(config);
      probe.tick();
      const step = probe.slider.coords.p_step;
      const count = Math.floor(100 / step);
      const starts = [];
      for (const k of [1, Math.floor(count / 2), count - 1, count]) {
        const value = probe.slider.convertToValue(probe.slider.calcWithStep(k * step));
        if (starts.indexOf(value) === -1 && value !== max) starts.push(value);
      }
      const off = probe.slider.convertToPercent(max) !== 100;
      probe.update({ from: max });
      if (probe.slider.result.from !== max) { notHeld++; continue; }
      compared++;
      if (off) offHundred++;
      if (ofFamily.indexOf(base) !== -1) {
        familyCompared++;
        if (base.min === -0.395) threeDecimals++;
      }
      if (named.indexOf(base) !== -1 && !config.step_from_min) namedCompared++;

      const was = journey(before, config, starts);
      const is = journey(now, config, starts);
      // The first three points of the journey that differ, per slider.
      const points = [];
      for (let i = 0; i < Math.max(was.length, is.length) && points.length < 3; i++) {
        if (was[i] !== is[i]) points.push(`  2.6.1: ${was[i]}\n  now:   ${is[i]}`);
      }
      if (points.length) differences.push(`${JSON.stringify(config)}\n${points.join('\n')}`);
    }
  }
  t.diagnostic(`held: ${sliders.length} sliders, ${compared} settings compared, ${offHundred} off 100 %, ${familyCompared} of the family, ${threeDecimals} of those with min -0.395, ${notHeld} not held, ${differences.length} differ`);
  // Actual counts when written: 419 sliders, so 838 settings: 677 compared (445 of them with max
  // off 100 %; 329 of the family, 58 of those with min -0.395) and 161 that 2.6.1 does not hold
  // max on.
  // The floors keep the comparison from going empty.
  assert.ok(compared >= 660, `only ${compared} settings compared`);
  assert.ok(offHundred >= 435, `only ${offHundred} compared settings with max off 100 %`);
  assert.ok(familyCompared >= 320, `only ${familyCompared} compared settings of the family`);
  assert.ok(threeDecimals >= 50, `only ${threeDecimals} compared settings of the family with min -0.395`);
  assert.ok(notHeld >= 150, `only ${notHeld} settings left out because 2.6.1 does not hold max on them`);
  assert.equal(namedCompared, named.length, 'the seven named sliders must hold max in 2.6.1 and be compared');
  assert.deepEqual(differences.slice(0, 3), [], `${differences.length} settings differ`);
});

// ---- sliders that did not hold max: only the position of max changes --------------------------

/** The 2.6.1 release notes' kind of slider: a negative min with more decimals than a fractional step, 3 to 90 steps wide. */
function family() {
  const decimals = (x) => (String(x).split('.')[1] || '').length;
  const list = [];
  for (const min of [-0.05, -0.15, -0.45, -1.45, -0.395]) {
    for (const step of [0.1, 0.2, 0.5, 0.25]) {
      if (decimals(min) <= decimals(step)) continue;
      for (let n = 3; n <= 90; n++) list.push({ min, max: +(min + n * step).toFixed(3), step });
    }
  }
  return list;
}

/**
 * Sliders 2.6.1 does not hold max on, compared first and by name. On the first four the value
 * 2.6.1 reported at the end of the track (8.5, 8.1, 1.9, 4.1) is a value a saved form can hold.
 */
const NAMED_LOST = [
  { min: -0.05, max: 8.55, step: 0.2 },
  { min: -0.05, max: 8.15, step: 0.1 },
  { min: -1.45, max: 1.95, step: 0.2 },
  { min: -0.15, max: 4.15, step: 0.1 },
  { min: 0.2, max: 17.2, step: 1 },
  { min: 0, max: 3.3, step: 1 },
  { min: -0.05, max: 200.95, step: 0.5 },
  { min: -0.15, max: 7.65, step: 0.1 },
  { min: -3.45, max: 0.65, step: 0.1 }
];

/** A list of sliders without repeats (the pools below overlap: a named slider can be in the family too). */
function unique(list) {
  const seen = new Set();
  return list.filter((c) => {
    const key = `${c.min}|${c.max}|${c.step}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * What a slider reports around the end of the track, as {what, value, percent}: the last five
 * step positions and the end; start values just under max, each again after update({}) and a
 * resize, and each as from_max under a handle built on max; a limit on `standIn`, the value
 * 2.6.1 reported at the end of the track, with the handle dragged to the end (from_max in single
 * type, to_max in double type); and the key legs and the press without a move at the end of the
 * function. `below` is the last value a step position reports under `standIn` (null when there
 * is none).
 */
function nearMax(p, config, standIn, below) {
  const { min, max, step } = config;
  const out = [];
  const from = (what, s, onto, leftFrom) => out.push({ what, value: s.slider.result.from, percent: s.slider.result.from_percent, onto: !!onto, leftFrom });
  // The left arrow twice, each press recorded with the value it started from.
  const leftTwice = (what, s) => {
    for (let i = 1; i <= 2; i++) {
      const before = s.slider.result.from;
      s.press(LEFT);
      from(`${what}, left arrow ${i}`, s, false, before);
    }
  };
  // Runs a move and tells whether it took the handle to max's own position: whether
  // checkDiapason(), which every move goes through, was handed that position.
  const onto = (s, move) => {
    const position = s.slider.convertToPercent(max);
    const original = s.slider.checkDiapason;
    let there = false;
    s.slider.checkDiapason = function (percent) {
      if (percent === position) there = true;
      return original.apply(this, arguments);
    };
    move();
    delete s.slider.checkDiapason;
    return there;
  };
  const to = (what, s) => out.push({ what, value: s.slider.result.to, percent: s.slider.result.to_percent });

  let s = p.build(config);
  const pStep = s.slider.coords.p_step;
  const n = Math.floor(100 / pStep);
  for (let k = Math.max(1, n - 4); k <= n + 1; k++) {
    const percent = s.slider.calcWithStep(Math.min(100, k * pStep));
    out.push({ what: `step position ${k}`, value: s.slider.convertToValue(percent), percent });
  }

  for (const value of [max - step / 2, max - step / 3, max - step / 4, max - 0.001, max - 0.01, standIn]) {
    s = p.build(Object.assign({ from: value }, config));
    from(`from ${value}`, s);
    s.tick();
    s.update({});
    s.resize(450);
    from(`from ${value}, then update({}) and a resize`, s);
    s = p.build(Object.assign({ from: max, from_max: value }, config));
    from(`from_max ${value}, built on max`, s);
  }

  s = p.build(Object.assign({ from: max, from_max: standIn }, config));
  s.tick();
  s.drag(PAST_END);
  from(`from_max ${standIn}, a drag to the end`, s);

  s = p.build(Object.assign({ type: 'double', from: min, to: max, to_max: standIn }, config));
  to(`to_max ${standIn}, built on max`, s);
  s.tick();
  s.drag(PAST_END, 's_to');
  to(`to_max ${standIn}, a drag to the end`, s);

  // Keys. The left arrow twice: from the start value `standIn`, from a handle held on it by
  // from_max, and after a drag to the end.
  s = p.build(Object.assign({ from: standIn }, config));
  s.tick();
  leftTwice(`from ${standIn}`, s);
  s = p.build(Object.assign({ from: max, from_max: standIn }, config));
  s.tick();
  leftTwice(`from_max ${standIn}, built on max`, s);
  s = p.build(config);
  s.tick();
  s.drag(PAST_END);
  from('a drag to the end', s);
  leftTwice('a drag to the end', s);
  // The right arrow twice from `below`, the last value under `standIn`.
  if (below !== null) {
    s = p.build(Object.assign({ from: below }, config));
    s.tick();
    for (let i = 1; i <= 2; i++) {
      const there = onto(s, () => s.press(RIGHT));
      from(`from ${below}, right arrow ${i}`, s, there);
    }
  }
  // The mouse pressed on the handle and released without a move, from the start value `standIn`.
  // A press that does not move the pointer changes no value (#935, fixed): the leg ends where
  // the handle stood (the stand-in or, where a build settles it, the value the build gave), and
  // the loop below fails if a press in place moves the handle again, to the nearest step position
  // or to max's.
  s = p.build(Object.assign({ from: standIn }, config));
  s.tick();
  const stood = fromOf(s.slider.result);
  const there = onto(s, () => s.drag(pixelOf(s.slider.result.from_percent)));
  from(`from ${standIn}, a press on the handle without a move`, s, there);
  out[out.length - 1].stood = stood;
  return out;
}

// The sliders the comparison above leaves out: those 2.6.1 does not hold max on. There the fix
// must change one thing only, what the position of max reports. Two pages again, the plugin as
// it is and the 2.6.1 functions plus the #937 grid values, and the points of nearMax() on each: wherever
// 2.6.1 has the handle away from the position of max, the value and the percent are 2.6.1's;
// wherever 2.6.1 has it at the position of max, the percent is the same and the value is max.
// One more case, in the legs without a limit: a move that took the handle to the position of
// max and that 2.6.1 undid. A right arrow press from the value below the stand-in does it:
// 2.6.1 read the stand-in value there and moved the handle back to that value's own position;
// the handle now stays on max's position and reports max. Every other key leg (the left arrow
// from the stand-in value, from under a limit on it, after a drag to the end) is 2.6.1's, and
// no left arrow press may raise the value.
// The last leg is the #935 press: the mouse pressed and released on a handle built on the
// stand-in value, without a move. Such a press changes nothing (before the #935 fix it took the
// handle to the nearest step position, and where that was max's position it ended on max where
// 2.6.1 ended on the stand-in). Both pages keep the handle where the build put it, so the
// comparison finds no difference there, and the loop below requires it of the plugin on its own:
// a press in place that moves the handle again fails this test whatever BEFORE_938 does.
// A handle sent to max itself (built on max, dragged to the end) is checked on the plugin alone:
// max, at max's position, and so is what that position reports without the fit. The pool: the
// named sliders, family() and sweep(), no slider twice, each with step_from_min off and on,
// kept when 2.6.1 reports something else than max at max's position.
//
// Why it matters: the value 2.6.1 reported at the end of the track (8.5 on {min: -0.05,
// max: 8.55, step: 0.2}) is what it wrote into the input when a user dragged there, so a saved
// form holds it, and it must load as it did: `from: 8.5` builds 8.5 at 99.41860465116278 %.
// Bug caught: fitStepValue() probing the step positions with the #938 return active
// (`this.convertToValue(p, true)` again, without the third argument): where max's position is
// itself a step position the probe answers max, the value 2.6.1 reported there no longer fits,
// and `from: 8.5` drops to 8.3 at 97.09302325581395 %. Also caught: the return switched off by
// the second argument instead of a third (`!no_fit && percent === ...`), so that
// convertToValue(p, true) stops reporting max at max's position; value-round-trip.test.mjs
// compares the two forms at the step positions on the understanding that they differ by the
// fit alone. Also caught: gridPercentOf() asking the step points with the #938 return active
// (`this.convertToValue(p)` without `no_max`): on {min: -0.15, max: 4.15, step: 0.1} the left
// arrow from 4.1 then skips 4 and gives 3.9 (the key legs of three named sliders differ).
test('#938: on sliders that do not hold max in 2.6.1 only the position of max reports another value (named sliders, a family and the sweep, against the 2.6.1 functions)', (t) => {
  const now = page(t, '3.7.1');
  const before = page(t, '3.7.1', beforeWithRoundedSteps);
  const differences = [];
  let compared = 0;
  let namedCompared = 0;
  let points = 0;
  let onMax = 0;
  let keyedBack = 0;
  let pressedToMax = 0;
  let leftPresses = 0;
  for (const base of unique(NAMED_LOST.concat(family(), sweep()))) {
    // A max at exactly 100 % is always held: the same division the plugin does, to save a build.
    if ((base.max - base.min) / ((base.max - base.min) / 100) === 100) continue;
    for (const config of [base, Object.assign({ step_from_min: true }, base)]) {
      const max = base.max;
      const probe = before.build(config).slider;
      const position = probe.convertToPercent(max);
      const standIn = probe.convertToValue(position);
      if (standIn === max) continue;
      compared++;
      if (NAMED_LOST.indexOf(base) !== -1 && !config.step_from_min) namedCompared++;
      // The stand-in's own position, and the last value a step position reports under the
      // stand-in.
      const standInAt = probe.convertToPercent(standIn);
      let below = null;
      for (let k = Math.floor(100 / probe.coords.p_step); k >= 1 && below === null; k--) {
        const value = probe.convertToValue(probe.calcWithStep(k * probe.coords.p_step));
        if (value < standIn) below = value;
      }

      const was = nearMax(before, config, standIn, below);
      const is = nearMax(now, config, standIn, below);
      const wrong = [];
      for (let i = 0; i < was.length; i++) {
        points++;
        // 2.6.1 has the handle on max's position. Or a move took it there (a right arrow
        // press, no limit in the way; the #935 press did before its fix) and 2.6.1, reading
        // the stand-in there, moved it back to the stand-in's own position.
        const atMax = was[i].percent === position;
        const through = was[i].onto && !atMax;
        const press935 = /without a move/.test(was[i].what);
        if (through && (was[i].value !== standIn || was[i].percent !== standInAt)) {
          wrong.push(`  ${was[i].what}: 2.6.1 went through max's position and came out as ${was[i].value} at ${was[i].percent}, not the stand-in ${standIn} at ${standInAt}`);
        }
        // The #935 press is counted apart, so no floor depends on it.
        if ((atMax || through) && !press935) onMax++;
        if ((atMax || through) && press935) pressedToMax++;
        if (through && !press935) keyedBack++;
        // #935: a press without a move leaves the handle where it stood.
        if (press935 && (is[i].value !== is[i].stood.from || is[i].percent !== is[i].stood.from_percent)) {
          wrong.push(`  ${is[i].what}: the press moved the handle from ${is[i].stood.from} at ${is[i].stood.from_percent} to ${is[i].value} at ${is[i].percent}`);
        }
        const value = atMax || through ? max : was[i].value;
        const percent = through ? position : was[i].percent;
        if (is[i].value !== value || is[i].percent !== percent) {
          wrong.push(`  ${was[i].what}: 2.6.1 ${was[i].value} at ${was[i].percent}, now ${is[i].value} at ${is[i].percent}`);
        }
        // Whatever the rule above expects, a left arrow press never raises the value.
        if (is[i].leftFrom !== undefined && is[i].value > is[i].leftFrom) {
          wrong.push(`  ${is[i].what}: the press raised the value from ${is[i].leftFrom} to ${is[i].value}`);
        }
        if (is[i].leftFrom !== undefined) leftPresses++;
      }
      const built = now.build(Object.assign({ from: max }, config));
      const start = fromOf(built.slider.result);
      // convertToValue()'s second argument skips the fit and nothing else.
      const plain = built.slider.convertToValue(position, true);
      if (plain !== max) wrong.push(`  the position of max without the fit, convertToValue(p, true): ${plain}, expected ${max}`);
      built.tick();
      built.drag(pixelOf(50));
      built.drag(PAST_END);
      const end = fromOf(built.slider.result);
      for (const [what, got] of [['built on max', start], ['a drag to the middle and back to the end', end]]) {
        if (got.from !== max || got.from_percent !== position) {
          wrong.push(`  ${what}: ${got.from} at ${got.from_percent}, expected ${max} at ${position}`);
        }
      }
      if (wrong.length) differences.push(`${JSON.stringify(config)}\n${wrong.slice(0, 4).join('\n')}`);
    }
  }
  t.diagnostic(`lost: ${compared} settings, ${points} points, ${leftPresses} left arrow presses, ${onMax} on max (${keyedBack} of them right arrow presses 2.6.1 moved back), ${pressedToMax} #935 presses that end on max, ${differences.length} differ`);
  // Actual counts when written: 226 settings (a slider with step_from_min off or on; no slider
  // twice), 8,200 points compared with 2.6.1, 1,356 of them left arrow presses, 608 with the
  // handle on max (the #935 press not counted), 35 of those a right arrow press 2.6.1 took to
  // max's position and moved back. The floors keep the comparison from going empty. The #935
  // press ended on max on 120 settings before its fix and ends on max on none now.
  assert.ok(compared >= 220, `only ${compared} settings compared`);
  assert.ok(points >= 8100, `only ${points} points compared`);
  assert.ok(leftPresses >= 1300, `only ${leftPresses} left arrow presses compared`);
  assert.ok(onMax >= 600, `only ${onMax} points with the handle on max`);
  assert.ok(keyedBack >= 30, `only ${keyedBack} right arrow presses 2.6.1 took to the position of max and moved back`);
  assert.equal(namedCompared, NAMED_LOST.length, 'the named sliders must be among those 2.6.1 does not hold max on');
  assert.equal(pressedToMax, 0, 'a press without a move must not take a handle to max');
  assert.deepEqual(differences.slice(0, 3), [], `${differences.length} settings differ`);
});
