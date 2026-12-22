import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #968: a click on the track sets the new value at once, but the slider draws it on its next
// redraw (up to 300 ms later) and the click's callbacks wait for that draw. A press on a handle,
// a value label or the interval that arrived in that gap used to run pointerDown() on top of the
// undrawn click: pointerDown() put the press target on the slider and drew, and that draw ran
// calc() for the PRESSED handle from the pointer position and the press offset. Two routes were
// measured to change the value:
//   - rounding: the press feeds the click's value through the step rounding a second time. On
//     {min: 0.5, max: 10.5, step: 1} a click at 20 % gives 3 (25 % of the range, between two step
//     positions of the 10 % grid) and the early press took it to 4 (35 %), with the click's
//     onFinish fired and a second one at the release; a click at 80 % gives 9 and the press 10.
//     Where every value sits on the step grid ({min: 0, max: 10, step: 1}) this route changes
//     nothing;
//   - the merged value label: on a double type slider with drag_interval, when the two value
//     labels are merged into one and the press lands on that label, the press undid the click (the
//     label keeps the click's both_one target and the forced draw centred the interval on the
//     press position). No rounding is involved, so it shows on a slider whose values all sit on
//     the step grid too ({min: 0, max: 100, step: 5, from: 40, to: 45} on a 300 px track: a click
//     at 10 % left 40;45 where the late press leaves 5;10).
//
// The fix: a press that finds a click still waiting to be drawn arms itself, draws the click
// first, with the click's own target, and then behaves like any press. So the press never
// recomputes the click.
//
// Two sides, both pinned here:
//   side 1: an early press (the click is still undrawn when the press arrives) leaves, step by
//           step after the press, exactly what the same gesture with a late press (the click was
//           drawn first) leaves: the input and the callbacks, in the same order;
//   side 2: what the fix must not change: the values at the end of a press that then moves, a
//           click on its own (drawn by the timer, not by anything else), two quick clicks, a click
//           and an arrow key, a right-button press, and what a click whose own callback calls
//           update(), reset() or destroy() hears at the release (as in 2.6.2).
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth and $.fn.offset (the
// pattern of press-in-place.test.mjs): a 600 px track, 20 px handles, 40 px labels. With 16 px
// handles the click at 80 % of {min: 0.5, max: 10.5, step: 1} lands on a float value that
// rounds down (9) instead of up (10) the second time (measured), so the bug shows at 20 % only;
// 20 px shows both.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const LEFT = 37;
const RIGHT = 39;
const HANDLE = 20;
let TRACK = 600;
/** The pixel under the centre of a handle standing at `percent` of the value range. */
const pixelOf = (percent) => Math.round(HANDLE / 2 + percent / 100 * (TRACK - HANDLE));

/** The slider of the issue (values between two step positions), and the whole-min reference. */
const R1 = { min: 0.5, max: 10.5, step: 1, from: 5.5 };
const R3 = { min: 0, max: 10, step: 1, from: 5 };
const DOUBLE = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 3, to: 8 };
const DOUBLE_WHOLE = { type: 'double', min: 0, max: 10, step: 1, from: 3, to: 8 };
const INTERVAL = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 3, to: 8, drag_interval: true };
/** Values all on the step grid, the two value labels merged into one on a 300 px track (built with width 300). */
const MERGED = { type: 'double', min: 0, max: 100, step: 5, from: 40, to: 45, drag_interval: true };
/** The merged value label of a plain double type slider (no drag_interval), values between two step positions, built with width 300. */
const MERGED_PLAIN = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 5, to: 6 };

/** One jsdom page per jQuery build with the layout stub. */
function page(t, jquery) {
  const dom = new JSDOM('<!doctype html><html><body><div id="wrap"></div></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  const $ = window.jQuery;
  $.fn.outerWidth = function () {
    const el = this[0];
    if (!el) return null;
    const cls = ' ' + (el.className || '') + ' ';
    if (cls === ' irs ') return TRACK;
    if (cls.indexOf(' irs-handle ') >= 0) return HANDLE;
    return 40;
  };
  $.fn.offset = function () { return { left: 0, top: 0 }; };
  let current = null;
  t.after(() => { if (current && current.input) current.destroy(); window.close(); });
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');

  /**
   * Builds a slider on a fresh input (the previous one is destroyed), draws it and clears the event log.
   * `hook`, when given, is called with the slider by the first callback of kind `where` that fires
   * after the build: 'onFinish' (the default), 'onChange' or 'change' (a DOM change listener).
   */
  function build(options, hook, width, where) {
    where = where || 'onFinish';
    let hookPending = hook;
    const fireHook = (kind) => {
      if (hookPending && where === kind) { const run = hookPending; hookPending = null; run(current); }
    };
    if (current && current.input) current.destroy();
    TRACK = width === undefined ? 600 : width;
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
      onChange: (r) => { record('onChange')(r); fireHook('onChange'); },
      onFinish: (r) => { record('onFinish')(r); fireHook('onFinish'); },
      onUpdate: record('onUpdate')
    }));
    const slider = $.data(input, 'ionRangeSlider');
    current = slider;
    slider.drawHandles();
    events.length = 0;
    $(input).on('change input', (e) => {
      events.push({ type: 'dom ' + e.type });
      if (e.type === 'change') fireHook('change');
    });

    const pointer = (kind, type, pageX, extra) => (kind === 'touch'
      ? $.Event(type === 'down' ? 'touchstart' : type === 'move' ? 'touchmove' : 'touchend',
        { originalEvent: { touches: [{ pageX }], preventDefault() {} } })
      : $.Event(type === 'down' ? 'mousedown' : type === 'move' ? 'mousemove' : 'mouseup', Object.assign({ pageX }, extra)));

    const s = {
      slider,
      events,
      value: () => input.value,
      /** One key press on the focused track, left undrawn (no tick). */
      key: (which) => {
        slider.$cache.line.trigger('focus');
        slider.$cache.line.trigger($.Event('keydown', { which }));
      },
      /** The container's width changes; nothing redraws until the next tick. */
      resize: (width) => { TRACK = width; },
      /** The render tick (the idle timer or the animation frame). */
      tick: () => slider.drawHandles(),
      /** One key press on the focused track, then the render tick that draws it. */
      press: (which) => {
        slider.$cache.line.trigger('focus');
        slider.$cache.line.trigger($.Event('keydown', { which }));
        slider.drawHandles();
      },
      /** The pixel a press on `part` is made at: the centre of the handle, or of the bar. */
      centre: (part) => {
        const r = slider.result;
        // 'bar' and the merged value label ('single' on a double type slider) sit on the middle of the interval
        if (part === 'bar' || part === 'single' && slider.options.type === 'double') return pixelOf((r.from_percent + r.to_percent) / 2);
        return pixelOf(part === 's_to' || part === 'to' ? r.to_percent : r.from_percent);
      },
      /**
       * A mousedown (or touchstart) on the track at `x` (pointerClick()), then, unless `draw` is
       * false, the render tick that draws it. Left undrawn, the click is still pending.
       */
      click: (x, draw, kind) => {
        slider.$cache.line.trigger(pointer(kind, 'down', x));
        if (draw !== false) slider.drawHandles();
      },
      /** The three steps of a gesture one by one: the press on `part` at `x`, a move to `x`, the release (each move and release is followed by a tick). */
      down: (part, x, kind) => { slider.$cache[part].trigger(pointer(kind, 'down', x)); },
      move: (x, kind) => { slider.$cache.body.trigger(pointer(kind, 'move', x)); slider.drawHandles(); },
      up: (kind) => { slider.$cache.win.trigger(pointer(kind, 'up')); slider.drawHandles(); },
      /** A press with the right mouse button on `part`. */
      rightPress: (part, x) => {
        slider.$cache[part].trigger(pointer(undefined, 'down', x, { button: 2 }));
      },
      /**
       * The press, the moves and the release of a gesture: pointerDown on `part` at `x`, one move
       * per entry of `moves` (pixels from the press position, each followed by a render tick),
       * then the release and its tick. `kind` 'touch' sends touch events.
       * Returns the input after the press, after each move and after the release.
       */
      gesture: (part, moves, x, kind) => {
        const trace = [];
        slider.$cache[part].trigger(pointer(kind, 'down', x));
        trace.push(input.value);
        moves.forEach((dx) => {
          slider.$cache.body.trigger(pointer(kind, 'move', Math.max(1, x + dx)));
          slider.drawHandles();
          trace.push(input.value);
        });
        slider.drawHandles();
        slider.$cache.win.trigger(pointer(kind, 'up'));
        slider.drawHandles();
        trace.push(input.value);
        return trace;
      }
    };
    return s;
  }
  return { build, window, $ };
}

/** The callbacks heard so far as short strings: "dom change", "onChange 3;8", "onFinish 3;8". */
function heard(s) {
  return s.events.map((e) => (e.type.indexOf('dom') === 0 ? e.type : `${e.type} ${e.from};${e.to}`));
}

/**
 * One gesture: a click on the track at `clickX`, a press on `part` (at the pixel the pressed part
 * is DRAWN at before the click: the pixel a user aims at), the moves, the release. `late` ticks
 * the click's redraw between the click and the press (the reference); otherwise the press comes
 * while the click is still undrawn.
 */
function run(p, config, { clickX, part, moves = [], late = false, kind, clickKind, width }) {
  const s = p.build(config, null, width);
  const x = s.centre(part);
  const start = s.value();
  s.click(clickX, late, clickKind || kind);
  const trace = s.gesture(part, moves, x, kind);
  return { start, trace, end: s.value(), heard: heard(s), target: s.slider.target };
}

/** The pair (early, late) of one gesture on one page. */
function pair(p, config, row) {
  return { early: run(p, config, row), late: run(p, config, Object.assign({}, row, { late: true })) };
}

const label = (config, row) => `${JSON.stringify(config)} ${JSON.stringify(row)}`;

for (const jquery of Object.keys(JQUERY)) {
  // ---- side 1: the early press is the late press --------------------------------------------

  // Bug caught: pointerDown() running over a click that is not drawn yet (the fix removed): the
  // press target redraws the click's value from the pointer, 3 becomes 4 and 9 becomes 10, and
  // onFinish fires twice with the wrong value. The late rows and the literals are the reference.
  for (const kind of [undefined, 'touch']) {
    test(`#968 (jQuery ${jquery}, ${kind || 'mouse'}): a press on the handle or the value label right after a click holds the click's value, 3 at 20 % and 9 at 80 %`, (t) => {
      const p = page(t, jquery);
      for (const part of ['s_single', 'single']) {
        for (const [clickX, value] of [[120, '3'], [480, '9']]) {
          const row = { clickX, part, kind };
          const { early, late } = pair(p, R1, row);
          assert.equal(late.end, value, `setup: the late press leaves ${value}: ${label(R1, row)}`);
          assert.equal(early.end, value, label(R1, row));
          // After the press the input already shows the click, as it does after a late press.
          assert.deepEqual(early.trace, late.trace, label(R1, row));
          // The click's callbacks once and in their order, then the release's onFinish.
          assert.deepEqual(early.heard, ['dom change', 'dom input', `onChange ${value};10.5`, `onFinish ${value};10.5`, `onFinish ${value};10.5`], label(R1, row));
          assert.deepEqual(early.heard, late.heard, label(R1, row));
        }
      }
    });
  }

  // Characterization (green before the fix). On a slider whose values all sit on the step grid
  // the second rounding changes nothing; the early press and the late press are one sequence.
  // Bug caught: a fix that works only by changing the value or the callbacks of a click that is
  // drawn at the press (the click's callbacks dropped, doubled or moved after the press).
  test(`#968 (jQuery ${jquery}): on a slider whose values sit on the step grid the early press ends where the late press ends, with the same callbacks (2 and 8)`, (t) => {
    const p = page(t, jquery);
    for (const [clickX, value] of [[120, '2'], [480, '8']]) {
      for (const part of ['s_single', 'single']) {
        const row = { clickX, part };
        const { early, late } = pair(p, R3, row);
        assert.equal(early.end, value, label(R3, row));
        assert.deepEqual(early.trace, late.trace, label(R3, row));
        assert.deepEqual(early.heard, ['dom change', 'dom input', `onChange ${value};10`, `onFinish ${value};10`, `onFinish ${value};10`], label(R3, row));
        assert.deepEqual(early.heard, late.heard, label(R3, row));
      }
    }
  });

  // Bug caught: the fix drawing the click only for a press that has a handle (`if (target && ...)`
  // in pointerDown(): the shared value label calls pointerDown(null) and is left on the old path;
  // its own rows are the merged label test below), or only for the handles and labels (the
  // interval, target "both", is left on the old path), or only for one handle.
  test(`#968 (jQuery ${jquery}): on a double slider an early press on either handle, either value label or on the interval holds what a late press holds`, (t) => {
    const p = page(t, jquery);
    const rows = [];
    for (const clickX of [120, 480]) {
      for (const part of ['s_from', 's_to', 'from', 'to']) {
        rows.push([DOUBLE, { clickX, part }, clickX === 120 ? '3;8' : '3;9']);
      }
      for (const part of ['bar', 's_from', 's_to', 'from', 'to']) {
        rows.push([INTERVAL, { clickX, part }, clickX === 120 ? '0.5;7' : '7;10.5']);
      }
    }
    for (const [config, row, value] of rows) {
      const { early, late } = pair(p, config, row);
      assert.equal(late.end, value, `setup: the late press leaves ${value}: ${label(config, row)}`);
      assert.equal(early.end, value, label(config, row));
      assert.deepEqual(early.trace, late.trace, label(config, row));
      assert.deepEqual(early.heard, late.heard, label(config, row));
      assert.equal(early.target, late.target, `the target after the gesture: ${label(config, row)}`);
    }
    // The literal callbacks of one of them: the click moves to 3;9 (the click's own callbacks,
    // once), the press and the release add one onFinish.
    const s = p.build(DOUBLE);
    const x = s.centre('s_from');
    s.click(480, false);
    s.gesture('s_from', [], x);
    assert.deepEqual(heard(s), ['dom change', 'dom input', 'onChange 3;9', 'onFinish 3;9', 'onFinish 3;9']);
  });

  // The merged value label of a drag_interval slider: this is the case where the press undid the
  // click with no rounding involved. On MERGED (values on the step grid, 300 px track) the two
  // value labels show as one label over the middle of the interval; a click at 10 % of the track
  // (30 px) makes it 5;10 and leaves the slider on target both_one, which the merged label's
  // press (pointerDown(null)) keeps. Before the fix the forced draw of the press recalculated the
  // interval from the press position: 40;45 stayed 40;45, onChange never fired, onFinish fired
  // twice with 40;45 (measured on 2.6.2). The label must be VISIBLE (and the two labels hidden)
  // where the press goes, or no user could press it: asserted before the click.
  // Bugs caught: the fix removed, or the draw skipped when the press has no handle
  // (`if (this.is_click && target)`): the end is 40;45 or the callbacks differ. (The target set
  // before the draw is caught by the other rows, not by this one.)
  for (const kind of [undefined, 'touch']) {
    test(`#968 (jQuery ${jquery}, ${kind || 'mouse'}): a press on the merged value label of a drag_interval slider right after a click at 10 % leaves the click's 5;10, as a late press does`, (t) => {
      const p = page(t, jquery);
      const row = { clickX: 30, part: 'single', kind, width: 300 };
      const probe = p.build(MERGED, null, 300);
      assert.equal(probe.slider.$cache.single[0].style.visibility, 'visible', 'setup: the merged label is shown');
      assert.equal(probe.slider.$cache.from[0].style.visibility, 'hidden', 'setup: the from label is hidden');
      assert.equal(probe.slider.$cache.to[0].style.visibility, 'hidden', 'setup: the to label is hidden');
      assert.equal(probe.value(), '40;45', 'setup');
      const { early, late } = pair(p, MERGED, row);
      assert.equal(late.end, '5;10', 'setup: the late press leaves 5;10');
      assert.equal(early.end, '5;10');
      assert.deepEqual(early.trace, late.trace);
      assert.deepEqual(early.heard, ['dom change', 'dom input', 'onChange 5;10', 'onFinish 5;10', 'onFinish 5;10']);
      assert.deepEqual(early.heard, late.heard);
      // The click's target, which the shared label's press keeps.
      assert.equal(late.target, 'both_one');
      assert.equal(early.target, 'both_one');
    });
  }

  // The merged value label of a plain double type slider (no drag_interval): the press on the label
  // reaches pointerDown(null), which takes the click's target, and the rounding route changes the
  // click's value (2.6.2 leaves 3;6 and 5;10 where the late press leaves 2;6 and 5;9). The label must
  // be visible, as above. Bug caught: the fix removed (the press draws the click with its own target and
  // the second step rounding moves the clicked handle one step).
  for (const kind of [undefined, 'touch']) {
    test(`#968 (jQuery ${jquery}, ${kind || 'mouse'}): a press on the merged value label of a plain double slider right after a click at 30 px or 240 px leaves the click's 2;6 or 5;9, as a late press does`, (t) => {
      const p = page(t, jquery);
      const probe = p.build(MERGED_PLAIN, null, 300);
      assert.equal(probe.slider.$cache.single[0].style.visibility, 'visible', 'setup: the merged label is shown');
      assert.equal(probe.slider.$cache.from[0].style.visibility, 'hidden', 'setup: the from label is hidden');
      assert.equal(probe.slider.$cache.to[0].style.visibility, 'hidden', 'setup: the to label is hidden');
      for (const [clickX, value] of [[30, '2;6'], [240, '5;9']]) {
        const row = { clickX, part: 'single', kind, width: 300 };
        const { early, late } = pair(p, MERGED_PLAIN, row);
        assert.equal(late.end, value, `setup: the late press leaves ${value}: ${label(MERGED_PLAIN, row)}`);
        assert.equal(early.end, value, label(MERGED_PLAIN, row));
        assert.deepEqual(early.trace, late.trace, label(MERGED_PLAIN, row));
        assert.deepEqual(early.heard, late.heard, label(MERGED_PLAIN, row));
      }
    });
  }

  // Bug caught: the same, on the touch path of the interval and of the handles (pointerDown() is
  // bound to touchstart too; a fix that reads `e.type === "mousedown"`).
  test(`#968 (jQuery ${jquery}): a touch press on a handle or on the interval right after a touch click holds what a late touch press holds`, (t) => {
    const p = page(t, jquery);
    for (const [config, part, clickX, value] of [
      [DOUBLE, 's_from', 120, '3;8'], [DOUBLE, 's_to', 480, '3;9'], [DOUBLE, 's_to', 120, '3;8'],
      [INTERVAL, 'bar', 120, '0.5;7'], [INTERVAL, 'bar', 480, '7;10.5']
    ]) {
      const row = { clickX, part, kind: 'touch' };
      const { early, late } = pair(p, config, row);
      assert.equal(early.end, value, label(config, row));
      assert.deepEqual(early.trace, late.trace, label(config, row));
      assert.deepEqual(early.heard, late.heard, label(config, row));
    }
  });

  // ---- side 2: a press that moves is still a drag --------------------------------------------

  const MOVES = [[1], [-1], [10], [-10], [100], [-100], [1, 10]];
  const ENDS = [
    // [config, clickX, part, ends for MOVES]
    [R1, 120, 's_single', ['4', '3', '4', '3', '5', '2', '4']],
    [R1, 480, 's_single', ['10', '9', '10', '9', '10.5', '8', '10']],
    [R3, 120, 's_single', ['2', '2', '2', '2', '4', '0', '2']],
    [R3, 480, 's_single', ['8', '8', '8', '8', '10', '6', '8']],
    [DOUBLE, 120, 's_from', ['4;8', '3;8', '4;8', '3;8', '5;8', '2;8', '4;8']],
    [DOUBLE, 480, 's_to', ['3;10', '3;9', '3;10', '3;9', '3;10.5', '3;8', '3;10']],
    [DOUBLE_WHOLE, 120, 's_from', ['2;8', '2;8', '2;8', '2;8', '4;8', '0;8', '2;8']]
  ];

  // Characterization (green before the fix: measured on a5c1f86, every literal below was the
  // value the early press ended on already, single and double alike). The value at the end of each
  // drag that follows an early press, and that the late press ends on too. Bug caught: a fix that
  // changes where a drag after the press goes (the click dropped instead of drawn, the press
  // dropped, a stale p_gap or target left behind): the drag ends on another literal.
  test(`#968 (jQuery ${jquery}): a drag that starts with a press right after a click ends on the value it ended on before, which is the value a late press that moves ends on (1, 10 and 100 px each way)`, (t) => {
    const p = page(t, jquery);
    for (const [config, clickX, part, ends] of ENDS) {
      MOVES.forEach((moves, i) => {
        const row = { clickX, part, moves };
        const { early, late } = pair(p, config, row);
        assert.equal(early.end, ends[i], `literal: ${label(config, row)}`);
        assert.equal(late.end, ends[i], `late reference: ${label(config, row)}`);
      });
    }
  });

  // New (red before the fix: the early press drew the click through the second rounding first, so
  // the input after the press and the click's callbacks differ from the late press's, whatever
  // the drag then ends on). Bug caught: the fix removed, or the click drawn with the press target.
  test(`#968 (jQuery ${jquery}): a drag that starts with a press right after a click shows the click first and fires its callbacks as a late press does`, (t) => {
    const p = page(t, jquery);
    for (const [config, clickX, part] of ENDS.concat([[INTERVAL, 480, 'bar']])) {
      for (const moves of MOVES) {
        const row = { clickX, part, moves };
        const { early, late } = pair(p, config, row);
        assert.deepEqual(early.trace, late.trace, label(config, row));
        assert.deepEqual(early.heard, late.heard, label(config, row));
      }
    }
  });

  // New (red before the fix). A drag on the interval of a drag_interval slider right after a click
  // at 480 px (the click makes it 7;10.5): the press sets the interval's own minimum interval
  // (setTempMinInterval()) from the CLICK's value, so the click must be drawn before that line.
  // Bug caught: the click-drawing block moved one statement lower, below setTempMinInterval()
  // (the click is then drawn against the temporary min_interval of the old interval and the
  // 1 px move shifts the interval: 7;10.5 > 6;10.5 > 6;10.5).
  test(`#968 (jQuery ${jquery}): a press on the interval right after a click at 480 px and a 1 px move leaves 7;10.5 at every step, early and late`, (t) => {
    const p = page(t, jquery);
    const row = { clickX: 480, part: 'bar', moves: [1] };
    const { early, late } = pair(p, INTERVAL, row);
    assert.deepEqual(late.trace, ['7;10.5', '7;10.5', '7;10.5'], 'setup: the late press');
    assert.deepEqual(early.trace, ['7;10.5', '7;10.5', '7;10.5']);
    assert.deepEqual(early.heard, late.heard);
  });

  // Same, on touch events: the ends are characterization, the trace and the callbacks are new.
  test(`#968 (jQuery ${jquery}): the same drags with touch events end on the same values and show the click first`, (t) => {
    const p = page(t, jquery);
    for (const [config, clickX, part, ends] of ENDS.slice(0, 2)) {
      for (const i of [0, 2, 4, 5]) {
        const row = { clickX, part, moves: MOVES[i], kind: 'touch' };
        const { early, late } = pair(p, config, row);
        assert.equal(early.end, ends[i], label(config, row));
        assert.deepEqual(early.trace, late.trace, label(config, row));
        assert.deepEqual(early.heard, late.heard, label(config, row));
      }
    }
  });

  // ---- side 1 again: the arrow key after a press that never moved ----------------------------------

  // A press in place right after a click, then an arrow key: the key moves the pressed handle one
  // step from the click's value, as it does after a late press. The key's own draw is the one thing
  // heard after the press. Bug caught: the click block disabled (`if (false)`) or the click drawn
  // with the press target: the press moves the click's value to 4 first and the key then ends one
  // step further on (the other rows catch these too; no one-line mutant of the block turns this
  // row red alone, it pins the key's start value after a press in place).
  test(`#968 (jQuery ${jquery}): a click, an early press and release in place, then an arrow key, ends where the same keys after a late press end`, (t) => {
    const p = page(t, jquery);
    for (const [config, part, clickX, key, end, calls] of [
      [R1, 's_single', 120, RIGHT, '4', ['dom change', 'dom input', 'onChange 4;10.5', 'onFinish 4;10.5']],
      [R1, 's_single', 480, LEFT, '8', ['dom change', 'dom input', 'onChange 8;10.5', 'onFinish 8;10.5']],
      [DOUBLE, 's_from', 120, RIGHT, '4;8', ['dom change', 'dom input', 'onChange 4;8', 'onFinish 4;8']],
      [DOUBLE, 's_to', 480, LEFT, '3;8', ['dom change', 'dom input', 'onChange 3;8', 'onFinish 3;8']]
    ]) {
      for (const late of [false, true]) {
        const s = p.build(config);
        const x = s.centre(part);
        s.click(clickX, late);
        s.gesture(part, [], x);
        s.events.length = 0;
        s.press(key);
        const row = `${label(config, { clickX, part, key })} ${late ? 'late' : 'early'}`;
        assert.equal(s.value(), end, row);
        assert.deepEqual(heard(s), calls, row);
      }
    }
  });

  // ---- side 2: a callback of the click calls update(), reset() or destroy() ---------------------

  // The click's callbacks run inside pointerDown() (they used to run in its last statement), so the
  // press is armed before the click is drawn, as it was on 2.6.2: a callback that calls update() or
  // reset() meets a held press, and the release still fires onFinish once, as 2.6.2 does and as the
  // same press after the redraw does. The values differ from 2.6.2 only by the double rounding this
  // issue removes (3 where 2.6.2 drew 4).
  // Bug caught: the press not marked as held before the click is drawn (the five arming lines
  // removed): the rebuild leaves nothing for the release to end, and the release's onFinish is lost
  // (the sequences end one onFinish short). The arming lines moved below the draw are not caught
  // here: the rebuild-teardown row and the touch row below catch them.
  const R1_CLICK = ['dom change', 'dom input', 'onChange 3;10.5', 'onFinish 3;10.5'];
  test(`#968 (jQuery ${jquery}, mouse): a click whose first onFinish calls update({}), update({from: 7}) or reset() still fires the release's onFinish, the full sequence`, (t) => {
    const p = page(t, jquery);
    for (const [name, hook, tail] of [
      ['update({})', (sl) => sl.update({}), ['onUpdate 3;10.5', 'onFinish 3;10.5']],
      ['update({from: 7})', (sl) => sl.update({ from: 7 }), ['onUpdate 7;10.5', 'dom change', 'dom input', 'onFinish 7;10.5']],
      ['reset()', (sl) => sl.reset(), ['onUpdate 6;10.5', 'dom change', 'dom input', 'onFinish 6;10.5']]
    ]) {
      for (const late of [false, true]) {
        const s = p.build(R1, hook);
        const sl = s.slider;
        const x = s.centre('s_single');
        s.click(120, late);
        s.gesture('s_single', [], x);
        const row = `${name}, ${late ? 'late' : 'early'} press`;
        assert.deepEqual(heard(s), R1_CLICK.concat(tail), row);
        assert.equal(sl.is_active, false, `${row}: no drag left armed`);
        assert.equal(sl.dragging, false, `${row}: dragging cleared`);
        // The rebuilt slider takes the next press as any press: it drags.
        s.events.length = 0;
        s.tick();
        const trace = s.gesture('s_single', [30], s.centre('s_single'));
        assert.notEqual(trace[trace.length - 1], trace[0], `${row}: the next press drags`);
      }
    }
  });

  // The three callbacks that end the press. Bug caught: the press carrying on after the callback
  // tore the slider down (the container re-check removed): destroy() makes the rest of pointerDown()
  // throw on the nulled options, and update({disable: true}) leaves is_active and dragging set on a
  // slider with no release handler of its own (a drag that never ends, the animation frame loop
  // running). update({block: true}) fires the release's onFinish as 2.6.2 does for any held press
  // (#969), while a LATE press on a blocked slider is dropped and fires nothing.
  // destroy() from the click's onChange is the last row: it threw until #974, because the rest of
  // drawHandles() went on to callOnFinish() on the nulled options (bug caught: the guard of
  // callOnFinish() removed). destroy-in-callback.test.mjs has the same gesture with its error, log
  // and value; the row is here for the is_active and dragging checks below, which that file does
  // not make.
  test(`#968 (jQuery ${jquery}, mouse): a click whose first onFinish calls update({disable: true}), update({block: true}) or destroy(), or whose onChange calls destroy(), leaves no drag armed and throws nothing`, (t) => {
    const p = page(t, jquery);
    for (const [name, hook, expected, usable, where] of [
      ['update({disable: true})', (sl) => sl.update({ disable: true }), R1_CLICK.concat(['onUpdate 3;10.5']), false],
      ['update({block: true})', (sl) => sl.update({ block: true }), R1_CLICK.concat(['onUpdate 3;10.5', 'onFinish 3;10.5']), false],
      ['destroy()', (sl) => sl.destroy(), R1_CLICK, null],
      ['destroy() from onChange', (sl) => sl.destroy(), ['dom change', 'dom input', 'onChange 3;10.5'], null, 'onChange']
    ]) {
      const s = p.build(R1, hook, undefined, where);
      const sl = s.slider;
      const x = s.centre('s_single');
      s.click(120, false);
      assert.doesNotThrow(() => s.gesture('s_single', [], x), name);
      assert.deepEqual(heard(s), expected, name);
      assert.equal(sl.is_active, false, `${name}: no drag left armed`);
      assert.equal(sl.dragging, false, `${name}: dragging cleared`);
      if (usable === null) continue;
      // A disabled or a blocked slider takes no press: nothing moves.
      s.events.length = 0;
      s.tick();
      const trace = s.gesture('s_single', [30], s.centre('s_single'));
      assert.equal(trace[trace.length - 1], trace[0], `${name}: the next press does nothing`);
    }
  });

  // What "no drag left armed" means to a user, through the public surface only: a click whose first
  // onFinish disables the slider, an early press, the release (mouse), the slider enabled again, then a
  // window release (mouseup or touchend). A drag that was left armed through the rebuild would fire an
  // onFinish at that release; with nothing armed the callbacks heard in that last step are none.
  // Bugs caught: the five arming lines moved between the draw and the container check (mouse and touch:
  // the press is armed on a slider that is already rebuilt, and no release ever ends it), and
  // `this.press_is_touch` removed (touch: a disabled slider's touch drag is no longer settled at once).
  for (const kind of [undefined, 'touch']) {
    test(`#968 (jQuery ${jquery}, ${kind || 'mouse'}): after a click whose first onFinish disables the slider and an early press, enabling it again and a window release fire no callback`, (t) => {
      const p = page(t, jquery);
      const s = p.build(R1, (sl) => sl.update({ disable: true }));
      const x = s.centre('s_single');
      s.click(120, false, kind);
      if (kind === 'touch') {
        // a real touchend goes to the element the rebuild removed and never reaches the window
        s.down('s_single', x, kind);
      } else {
        s.gesture('s_single', [], x);
      }
      assert.deepEqual(heard(s), R1_CLICK.concat(['onUpdate 3;10.5']), 'setup: the click, then the disabling update');
      s.slider.update({ disable: false });
      s.events.length = 0;
      s.up(kind);
      assert.deepEqual(heard(s), []);
    });
  }

  // A callback of the pending click that itself sends a release (here a document mouseup, the one
  // a script or a second pointer could send) ends the press that is being started: the release
  // reaches pointerUp() while pointerDown() is still inside the click's draw, fires the release's
  // onFinish and clears the armed press. The rest of pointerDown() must then not arm the press
  // again, or the release the user sends afterwards fires one onFinish more than 2.6.2 does.
  // Measured on 2.6.2: onChange, onFinish (the click's), onFinish (the callback's release) and
  // nothing for the release that follows, which finds no press held.
  // Bug caught: the check after the draw testing only the container (`this.$cache.cont !== cont`,
  // without `|| !this.is_active`): the press is armed again and the later release fires a third
  // onFinish.
  test(`#968 (jQuery ${jquery}, mouse): a click whose first onFinish sends a release, then a press and release in place, fire the click's onChange and two onFinish, no more`, (t) => {
    const p = page(t, jquery);
    const s = p.build(R1, () => p.$(p.window.document).trigger('mouseup'));
    const x = s.centre('s_single');
    s.click(120, false);
    s.gesture('s_single', [], x);
    assert.deepEqual(heard(s), R1_CLICK.concat(['onFinish 3;10.5']));
    assert.equal(s.value(), '3');
    assert.equal(s.slider.is_active, false, 'no drag left armed');
    assert.equal(s.slider.dragging, false, 'dragging cleared');
  });

  // A callback of the click that THROWS (the error is not caught by the plugin and reaches the page):
  // the press is marked as held before the draw, so it stays held, with the position it was made
  // at and as a press that has not moved. The two lines that say so (press_x, pointer_moved) are
  // set again by the lines below the draw, which a throw skips. After a drag that ended with
  // pointer_moved true and another press_x, they are what makes a move event AT the press position
  // "no movement" (#935): without either line the move is taken for a drag and calculates the
  // click's value over (the input jumps to 9; the real handle would then jump under the pointer,
  // not pinned here). This is the only public effect of the two lines.
  // Bug caught: `this.press_x = x` or `this.pointer_moved = false` removed from the block: the
  // zero-distance move changes the input from 3 to 9.
  test(`#968 (jQuery ${jquery}, mouse): after a drag, a click whose first onFinish throws and an early press, a move at the press position leaves the click's 3 (the error reaches the page)`, (t) => {
    const p = page(t, jquery);
    let armed = false;
    const boom = new Error('onFinish threw');
    const s = p.build(R1);
    // build()'s own hook fires once, at the first onFinish (the drag's); this one is switched on later.
    const record = s.slider.options.onFinish;
    s.slider.options.onFinish = (r) => { record(r); if (armed) { armed = false; throw boom; } };
    // One drag first: it leaves pointer_moved true and a press_x of its own.
    s.gesture('s_single', [100], s.centre('s_single'));
    assert.equal(s.value(), '8', 'setup: the drag moved the handle');
    const x = s.centre('s_single');
    s.click(120, false);
    armed = true;
    s.events.length = 0;
    assert.throws(() => s.down('s_single', x), (e) => e === boom, 'the error reached the page');
    s.slider.$cache.body.trigger(p.$.Event('mousemove', { pageX: x }));
    s.up();
    assert.equal(s.value(), '3');
  });

  // The hook in onChange and in a DOM change listener instead of onFinish: the same update({}) hears
  // the callbacks 2.6.2 heard, in 2.6.2's order, with 3 where 2.6.2 drew 4, and the release's
  // onFinish. A drag in this corner stays dead, as on 2.6.2: the rebuild removed the elements the
  // press went to, so the moves of a press started there change nothing (3, 3, 3 here; the same
  // press after the redraw drags to 4). Bug caught: the press dropped when the click's callback
  // rebuilds the slider (the onFinish at the end goes missing), or a drag that now moves the value
  // (a change in what the rebuilt slider binds).
  test(`#968 (jQuery ${jquery}, mouse): a click whose onChange or DOM change listener calls update({}) fires what 2.6.2 fired, with the click's 3, and a drag started there stays dead`, (t) => {
    const p = page(t, jquery);
    for (const [where, moves, expected] of [
      ['onChange', [], ['dom change', 'dom input', 'onChange 3;10.5', 'onUpdate 3;10.5', 'onFinish 3;10.5', 'onFinish 3;10.5']],
      ['change', [], ['dom change', 'onUpdate 3;10.5', 'dom change', 'dom input', 'onFinish 3;10.5', 'dom input', 'onChange 3;10.5', 'onFinish 3;10.5']],
      ['onFinish', [30], ['dom change', 'dom input', 'onChange 3;10.5', 'onFinish 3;10.5', 'onUpdate 3;10.5', 'onFinish 3;10.5']]
    ]) {
      const s = p.build(R1, (sl) => sl.update({}), undefined, where);
      const x = s.centre('s_single');
      s.click(120, false);
      const trace = s.gesture('s_single', moves, x);
      assert.deepEqual(heard(s), expected, `${where} ${JSON.stringify(moves)}`);
      assert.deepEqual(trace, moves.length ? ['3', '3', '3'] : ['3', '3'], `${where} ${JSON.stringify(moves)}: the input`);
      assert.equal(s.slider.is_active, false, `${where}: no drag left armed`);
      assert.equal(s.slider.dragging, false, `${where}: dragging cleared`);
    }
  });

  // The touch path as modelled: a real touchend goes to the element the rebuild removed and never
  // reaches the window, so no touchend is sent here and the drag is armed or not as the rebuild
  // leaves it. This is what 2.6.2 does for an update() during ANY held touch press (row by row the
  // same, measured on a5c1f86 for the early press, the late press and a press with no click): a
  // touch drag stays armed through update(), reset() and a few other rebuilds, and is settled at
  // once only where the rebuild binds no handlers (disable) or the slider is gone (destroy()). Not
  // part of this fix. Bug caught: the press armed after the click is drawn (the touch press then
  // ends where 2.6.2 left it armed) or armed without press_is_touch (a disabled slider's drag is then
  // not settled).
  test(`#968 (jQuery ${jquery}, touch): a touch press right after a click whose first onFinish calls update(), reset(), update({disable}), update({block}) or destroy() leaves the drag armed or not exactly as 2.6.2 does`, (t) => {
    const p = page(t, jquery);
    for (const [name, hook, tail, armed] of [
      ['update({})', (sl) => sl.update({}), ['onUpdate 3;10.5'], true],
      ['update({from: 7})', (sl) => sl.update({ from: 7 }), ['onUpdate 7;10.5', 'dom change', 'dom input'], true],
      ['reset()', (sl) => sl.reset(), ['onUpdate 6;10.5', 'dom change', 'dom input'], true],
      ['update({disable: true})', (sl) => sl.update({ disable: true }), ['onUpdate 3;10.5'], false],
      ['update({block: true})', (sl) => sl.update({ block: true }), ['onUpdate 3;10.5'], true],
      ['destroy()', (sl) => sl.destroy(), [], false]
    ]) {
      const s = p.build(R1, hook);
      const sl = s.slider;
      const x = s.centre('s_single');
      s.click(120, false, 'touch');
      assert.doesNotThrow(() => s.down('s_single', x, 'touch'), name);
      assert.deepEqual(heard(s), R1_CLICK.concat(tail), name);
      assert.equal(sl.is_active, armed, `${name}: drag armed`);
      assert.equal(sl.dragging, armed, `${name}: dragging`);
    }
  });

  // ---- side 2: the click on its own, two clicks, a key ----------------------------------------

  // Characterization (green before the fix). Bug caught: a click that draws at once (the draw
  // moved into pointerClick()): the input changes before the redraw tick, which is the draw the
  // click waits for; a click whose callbacks change. The first assertion reads the input between
  // the click and the tick.
  test(`#968 (jQuery ${jquery}): a click with no press after it is still drawn by the redraw tick, with its callbacks once`, (t) => {
    const p = page(t, jquery);
    for (const [config, start, value, calls] of [
      [R1, '6', '3', ['dom change', 'dom input', 'onChange 3;10.5', 'onFinish 3;10.5']],
      [DOUBLE, '3;8', '3;8', ['onFinish 3;8']],
      [INTERVAL, '3;8', '0.5;7', ['dom change', 'dom input', 'onChange 0.5;7', 'onFinish 0.5;7']]
    ]) {
      const s = p.build(config);
      assert.equal(s.value(), start, 'setup');
      s.click(120, false);
      assert.equal(s.value(), start, `${JSON.stringify(config)}: not drawn before the tick`);
      assert.deepEqual(heard(s), [], `${JSON.stringify(config)}: no callback before the tick`);
      s.tick();
      assert.equal(s.value(), value, JSON.stringify(config));
      assert.deepEqual(heard(s), calls, JSON.stringify(config));
      s.tick();
      assert.deepEqual(heard(s), calls, `${JSON.stringify(config)}: nothing again at the next tick`);
    }
  });

  // Characterization (green before the fix). Bug caught: the fix applied to a second click (the
  // draw added at the top of pointerClick()): the first click's callbacks then fire at the
  // second click and the pair of clicks fires two onChange and two onFinish.
  test(`#968 (jQuery ${jquery}): two quick clicks on the track fire one onChange and one onFinish, for the last click`, (t) => {
    const p = page(t, jquery);
    for (const [config, value, calls] of [
      [R1, '9', ['dom change', 'dom input', 'onChange 9;10.5', 'onFinish 9;10.5']],
      [DOUBLE, '3;9', ['dom change', 'dom input', 'onChange 3;9', 'onFinish 3;9']],
      [INTERVAL, '7;10.5', ['dom change', 'dom input', 'onChange 7;10.5', 'onFinish 7;10.5']]
    ]) {
      const s = p.build(config);
      s.click(120, false);
      s.click(480, false);
      s.tick();
      assert.equal(s.value(), value, JSON.stringify(config));
      assert.deepEqual(heard(s), calls, JSON.stringify(config));
    }
  });

  // Characterization (green before the fix). Bug caught: the fix applied to a key press (the
  // draw added at the top of key() or moveByKey()): the click's own callbacks then fire as a
  // separate draw before the key's, which doubles the callbacks and can change the value.
  test(`#968 (jQuery ${jquery}): a click followed by an arrow key before the redraw gives one draw with the key's value`, (t) => {
    const p = page(t, jquery);
    for (const [config, key, value, calls] of [
      [R1, RIGHT, '4', ['dom change', 'dom input', 'onChange 4;10.5', 'onFinish 4;10.5']],
      [R1, LEFT, '2', ['dom change', 'dom input', 'onChange 2;10.5', 'onFinish 2;10.5']],
      [DOUBLE, RIGHT, '4;8', ['dom change', 'dom input', 'onChange 4;8', 'onFinish 4;8']],
      [INTERVAL, RIGHT, '2;7', ['dom change', 'dom input', 'onChange 2;7', 'onFinish 2;7']]
    ]) {
      const s = p.build(config);
      s.click(120, false);
      s.press(key);
      assert.equal(s.value(), value, JSON.stringify(config));
      assert.deepEqual(heard(s), calls, JSON.stringify(config));
    }
  });

  // Characterization (green before the fix). Bug caught: the draw placed before the right-button
  // check in pointerDown(): a press with the right button (which the plugin ignores) draws the
  // click at once instead of leaving it to the redraw tick.
  test(`#968 (jQuery ${jquery}): a press with the right mouse button right after a click leaves the click for the redraw tick`, (t) => {
    const p = page(t, jquery);
    const s = p.build(R1);
    s.click(120, false);
    s.rightPress('s_single', 329);
    assert.equal(s.value(), '6', 'not drawn by the right-button press');
    assert.deepEqual(heard(s), []);
    s.tick();
    assert.equal(s.value(), '3');
    assert.deepEqual(heard(s), ['dom change', 'dom input', 'onChange 3;10.5', 'onFinish 3;10.5']);
  });

  // ---- a press with something else pending -----------------------------------------------------

  // Characterization (green before the fix: the draw added to pointerDown() runs for a click
  // only). Bug caught: the draw running whatever is pending (the `is_click` condition widened to
  // `true`): a press after the container was resized and before the redraw tick would then
  // settle the resize first, and the press that moves would drag where today it does nothing.
  // The "does nothing" is today's behaviour and a defect of its own, issue #973 (the resize redraw
  // takes the press target over: target is "base" and then null, so no move reaches calc()); it is
  // pinned here only so that this fix is seen not to touch it, and it is not what the slider should do.
  test(`#968 (jQuery ${jquery}): a press that arrives while a resize is waiting to be drawn is what it was: no drag, one onFinish`, (t) => {
    const p = page(t, jquery);
    const s = p.build(R1);
    const x = s.centre('s_single');
    s.resize(450);
    const trace = s.gesture('s_single', [40], x);
    assert.deepEqual(trace, ['6', '6', '6']);
    assert.deepEqual(heard(s), ['onFinish 6;10.5']);
    assert.equal(s.slider.target, null);
    // The control: with no resize pending the same press drags.
    const c = p.build(R1);
    assert.deepEqual(c.gesture('s_single', [40], c.centre('s_single')), ['6', '7', '7']);
  });

  // Characterization (green before the fix), same family as the resize row: a slider built with
  // no width (inside a hidden container, jQuery 3.3 and later) and shown before its first draw
  // keeps its first draw waiting (force_redraw set by init(), cleared by no draw), with no click
  // involved. A press then does what it did: the first draw takes the press target over, the
  // drag does not move. Pinned only so that this fix is seen not to touch it (a defect of its
  // own, issue #973, see the resize row). Bug caught: the condition widened to `this.force_redraw`: the
  // first draw would run before the press and the drag would then move the handle.
  test(`#968 (jQuery ${jquery}): a press on a slider that was built with no width and is shown before its first draw is what it was: no drag, one onFinish`, (t) => {
    const p = page(t, jquery);
    const s = p.build(R1, null, 0);
    s.resize(600);
    const trace = s.gesture('s_single', [40], pixelOf(55));
    assert.deepEqual(trace, ['6', '6', '6']);
    assert.deepEqual(heard(s), ['onFinish 6;10.5']);
  });

  // ---- a press with no click pending -----------------------------------------------------------

  // Characterization (green before the fix). Bug caught: a forced redraw at the start of every
  // press (`this.force_redraw = true;` before the draw, whatever is pending): the press would
  // recalculate a handle that is at rest from the stale target of the last press, which is the
  // #935 defect again. After a late press nothing is pending, and a second press right after a
  // first one in place must still fire exactly one onFinish and leave the value.
  test(`#968 (jQuery ${jquery}): a press after the click was drawn, and a second press, leave the value and fire one onFinish each`, (t) => {
    const p = page(t, jquery);
    const s = p.build(R1);
    s.click(120);
    s.events.length = 0;
    s.gesture('s_single', [], s.centre('s_single'));
    assert.equal(s.value(), '3');
    assert.deepEqual(heard(s), ['onFinish 3;10.5']);
    s.events.length = 0;
    s.gesture('s_single', [], s.centre('s_single'));
    assert.equal(s.value(), '3');
    assert.deepEqual(heard(s), ['onFinish 3;10.5']);
  });
}
