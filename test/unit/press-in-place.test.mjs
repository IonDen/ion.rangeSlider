import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #935: a press on a handle, a value label or the bar (drag_interval) that is released without
// the pointer leaving the press position changes nothing and fires one onFinish (the readme's
// onFinish row: "a handle is released (even without moving)"). On {min: 0.5, max: 10.5, step: 1,
// from: 5} 87015df (2.6.1 too) took the handle from 5 to 6 on such a press, fired change, input
// and onChange, and did it again on every further press: the release forces a redraw, the redraw recomputes the
// pressed handle from the pointer (which is the handle's own position, half a step off the step
// grid) and the step rounding takes the exact half upward. A move event that reports the press
// position did the same through pointerMove()'s own calc().
//
// Two sides, both pinned here:
//   side 1: a press in place leaves values, percents, the input, every inline position and the
//           callbacks as they were (named rows, then a sweep of sliders);
//   side 2: a gesture whose first move event leaves the press position is what it was, at every
//           event (a page with the functions of 87015df installed, BEFORE_935, replays the same
//           gestures). Move events at the press position are ignored whatever follows: a gesture
//           that starts with them is the same gesture without them, so its oracle is the 87015df
//           replay of the stripped gesture.
//
// The fix covers every handle that stands between two step positions, not only the half-step
// mins: on {min: 0, max: 10, step: 2, from: 5} a press in place gave 6 on 87015df and now holds 5
// (pinned below).
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth and $.fn.offset (the
// pattern of max-reachable.test.mjs): a 600 px track, 16 px handles, 40 px labels.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const LEFT = 37;
const RIGHT = 39;
const HANDLE = 16;
/** The pixel under the centre of a handle standing at `percent` of the value range (600 px track). */
const pixelOf = (percent) => Math.round(HANDLE / 2 + percent / 100 * (600 - HANDLE));
/** The slider of the issue, and the one the readme's reference row is about. */
const HALF = { min: 0.5, max: 10.5, step: 1 };
const WHOLE = { min: 0, max: 10, step: 1 };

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

  /** Builds a slider on a fresh input (the previous one is destroyed), draws it and clears the event log. */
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
    slider.drawHandles();
    events.length = 0;
    $(input).on('change input', (e) => { events.push({ type: 'dom ' + e.type }); });

    const s = {
      slider,
      events,
      value: () => input.value,
      tick: () => slider.drawHandles(),
      resize: (width) => { layout.track = width; slider.drawHandles(); },
      update: (opts) => { slider.update(opts); slider.drawHandles(); },
      /** One key press on the focused track, then the render tick that draws it. */
      press: (which) => {
        slider.$cache.line.trigger('focus');
        slider.$cache.line.trigger($.Event('keydown', { which }));
        slider.drawHandles();
      },
      /** The pixel a press on `part` is made at: the centre of the handle, or of the bar. */
      centre: (part) => {
        const r = slider.result;
        if (part === 'bar') return pixelOf((r.from_percent + r.to_percent) / 2);
        return pixelOf(part === 's_to' || part === 'to' ? r.to_percent : r.from_percent);
      },
      /**
       * A mousedown on the track at `x` (a click on the line: pointerClick()), then, unless
       * `draw` is false, the render tick that draws it. Left undrawn, the click is still pending
       * (force_redraw set) when the next thing happens.
       */
      click: (x, draw) => {
        slider.$cache.line.trigger($.Event('mousedown', { pageX: x }));
        if (draw !== false) slider.drawHandles();
      },
      /**
       * A gesture: mousedown on `part` (a $cache key), one mousemove per entry of `moves` (pixels
       * from the press position, each followed by a render tick), then mouseup and its tick.
       * With `kind` 'touch' the events are touchstart, touchmove and touchend, and the position is
       * read from originalEvent.touches[0].pageX, as the plugin reads it from a real touch.
       * `during`, when given, is called after the press and before the moves (a click during a
       * held press); the render tick before the release is then left out, so what it started is
       * still pending at the release.
       * Returns what the slider showed after the press, after each move and after the release.
       */
      gesture: (part, moves, at, kind, during) => {
        const x = at === undefined ? s.centre(part) : at;
        const touch = kind === 'touch';
        const event = (type, pageX) => (touch
          ? $.Event(type, { originalEvent: { touches: [{ pageX }], preventDefault() {} } })
          : $.Event(type, { pageX }));
        const trace = [];
        slider.$cache[part].trigger(event(touch ? 'touchstart' : 'mousedown', x));
        trace.push('down: ' + line(s));
        if (during) during();
        moves.forEach((dx, i) => {
          // A pageX of 0 is read as "no pageX" by the plugin's `e.pageX || e.originalEvent...`
          // (a separate matter): the gestures stay one pixel to the right of the page edge.
          slider.$cache.body.trigger(event(touch ? 'touchmove' : 'mousemove', Math.max(1, x + dx)));
          slider.drawHandles();
          trace.push(`move ${i + 1} (${dx}): ` + line(s));
        });
        if (!during) slider.drawHandles();
        slider.$cache.win.trigger($.Event(touch ? 'touchend' : 'mouseup'));
        slider.drawHandles();
        trace.push('up: ' + line(s));
        return trace;
      }
    };
    return s;
  }
  if (before) before(Object.getPrototypeOf(build({}).slider));
  return { build, layout };
}

/** The inline positions of every part the slider draws. */
function positions(s) {
  const c = s.slider.$cache;
  return ['s_single', 's_from', 's_to', 'single', 'from', 'to', 'bar'].map((key) => {
    const el = c[key] && c[key][0];
    return el ? `${key}:${el.style.left}/${el.style.width}` : `${key}:-`;
  }).join(' ');
}

/** Everything a press in place must leave alone, as one comparable object. */
function snapshot(s) {
  const r = s.slider.result;
  const input = s.slider.input;
  const fields = ['from', 'to', 'from_percent', 'to_percent', 'from_value', 'to_value', 'from_pretty', 'to_pretty'];
  const result = {};
  fields.forEach((k) => { result[k] = r[k]; });
  return {
    input: input.value,
    data_from: input.getAttribute('data-from'),
    data_to: input.getAttribute('data-to'),
    result,
    positions: positions(s)
  };
}

/** One line with everything visible after a step of a gesture, the callbacks heard so far and the target included. */
function line(s) {
  const r = s.slider.result;
  const heard = s.events.map((e) => (e.type.indexOf('dom') === 0 ? e.type : `${e.type} ${e.from};${e.to} at ${e.from_percent};${e.to_percent}`)).join(', ');
  return `${s.value()} | ${r.from} at ${r.from_percent} | ${r.to} at ${r.to_percent} | ${positions(s)} | target ${s.slider.target} | heard: ${heard}`;
}

/** The lines of a gesture's trace without their labels ("down", "move 2 (7)", "up"). */
const lines = (trace) => trace.map((entry) => entry.slice(entry.indexOf(': ') + 2));

/** The only callback a press in place may fire: one onFinish carrying the values the slider held. */
function finishOnly(s, before) {
  const r = before.result;
  return [{ type: 'onFinish', from: r.from, to: r.to, from_percent: r.from_percent, to_percent: r.to_percent }];
}

/**
 * The 87015df pointerMove() and pointerUp(), without comments. BEFORE_935 is installed on a
 * second page, which then behaves as master did before the fix whatever these two functions
 * become. Two differences from the original, neither of which a gesture below can reach:
 * pointerUp() leaves out the is_old_ie reset of `unselectable` (the original's `$` is the plugin
 * closure's, out of reach here) and tests "the release came from inside the slider" with a
 * parent walk instead of `$.contains`. pointerDown() is not copied: the fix only adds two
 * assignments to it (press_x, pointer_moved), which the old functions never read, and every
 * other function comes from the source on both pages. This copy is the reference for the
 * comparisons below and must never be edited to follow the source.
 */
const BEFORE_935 = {
  pointerMove: function (e) {
    if (!this.dragging) {
      return;
    }
    var x = e.pageX || e.originalEvent.touches && e.originalEvent.touches[0].pageX,
      hit_target;
    this.coords.x_pointer = x - this.coords.x_gap;
    if (this.coincident_pending && x !== this.coincident_pending_x) {
      hit_target = this.target;
      this.target = x > this.coincident_pending_x ?
        (this.options.to_fixed ? "from" : "to") :
        (this.options.from_fixed ? "to" : "from");
      this.coincident_pending = false;
      this.changeLevel(this.target);
      if (this.target !== hit_target) {
        (hit_target === "to" ? this.$cache.s_to : this.$cache.s_from).removeClass("state_hover");
      }
    }
    this.calc();
  },
  pointerUp: function (e) {
    if (this.current_plugin !== this.plugin_count) {
      return;
    }
    if (this.is_active) {
      this.is_active = false;
    } else {
      return;
    }
    this.$cache.cont.find(".state_hover").removeClass("state_hover");
    this.force_redraw = true;
    this.updateScene();
    this.restoreOriginalMinInterval();
    var inside = false, node = e.target;
    while (node && node.parentNode) {
      node = node.parentNode;
      if (node === this.$cache.cont[0]) {
        inside = true;
      }
    }
    if (inside || this.dragging) {
      this.callOnFinish();
    }
    this.dragging = false;
    this.coincident_pending = false;
  }
};

/**
 * Sliders with a limit between the handle and the end of the track, dragged to and past it: the
 * handle ends held at the limit, which is also where the release's forced redraw matters (the
 * last move tick can leave the handle drawn short of the position the result reports).
 */
const LIMITS = [
  [{ min: 0, max: 10, step: 1, from: 7, from_max: 7.4 }, 's_single'],
  [{ type: 'double', min: 0, max: 10, step: 1, from: 2, to: 7, to_max: 7.4 }, 's_to']
];
const LIMIT_GESTURES = [[60], [2000], [60, 0], [60, -2000]];

// ---- named rows: a press in place, every pressable part ----------------------------------------

/** The input after the release of each leading-press-x-move gesture, as 87015df ends the same gesture without its leading press-x moves (measured). */
const LEADING_ENDS = {
  'single handle [0,1]': '6',
  'single handle [0,7]': '6',
  'single handle [0,-1]': '5',
  'single handle [0,0,30,0]': '6',
  'interval [0,1]': '3;6',
  'interval [0,7]': '3;6',
  'interval [0,-1]': '2;5',
  'interval [0,0,30,0]': '3;6',
  'coincident to [0,1]': '5;6',
  'coincident to [0,7]': '5;6',
  'coincident to [0,-1]': '5;5',
  'coincident to [0,0,30,0]': '5;6'
};

for (const jquery of Object.keys(JQUERY)) {
  // Bug caught: pointerUp() forcing the redraw on a press that never moved (the 87015df line
  // `this.force_redraw = true` back, unconditional): the handle goes from 5 to 6 and change, input
  // and onChange fire.
  test(`#935 (jQuery ${jquery}): a press on the handle or the value label of a slider with a rounded min leaves 5 at 45 % and fires one onFinish`, (t) => {
    const p = page(t, jquery);
    for (const part of ['s_single', 'single']) {
      const s = p.build(Object.assign({ from: 5 }, HALF));
      const before = snapshot(s);
      assert.equal(before.result.from, 5, 'setup: the slider holds 5');
      assert.equal(before.result.from_percent, 45, 'setup: at 45 %');
      s.gesture(part, []);
      assert.deepEqual(snapshot(s), before, `a press on ${part}`);
      assert.deepEqual(s.events, finishOnly(s, before), `the callbacks of a press on ${part}`);
      assert.equal(s.value(), '5');
    }
  });

  // Characterization (green on 87015df too): the reference slider (a whole min) is the behaviour
  // the other rows are measured against. Bug caught: a fix that drops the onFinish of a press in
  // place (the `callOnFinish()` of pointerUp() skipped when nothing moved), or that changes
  // anything on a slider whose handle already stood on a step position.
  test(`#935 (jQuery ${jquery}): the reference slider (a whole min) holds 5 on a press in place and fires one onFinish`, (t) => {
    const s = page(t, jquery).build(Object.assign({ from: 5 }, WHOLE));
    const before = snapshot(s);
    s.gesture('s_single', []);
    assert.deepEqual(snapshot(s), before);
    assert.deepEqual(s.events, finishOnly(s, before));
  });

  // Bug caught: the same force_redraw, on the bar (pointerDown("both")): the interval 2;5 becomes
  // 3;6 on 87015df.
  test(`#935 (jQuery ${jquery}): a press on the bar of a drag_interval slider leaves 2;5 and fires one onFinish`, (t) => {
    const s = page(t, jquery).build(Object.assign({ type: 'double', from: 2, to: 5, drag_interval: true }, HALF));
    const before = snapshot(s);
    assert.deepEqual([before.result.from, before.result.to], [2, 5], 'setup');
    s.gesture('bar', []);
    assert.deepEqual(snapshot(s), before);
    assert.deepEqual(s.events, finishOnly(s, before));
    assert.equal(s.value(), '2;5');
  });

  // Bug caught: the same force_redraw on each handle and label of a double slider: the to handle
  // of 2;5 goes to 2;6 and the from handle of 2;5 goes to 3;5 on 87015df.
  test(`#935 (jQuery ${jquery}): a press on the from handle, the to handle or either label of a double slider leaves 2;5`, (t) => {
    const p = page(t, jquery);
    for (const part of ['s_from', 's_to', 'from', 'to', 'single']) {
      const s = p.build(Object.assign({ type: 'double', from: 2, to: 5 }, HALF));
      const before = snapshot(s);
      s.gesture(part, []);
      assert.deepEqual(snapshot(s), before, `a press on ${part}`);
      assert.deepEqual(s.events, finishOnly(s, before), `the callbacks of a press on ${part}`);
    }
  });

  // Bug caught: the same force_redraw with the coincident-pair press (#507): the to handle of 5;5
  // goes to 5;6 on 87015df.
  test(`#935 (jQuery ${jquery}): a press on the to handle of a coincident pair leaves 5;5`, (t) => {
    const s = page(t, jquery).build(Object.assign({ type: 'double', from: 5, to: 5 }, HALF));
    const before = snapshot(s);
    s.gesture('s_to', []);
    assert.deepEqual(snapshot(s), before);
    assert.deepEqual(s.events, finishOnly(s, before));
    assert.equal(s.value(), '5;5');
    // The pending resolution is cleared by the release: a later real drag resolves again (#507).
    s.gesture('s_to', [40]);
    assert.ok(s.slider.result.to > 5, 'a drag to the right after the release moves the to handle');
    assert.equal(s.slider.result.from, 5);
  });

  // Bug caught: pointerMove() calling calc() on a move that reports the press position (the
  // 87015df body, calc() unconditional): the handle goes from 5 to 6 before the release, whatever
  // the release does. Also caught: that guard working for the single handle only (`if (x ===
  // this.press_x && this.target === "single")`): the interval, the from and to handles, the
  // value labels and the coincident pair then move on a zero move.
  test(`#935 (jQuery ${jquery}): move events at the press position do not move anything, on every pressable part, before or at the release`, (t) => {
    const p = page(t, jquery);
    const single = Object.assign({ from: 5 }, HALF);
    const pair = Object.assign({ type: 'double', from: 2, to: 5 }, HALF);
    const interval = Object.assign({ type: 'double', from: 2, to: 5, drag_interval: true }, HALF);
    const coincident = Object.assign({ type: 'double', from: 5, to: 5 }, HALF);
    for (const [config, part] of [
      [single, 's_single'], [single, 'single'], [interval, 'bar'],
      [pair, 's_from'], [pair, 's_to'], [pair, 'from'], [pair, 'to'], [pair, 'single'],
      [coincident, 's_to']
    ]) {
      for (const moves of [[0], [0, 0, 0]]) {
        const s = p.build(config);
        const before = snapshot(s);
        const trace = lines(s.gesture(part, moves));
        const label = `${JSON.stringify(config)} on ${part}, moves ${JSON.stringify(moves)}`;
        // Every line after a zero move is the line after the press: the value, its percent, the
        // positions, the target and the callbacks heard are all as they were.
        moves.forEach((dx, i) => assert.equal(trace[i + 1], trace[0], `after move ${i + 1}: ${label}`));
        assert.deepEqual(snapshot(s), before, label);
        assert.deepEqual(s.events, finishOnly(s, before), label);
      }
    }
    // The value after a zero move, read before the release, as a literal: 5 at 45 %.
    const s = p.build(single);
    const after = s.gesture('s_single', [0]);
    assert.equal(lines(after)[1].split(' | ')[1], '5 at 45');
  });

  // Bug caught: the guard that clears at the press (pointerDown() leaving the "has moved" state
  // of an earlier drag armed): after a real drag, a press in place moves the handle again.
  // Also caught: the press position not taken at the press, so a move to the new press x reads
  // as movement.
  test(`#935 (jQuery ${jquery}): a press in place after a real drag, and a second press in place, leave the value`, (t) => {
    const s = page(t, jquery).build(Object.assign({ from: 5 }, HALF));
    s.gesture('s_single', [60]);
    const dragged = s.slider.result.from;
    assert.notEqual(dragged, 5, 'setup: the drag moved the handle');
    s.events.length = 0;
    const before = snapshot(s);
    s.gesture('s_single', []);
    assert.deepEqual(snapshot(s), before, 'a press in place after a drag');
    assert.deepEqual(s.events, finishOnly(s, before));
    s.events.length = 0;
    s.gesture('s_single', [0]);
    assert.deepEqual(snapshot(s), before, 'a second press in place, with a zero move');
    assert.deepEqual(s.events, finishOnly(s, before));
  });

  // Bug caught: 87015df moved the handle of each of these four sliders to the end of the track
  // on a press in place (17 -> 17.2, 10 -> 10.2, 4.1 -> 4.15, 8.5 -> 8.55; 2.6.1 holds 17, 4.1
  // and 8.5 and moves 10 only): a guard that works only on the half-step family, or a press in
  // place that settles to max.
  test(`#935 (jQuery ${jquery}): a press in place on the four sliders whose handle stood just under max leaves 17, 10, 4.1 and 8.5`, (t) => {
    const p = page(t, jquery);
    for (const [config, value] of [
      [{ min: 0.2, max: 17.2, step: 1, from: 17 }, 17],
      [{ min: 0.2, max: 10.2, step: 1, from: 10 }, 10],
      [{ min: -0.15, max: 4.15, step: 0.1, from: 4.1 }, 4.1],
      [{ min: -0.05, max: 8.55, step: 0.2, from: 8.5 }, 8.5]
    ]) {
      const s = p.build(config);
      const before = snapshot(s);
      assert.equal(before.result.from, value, `setup: ${JSON.stringify(config)}`);
      s.gesture('s_single', []);
      assert.deepEqual(snapshot(s), before, JSON.stringify(config));
      assert.deepEqual(s.events, finishOnly(s, before), JSON.stringify(config));
    }
  });

  // ---- side 2: a gesture with real movement is what it was --------------------------------------

  // Characterization (green on 87015df too). Bug caught: a movement tolerance (a move of fewer
  // than N px counts as no movement: `Math.abs(x - this.press_x) <= 1` in pointerMove()), or the
  // first real move skipped: +1 px takes 5 to 6 at 55 %, -1 px leaves 5 at 45 %, and the 17.2
  // row goes to the end of the track on any small move.
  test(`#935 (jQuery ${jquery}): a move of one pixel is still a drag and still snaps to a step`, (t) => {
    const p = page(t, jquery);
    const right = p.build(Object.assign({ from: 5 }, HALF));
    right.gesture('s_single', [1]);
    assert.equal(right.slider.result.from, 6);
    assert.equal(right.slider.result.from_percent, 55);
    assert.deepEqual(right.events.map((e) => e.type), ['dom change', 'dom input', 'onChange', 'onFinish']);
    const left = p.build(Object.assign({ from: 5 }, HALF));
    left.gesture('s_single', [-1]);
    assert.equal(left.slider.result.from, 5);
    assert.equal(left.slider.result.from_percent, 45);
    assert.deepEqual(left.events.map((e) => e.type), ['onFinish']);
    for (const dx of [1, -1, 3]) {
      const end = p.build({ min: 0.2, max: 17.2, step: 1, from: 17 });
      end.gesture('s_single', [dx]);
      assert.equal(end.slider.result.from, 17.2, `17 with a move of ${dx} px`);
    }
  });

  // Characterization (green on 87015df too). Bug caught: the "has moved" state kept per x
  // instead of per press (`this.pointer_moved = x !== this.press_x` in pointerMove(): a move
  // back to the press x counts as no movement again): today a move away and back ends on 6, and
  // it must, from either side.
  test(`#935 (jQuery ${jquery}): a move away from the press position and back still ends where a drag ends`, (t) => {
    const p = page(t, jquery);
    for (const moves of [[30, 0], [-30, 0], [30, 0, 0]]) {
      const s = p.build(Object.assign({ from: 5 }, HALF));
      s.gesture('s_single', moves);
      assert.equal(s.slider.result.from, 6, JSON.stringify(moves));
      assert.equal(s.slider.result.from_percent, 55, JSON.stringify(moves));
      assert.deepEqual(s.events.map((e) => e.type), ['dom change', 'dom input', 'onChange', 'onFinish'], JSON.stringify(moves));
    }
  });

  // ---- move events at the press position, then a real move -----------------------------------

  // Bug caught: leading move events at the press position changing the gesture that follows: the
  // x test removed from pointerMove() (`if (false) {` in place of `if (x === this.press_x) {`),
  // so a move at the press x calculates and arms the drag: the value changes at the move event
  // itself (5 goes to 6 at "after leading move 1"). Unstripped, 87015df's own [0, 7] ends 5;7 on
  // the coincident pair where its [7] ends 5;6 (asserted at the end). The oracle is the 87015df
  // replay of the gesture without its leading press-x moves, compared at every event from the
  // first real move on; the literal rows pin the end of each row.
  test(`#935 (jQuery ${jquery}): leading move events at the press position are ignored whatever follows (the oracle is 87015df without them)`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_935); });
    const rows = [
      [Object.assign({ from: 5 }, HALF), 's_single', 'single handle'],
      [Object.assign({ type: 'double', from: 2, to: 5, drag_interval: true }, HALF), 'bar', 'interval'],
      [Object.assign({ type: 'double', from: 5, to: 5 }, HALF), 's_to', 'coincident to']
    ];
    // [gesture, the same without its leading press-x moves, number of leading moves]
    const gestures = [[[0, 1], [1], 1], [[0, 7], [7], 1], [[0, -1], [-1], 1], [[0, 0, 30, 0], [30, 0], 2]];
    const ends = {};
    for (const [config, part, name] of rows) {
      for (const [moves, stripped, leading] of gestures) {
        const label = `${name} ${JSON.stringify(moves)}`;
        const got = lines(now.build(config).gesture(part, moves));
        const old = lines(before.build(config).gesture(part, stripped));
        // The leading moves change nothing: each line is the line after the press, which is the
        // 87015df line after the press.
        assert.equal(got[0], old[0], `${label}: after the press`);
        for (let i = 1; i <= leading; i++) assert.equal(got[i], got[0], `${label}: after leading move ${i}`);
        // From the first real move on, event by event.
        assert.deepEqual(got.slice(leading + 1), old.slice(1), label);
        ends[label] = got[got.length - 1].split(' | ')[0];
      }
    }
    t.diagnostic(JSON.stringify(ends));
    // The literal ends (the input after the release).
    assert.deepEqual(ends, LEADING_ENDS);
    // The coincident to handle: [0, 7] ends 5;6, where 87015df's own [0, 7] ends 5;7.
    const unstripped = before.build(rows[2][0]);
    unstripped.gesture('s_to', [0, 7]);
    assert.equal(unstripped.value(), '5;7', 'setup: 87015df lets the press-x move arm the pair');
  });

  // ---- touch ----------------------------------------------------------------------------------------

  // Bug caught: pointerDown() reading the press x from the mouse property only
  // (`this.press_x = e.pageX;`): a touch press then has press_x undefined, every touchmove at the
  // press position counts as movement and the handle moves to 6; touchstart/touchend without a
  // move must leave 5 and fire one onFinish like the mouse.
  test(`#935 (jQuery ${jquery}): a touch press in place leaves the value, with no move and with moves at the press position`, (t) => {
    const p = page(t, jquery);
    for (const [config, part, held] of [
      [Object.assign({ from: 5 }, HALF), 's_single', '5'],
      [Object.assign({ type: 'double', from: 2, to: 5, drag_interval: true }, HALF), 'bar', '2;5']
    ]) {
      for (const moves of [[], [0], [0, 0]]) {
        const s = p.build(config);
        const before = snapshot(s);
        s.gesture(part, moves, undefined, 'touch');
        const label = `${part} touch ${JSON.stringify(moves)}`;
        assert.equal(s.value(), held, label);
        assert.deepEqual(snapshot(s), before, label);
        assert.deepEqual(s.events, finishOnly(s, before), label);
      }
    }
  });

  // Characterization (green on 87015df too). Bug caught: a movement tolerance in pointerMove()
  // (`if (Math.abs(x - this.press_x) < 1)`): a touch moving half a pixel is still a drag, and 87015df
  // takes the half-step handle from 5 to 6 on it, as the oracle shows.
  test(`#935 (jQuery ${jquery}): a touch move of half a pixel is still a drag, as on 87015df`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_935); });
    const config = Object.assign({ from: 5 }, HALF);
    const got = now.build(config);
    const trace = lines(got.gesture('s_single', [0.5], undefined, 'touch'));
    const old = lines(before.build(config).gesture('s_single', [0.5], undefined, 'touch'));
    assert.deepEqual(trace, old);
    assert.equal(got.value(), '6');
    assert.deepEqual(got.events.map((e) => e.type), ['dom change', 'dom input', 'onChange', 'onFinish']);
  });

  // ---- a handle between two step positions on a slider with a whole min -----------------------------

  // Bug caught: the same force_redraw in pointerUp(), on a slider whose min is whole: the fix is
  // not about half-step mins only. On {min: 0, max: 10, step: 2} a handle on 5 stands between the
  // step positions 4 and 6, and 87015df took it to 6 (and the interval 3;7 to 4;8).
  test(`#935 (jQuery ${jquery}): a press in place holds a handle that stands between two step positions on a whole min (5 on step 2; the interval 3;7)`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_935); });
    for (const [config, part, held, moved] of [
      [{ min: 0, max: 10, step: 2, from: 5 }, 's_single', '5', '6'],
      [{ type: 'double', min: 0, max: 10, step: 2, from: 3, to: 7, drag_interval: true }, 'bar', '3;7', '4;8']
    ]) {
      const old = before.build(config);
      old.gesture(part, []);
      assert.equal(old.value(), moved, `setup: 87015df moves ${JSON.stringify(config)}`);
      const s = now.build(config);
      assert.equal(s.value(), held, 'setup: the slider holds it at the start');
      const was = snapshot(s);
      s.gesture(part, []);
      assert.equal(s.value(), held, JSON.stringify(config));
      assert.deepEqual(snapshot(s), was, JSON.stringify(config));
      assert.deepEqual(s.events, finishOnly(s, was), JSON.stringify(config));
    }
  });

  // ---- the first key after a press in place does not depend on the pixel pressed ---------------------

  // Bug caught: the branch `else if (!this.force_redraw && (target is single, from or to)) {
  // this.coords.p_gap = 0; }` in pointerUp() removed, or narrowed so that one of the three targets
  // drops out (each of the rows marked "offset" below dies when its target's clause is dropped:
  // s_single for "single", s_from and the from label for "from", s_to and the to label for "to").
  // A press in place leaves the pointer's offset inside the handle (p_gap) behind; moveByKey()
  // adds it to the synthesized pointer and calc() takes it off again, which leaves float noise, and
  // for a handle standing between two step positions the key lands exactly between two positions,
  // so the noise picks the side: the first key then depends on the pixel of the handle that was
  // pressed (on {min: 0, max: 10, step: 2, from: 5} the left key gave 4 on 10 pixels and 2 on 6).
  //
  // What the test pins: the result does not depend on the pixel pressed, and where a no-press
  // baseline exists it equals it. (That is not "keys act as with no press" in general: on a
  // coincident pair, {type: "double", from: 5, to: 5}, the right arrow gives 5;6 with no press and
  // 5;5 after a press on the from handle, on every version; see the coincident-pair test below.)
  // Baselines exist where a key with no press acts on the pressed handle: the single handle and
  // the from handle and label. The to handle, the to label and the interval have none (with no
  // press the keys act on the from handle); their literals are the end value 87015df gives after
  // the key. For the s_to row the test asserts that on the 87015df page at every pixel; 87015df
  // does not hold on that press (it moves 3;7 to 3;8 on all 16 pixels) and the key then reaches
  // the same 3;10 by another path, so only the end value after the key is shared.
  // Arithmetic of two literals: the to label row (to 5, left one step of 2) is 3, between the
  // steps 2 and 4, which rounds to 4 (the rule the baseline "5 left gives 4" of the single-handle
  // rows shows), so 1;4; the interval row moves 3;7 one step of 2 to the left, which is 1;5.
  // The step-2 and step-10 literals (3 right gives 6, 25 right gives 40) are today's key rounding
  // from a value between two step positions; a later change to the key path may alter them.
  const KEY_ROWS = [
      // offset: the single handle (target "single")
      [{ min: 0, max: 10, step: 2, from: 5 }, 's_single', LEFT, '4', 'offset'],
      [{ min: 0, max: 10, step: 2, from: 3 }, 's_single', RIGHT, '6', 'offset'],
      [{ min: 0, max: 100, step: 10, from: 25 }, 's_single', LEFT, '20', 'offset'],
      [{ min: 0, max: 100, step: 10, from: 25 }, 's_single', RIGHT, '40', 'offset'],
      // The to handle: the end value 3;10 is also what 87015df gives on all 16 pixels (asserted below).
      [{ type: 'double', min: 0, max: 10, step: 2, from: 3, to: 7 }, 's_to', RIGHT, '3;10', 'offset'],
      // The held-by-a-limit handle: 87015df itself depends on the pixel here; the line gives the no-press 4.
      [{ min: 0, max: 10, step: 2, from: 8, from_max: 5 }, 's_single', LEFT, '4', 'offset'],
      // offset: the from handle and the from label (target "from"), the to label (target "to")
      [{ type: 'double', min: 0, max: 10, step: 2, from: 5, to: 9 }, 's_from', LEFT, '4;9', 'offset'],
      [{ type: 'double', min: 0, max: 10, step: 2, from: 5, to: 9 }, 'from', LEFT, '4;9', 'offset'],
      [{ type: 'double', min: 0, max: 10, step: 2, from: 1, to: 5 }, 'to', LEFT, '1;4', 'offset'],
      // Characterization only (these never depended on the offset): the rounded min, the whole min
      // and the interval row. moveIntervalByKey() moves p_from_real and p_to_real by the step and
      // calls calc() with no target; it reads no p_gap, so the interval row was the same on every
      // pixel before the p_gap line too.
      [Object.assign({ from: 5 }, HALF), 's_single', LEFT, '4', 'characterization'],
      [Object.assign({ from: 5 }, HALF), 's_single', RIGHT, '6', 'characterization'],
      [Object.assign({ from: 5 }, WHOLE), 's_single', LEFT, '4', 'characterization'],
      [Object.assign({ from: 5 }, WHOLE), 's_single', RIGHT, '6', 'characterization'],
      [{ type: 'double', min: 0, max: 10, step: 2, from: 3, to: 7, drag_interval: true }, 'bar', LEFT, '1;5', 'characterization']
  ];
  for (const [config, part, key, expected, kind] of KEY_ROWS) {
    // One test per row, so that a failure names the row (and a mutant's report shows which rows it kills).
    test(`#935 (jQuery ${jquery}): the first arrow key after a press in place does not depend on the pixel pressed, and equals the no-press result where there is one: ${part} ${key === LEFT ? 'left' : 'right'} on ${JSON.stringify(config)} (${kind})`, (t) => {
      const p = page(t, jquery);
      const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_935); });
      // With no press the keys act on the from handle, so the to handle, the to label and the
      // interval rows have no such baseline.
      if (part !== 's_to' && part !== 'to' && part !== 'bar') {
        const none = p.build(config);
        none.press(key);
        assert.equal(none.value(), expected, `setup: key ${key} on ${JSON.stringify(config)} with no press`);
      }
      const centre = p.build(config).centre(part);
      // A handle is 16 stubbed pixels wide, a value label 40: run over the whole of the part.
      const labelPart = part === 'from' || part === 'to' || part === 'single';
      for (let x = centre - (labelPart ? 20 : 8); x < centre + (labelPart ? 20 : 8); x++) {
        const s = p.build(config);
        s.gesture(part, [], x);
        s.press(key);
        assert.equal(s.value(), expected, `${JSON.stringify(config)} pressed at ${x} (${x - centre} from the centre of ${part}), then key ${key}`);
        if (part === 's_to') {
          const old = before.build(config);
          old.gesture(part, [], x);
          old.press(key);
          assert.equal(old.value(), expected, `87015df at ${x}`);
        }
      }
    });
  }

  // ---- the shared value label, with no earlier action --------------------------------------------

  // Bug caught: the offset line not clearing p_gap for the target this press takes (a press on
  // the shared value label of a fresh slider runs pointerDown(null), which takes `from`): 522b5b4
  // gave 0;7 here, the left key after a press 5 px right of the label's centre. With no press the left key gives 2;7 (the key acts on the
  // from handle: 3 less a step is 1, which the step rounding takes to 2).
  test(`#935 (jQuery ${jquery}): a press in place on the shared value label of a double slider, then the left arrow, gives the no-press 2;7`, (t) => {
    const p = page(t, jquery);
    const config = { type: 'double', min: 0, max: 10, step: 2, from: 3, to: 7 };
    const none = p.build(config);
    none.press(LEFT);
    assert.equal(none.value(), '2;7', 'setup: the no-press result');
    const s = p.build(config);
    s.gesture('single', [], s.centre('bar') + 5);
    s.press(LEFT);
    assert.equal(s.value(), '2;7');
  });

  // ---- a track click, then a press in place on the shared label --------------------------------

  // Bug caught: the offset line clearing the track click's offset. After a click on the track of a
  // drag_interval slider the target is both_one, and the shared value label's pointerDown(null)
  // keeps it; changeLevel() has no case for both_one, so p_gap is still the click's p_handle / 2,
  // which calc()'s both_one branch needs. With `this.target === "both_one"` added to the line's
  // target list (or the line back to the unconditional `else`), a press in place on the label
  // zeroes it and the next drag of the shared label ends one step off (50;100 becomes 100;150).
  // The oracle is the 87015df page running the same sequence, for the sequences where 87015df
  // holds on the press in place; the literal row is the one measured on 87015df and 522b5b4.
  test(`#935 (jQuery ${jquery}): a track click, a press in place on the shared label and a drag of it end where they end on 87015df`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_935); });
    const sliders = [
      { type: 'double', drag_interval: true, min: 0, max: 1000, step: 50, from: 400, to: 450 },
      { type: 'double', drag_interval: true, min: 0, max: 20, step: 1, from: 4, to: 5 },
      { type: 'double', drag_interval: true, min: 0, max: 10, step: 1, from: 4, to: 5 }
    ];
    let compared = 0;
    let held = 0;
    for (const config of sliders) {
      for (const clickX of [60, 150, 300, 450, 540]) {
        for (const drag of [7, -7, 30, -30]) {
          const run = (p) => {
            const s = p.build(config);
            s.click(clickX);
            const clicked = s.value();
            s.gesture('single', [], s.centre('bar'));
            const pressed = s.value();
            s.gesture('single', [drag], s.centre('bar'));
            return { clicked, pressed, end: s.value() };
          };
          const a = run(before);
          const b = run(now);
          compared++;
          assert.equal(b.pressed, b.clicked, `the press in place changed ${JSON.stringify(config)} click ${clickX}`);
          if (a.pressed === a.clicked) {
            held++;
            assert.equal(b.end, a.end, `${JSON.stringify(config)} click ${clickX} drag ${drag}: 87015df ${a.end}`);
          }
        }
      }
    }
    assert.equal(compared, 60);
    assert.ok(held >= 50, `only ${held} sequences where 87015df holds on the press`);
    // The literal row: click at 60, press the shared label, drag it 7 px.
    const s = now.build(sliders[0]);
    s.click(60);
    s.gesture('single', [], s.centre('bar'));
    s.gesture('single', [7], s.centre('bar'));
    assert.equal(s.value(), '50;100');
  });

  // ---- a track click during a held press ---------------------------------------------------------

  // Bug caught: the offset line, without its `!this.force_redraw &&` clause, zeroing the offset of
  // a track click that is still waiting to be drawn at the release (a second finger, a lost
  // mouseup, synchronous scripted events): the release's own updateScene() then calculates the
  // click with offset 0, half a handle off ({min: 0, max: 200, step: 10, from: 0}, the value
  // label pressed, a click at 314 during the hold: 87015df gives 100, the unguarded line 110).
  // The oracle is the 87015df page for the same sequence where it holds on the press; the literals
  // are the values it gives.
  test(`#935 (jQuery ${jquery}): a track click during a held press in place ends where it ends on 87015df`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_935); });
    const single = { min: 0, max: 200, step: 10, from: 0 };
    const pair = { type: 'double', min: 0, max: 200, step: 10, from: 20, to: 60 };
    const rows = [
      [single, 'single', 314, '100'],
      [single, 's_single', 314, '100'],
      [single, 'single', 150, '50'],
      [pair, 's_to', 400, '20;130']
    ];
    for (const [config, part, clickX, literal] of rows) {
      const run = (p) => {
        const s = p.build(config);
        const start = s.value();
        s.gesture(part, [], undefined, undefined, () => s.click(clickX, false));
        s.tick();
        return { start, end: s.value() };
      };
      const a = run(before);
      const b = run(now);
      assert.equal(b.end, a.end, `${JSON.stringify(config)} on ${part}, click ${clickX}: 87015df ${a.end}`);
      assert.equal(b.end, literal, `${JSON.stringify(config)} on ${part}, click ${clickX}`);
    }
  });

  // ---- a press at a fractional pixel -------------------------------------------------------------

  // Bug caught: pointerDown() rounding the press x (`this.press_x = Math.round(x);`): a touch
  // reports fractional pixels (and so does a mouse on a scaled page), the move event that repeats
  // the position then differs from the rounded press x and counts as movement: 5 goes to 6.
  test(`#935 (jQuery ${jquery}): a press at a fractional pixel, mouse and touch, with no move or a move to the same position, leaves 5`, (t) => {
    const p = page(t, jquery);
    for (const kind of [undefined, 'touch']) {
      for (const moves of [[], [0]]) {
        const s = p.build(Object.assign({ from: 5 }, HALF));
        const before = snapshot(s);
        s.gesture('s_single', moves, s.centre('s_single') + 0.4, kind);
        const label = `${kind || 'mouse'} ${JSON.stringify(moves)}`;
        assert.equal(s.value(), '5', label);
        assert.deepEqual(snapshot(s), before, label);
        assert.deepEqual(s.events, finishOnly(s, before), label);
      }
    }
  });

  // ---- a drag to a limit between two steps ---------------------------------------------------------

  // Bug caught: a release that skips its redraw after a drag (`if (false) { this.force_redraw =
  // true; }` in pointerUp()): the last move can leave the handle drawn short of the limit while
  // the result already reports it. The gesture is the same at every event as on 87015df, and the
  // drawn `left` is the position the reported percent puts the handle at.
  test(`#935 (jQuery ${jquery}): a drag to a limit between two steps is the same at every event as on 87015df and ends drawn where its percent says`, (t) => {
    const now = page(t, jquery);
    const before = page(t, jquery, (proto) => { Object.assign(proto, BEFORE_935); });
    let compared = 0;
    for (const [config, part] of LIMITS) {
      for (const moves of LIMIT_GESTURES) {
        const a = before.build(config).gesture(part, moves);
        const s = now.build(config);
        const b = s.gesture(part, moves);
        assert.deepEqual(b, a, `${JSON.stringify(config)} ${JSON.stringify(moves)}`);
        const key = part === 's_to' ? 's_to' : 's_single';
        const percent = part === 's_to' ? s.slider.result.to_percent : s.slider.result.from_percent;
        const drawn = parseFloat(s.slider.$cache[key][0].style.left);
        const handleWidth = HANDLE / 600 * 100; // the 16 px handle on the 600 px track, in percent
        const expected = percent * (100 - handleWidth) / 100;
        assert.ok(Math.abs(drawn - expected) < 1e-6, `${JSON.stringify(config)} ${JSON.stringify(moves)}: drawn at ${drawn} %, its percent ${percent} puts it at ${expected} %`);
        compared++;
      }
    }
    assert.equal(compared, LIMITS.length * LIMIT_GESTURES.length);
  });

  // ---- keys after a press in place ---------------------------------------------------------------

  // Bug caught: the press in place clearing the target (or leaving a pointer position that
  // moveByKey() reads): the arrow keys then do not move the pressed handle, or move it from
  // somewhere else than update({}) would.
  test(`#935 (jQuery ${jquery}): arrow keys after a press in place go where they go after update({}) on the same slider`, (t) => {
    const p = page(t, jquery);
    for (const [config, part] of [
      [Object.assign({ from: 5 }, HALF), 's_single'],
      [Object.assign({ from: 5 }, WHOLE), 's_single'],
      [Object.assign({ type: 'double', from: 2, to: 5 }, HALF), 's_from'],
      [{ min: 0, max: 10, step: 2, from: 5 }, 's_single'],
      [{ min: 0, max: 100, step: 10, from: 25 }, 's_single']
    ]) {
      const keyed = [RIGHT, RIGHT, LEFT, LEFT, LEFT];
      const a = p.build(config);
      a.gesture(part, []);
      const after = [];
      for (const key of keyed) { a.press(key); after.push(`${a.value()} ${a.slider.result.from_percent};${a.slider.result.to_percent}`); }
      const b = p.build(config);
      b.update({});
      const expected = [];
      for (const key of keyed) { b.press(key); expected.push(`${b.value()} ${b.slider.result.from_percent};${b.slider.result.to_percent}`); }
      assert.deepEqual(after, expected, `${JSON.stringify(config)} pressed on ${part}`);
      assert.notEqual(after[0], after[1], 'setup: the keys move the slider');
      // Literal, for the half-step handle, so the expected sequence does not come from the same
      // build: from 5 the right arrow goes to 6 and 7, the left arrow back to 6, 5 and 4.
      if (config.min === 0.5 && config.type !== 'double') {
        assert.deepEqual(after, ['6 55;100', '7 65;100', '6 55;100', '5 45;100', '4 35;100']);
      }
    }
    // The to handle: moveByKey() acts on the handle the press chose.
    const a = p.build(Object.assign({ type: 'double', from: 2, to: 5 }, HALF));
    a.gesture('s_to', []);
    a.press(RIGHT);
    assert.equal(a.slider.result.from, 2, 'the from handle stays');
    assert.ok(a.slider.result.to > 5, 'the to handle moves');
    assert.equal(a.slider.target, 'to');
  });

  // Bug caught: the skipped recompute replayed later with a stale pointer target: a resize, an
  // update({}) and the idle tick after a press in place move the handle to 6 (the target is
  // "single" after the press; every later forced redraw must be one that resets it to "base").
  test(`#935 (jQuery ${jquery}): the value survives the redraws that come after a press in place: a resize, update({}), reset(), the idle tick and a second press`, (t) => {
    const p = page(t, jquery);
    for (const config of [Object.assign({ from: 5 }, HALF), Object.assign({ type: 'double', from: 2, to: 5 }, HALF)]) {
      const s = p.build(config);
      const start = s.value();
      s.gesture(config.type === 'double' ? 's_to' : 's_single', []);
      assert.ok(s.slider.target, 'setup: the press leaves a pointer target, the case the redraws must survive');
      s.tick();
      s.tick();
      s.resize(450);
      assert.equal(s.value(), start, 'after a resize');
      s.resize(600);
      s.update({});
      assert.equal(s.value(), start, 'after update({})');
      s.gesture(config.type === 'double' ? 's_to' : 's_single', []);
      assert.equal(s.value(), start, 'after a second press');
      s.slider.reset();
      s.tick();
      assert.equal(s.value(), start, 'after reset()');
    }
  });
}

// ---- a sweep of sliders: a press in place changes nothing -------------------------------------

// sweep() and family() below are copies of the generators of the same name in
// max-reachable.test.mjs (the #938 pools), kept in step with them by hand: that file runs its
// tests when imported, so it cannot export them.
const MINS = [0, 1, 0.5, 0.05, 10, -1, -0.5, -0.05, -10, -2.5];
const WIDTHS = [3.3, 3.4, 3.25, 4.3, 10.5, 0.7, 1.1, 28.5, 2.8, 7.7, 1.7, 201];
const STEPS = [1, 0.5, 0.1, 0.2, 2.5];

/** The sweep of the max-reachable test: min, max and step for every min, width and step above. */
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

/** The 2.6.1 release notes' kind of slider: a negative min with more decimals than a fractional step. */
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
 * A min half a step off the whole numbers, for the steps 1, 0.5, 0.2 and 0.1, several step counts
 * and whole parts (negative included): min = whole + step / 2. Step 2 is left out: its mins are
 * whole numbers, which the named rows of the whole-min family cover.
 */
function halfStepMins() {
  const list = [];
  for (const step of [1, 0.5, 0.2, 0.1]) {
    for (const whole of [-3, -1, 0, 2]) {
      for (const n of [3, 7, 10, 25]) {
        const min = +(whole + step / 2).toFixed(3);
        list.push({ min, max: +(min + n * step).toFixed(3), step });
      }
    }
  }
  return list;
}

/** The sliders the issue and the max-reachable test name. */
const NAMED = [
  HALF, WHOLE,
  { min: 0.2, max: 17.2, step: 1 },
  { min: 0.2, max: 10.2, step: 1 },
  { min: -0.15, max: 4.15, step: 0.1 },
  { min: -0.05, max: 8.55, step: 0.2 },
  { min: 0, max: 3.3, step: 1 },
  { min: -0.05, max: 200.95, step: 0.5 },
  // Whole mins with a step of 2: a start value of 5 or 3 stands between two step positions.
  { min: 0, max: 10, step: 2 },
  { min: 1, max: 21, step: 2 },
  // The family of the release notes with a step of 0.25.
  { min: -0.395, max: 4.605, step: 0.25 }
];

/** A list of sliders without repeats. */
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
 * Start values for a slider: the first, the middle and the last two step positions, the value
 * between two of them (nothing a drag ever reports), the value the end of the track reports, max
 * and min. Read from a slider built on the page.
 */
function starts(p, config) {
  const probe = p.build(config);
  const slider = probe.slider;
  const pStep = slider.coords.p_step;
  const n = Math.floor(100 / pStep);
  const at = (k) => slider.convertToValue(slider.calcWithStep(Math.min(100, k * pStep)));
  const list = [];
  const add = (v) => { if (typeof v === 'number' && isFinite(v) && v >= config.min && v <= config.max && list.indexOf(v) === -1) list.push(v); };
  for (const k of [1, Math.floor(n / 2), n - 1, n]) add(at(k));
  add(+((at(Math.floor(n / 2)) + at(Math.floor(n / 2) + 1)) / 2).toFixed(6));
  add(+((at(n) + config.max) / 2).toFixed(6));
  add(at(n + 1));
  add(config.max);
  add(config.min);
  return list;
}

/**
 * The start value just under `value` in `list` (config.min when none is): the from end of an
 * interval press, so that the interval has neither end on min (an end on min is always a step
 * position, and an interval press whose ends both stand on step positions cannot move).
 */
function under(list, value, min) {
  let best = min;
  for (const v of list) if (v < value && v > best) best = v;
  return best;
}

/**
 * The settings a press can be made on, for one start value: [config, part] pairs. `low` is the
 * from end of the interval press (see under()).
 */
function presses(config, value, low) {
  const other = config.max;
  return [
    [Object.assign({ from: value }, config), 's_single'],
    [Object.assign({ from: value }, config), 'single'],
    [Object.assign({ type: 'double', from: config.min, to: value }, config), 's_to'],
    [Object.assign({ type: 'double', from: value, to: other }, config), 's_from'],
    [Object.assign({ type: 'double', from: value, to: value }, config), 's_to'],
    [Object.assign({ type: 'double', from: low === undefined ? config.min : low, to: value, drag_interval: true }, config), 'bar'],
    [Object.assign({ type: 'double', from: value, to: other }, config), 'from'],
    [Object.assign({ type: 'double', from: config.min, to: value }, config), 'to']
  ];
}

/** The pointer target a press leaves, by the part pressed. */
const TARGET = { s_single: 'single', single: 'single', s_from: 'from', s_to: 'to', from: 'from', to: 'to', bar: 'both' };

// Every slider of the pools, with start values on step positions, between them, on the value the
// end of the track reports, on max and on min, single and double (each handle, the value label,
// the bar and a coincident pair): a press in place leaves the snapshot as it was, fires one
// onFinish, and leaves the pointer target the press set (so the keys still move the pressed
// handle). This is the thick matrix (every start value, every pressable part) on the named
// sliders, the half-step mins of halfStepMins(), every sixth slider of sweep() and every
// thirtieth of family(); the next test runs a thinner matrix on every slider of the two big pools.
// The interval press has its from end under the start value (under()), so neither end stands on
// min. Bug caught: the same unconditional force_redraw in pointerUp(), for any part (kept for the
// interval only, `if (this.pointer_moved || this.target === "both") {`, it fails here too). The
// 87015df page replays every press on the bar and every fifth press otherwise (5 is coprime with
// the 8 parts a start value is pressed on, so every part is in the replayed set) to count those
// it moves, so the sweep cannot go blind to the bug.
test('#935: a press in place changes nothing on the named sliders, the half-step mins and a sample of the pools', (t) => {
  const now = page(t, '3.7.1');
  const before = page(t, '3.7.1', (proto) => { Object.assign(proto, BEFORE_935); });
  const pool = unique(NAMED.concat(halfStepMins(), sweep().filter((c, i) => i % 6 === 0), family().filter((c, i) => i % 30 === 0)));
  const failures = [];
  let pressed = 0;
  let replayed = 0;
  let wouldMove = 0;
  let barReplayed = 0;
  let barWouldMove = 0;
  const partReplayed = {};
  const partWouldMove = {};
  let halfStep = 0;
  let nearMax = 0;
  let doubles = 0;
  let bars = 0;
  const halfSet = new Set(halfStepMins().map((c) => `${c.min}|${c.max}|${c.step}`));
  for (const base of pool) {
    const list = starts(now, base);
    for (const value of list) {
      for (const [config, part] of presses(base, value, under(list, value, base.min))) {
        const s = now.build(config);
        const was = snapshot(s);
        s.gesture(part, []);
        pressed++;
        if (config.type === 'double') doubles++;
        if (part === 'bar') bars++;
        if (halfSet.has(`${base.min}|${base.max}|${base.step}`)) halfStep++;
        if (config.from >= base.max - base.step) nearMax++;
        if (part === 'bar' || pressed % 5 === 0) {
          const m = before.build(config);
          m.gesture(part, []);
          const moves = JSON.stringify(snapshot(m)) !== JSON.stringify(was);
          replayed++;
          partReplayed[part] = (partReplayed[part] || 0) + 1;
          if (moves) { wouldMove++; partWouldMove[part] = (partWouldMove[part] || 0) + 1; }
          if (part === 'bar') { barReplayed++; if (moves) barWouldMove++; }
        }
        const bad = [];
        if (JSON.stringify(snapshot(s)) !== JSON.stringify(was)) bad.push('changed: ' + JSON.stringify(snapshot(s)) + ' was ' + JSON.stringify(was));
        if (JSON.stringify(s.events) !== JSON.stringify(finishOnly(s, was))) bad.push('events: ' + JSON.stringify(s.events));
        const target = TARGET[part];
        if (s.slider.target !== target) bad.push(`target ${s.slider.target}, expected ${target}`);
        if (bad.length) failures.push(`${JSON.stringify(config)} on ${part}: ${bad.join('; ')}`);
      }
    }
  }
  t.diagnostic(`${pool.length} sliders, ${pressed} presses (${doubles} on double sliders, ${bars} on the bar, ${halfStep} on half-step mins, ${nearMax} from within a step of max), ${wouldMove} of ${replayed} replayed presses that 87015df moves (${barWouldMove} of ${barReplayed} on the bar), replayed by part ${JSON.stringify(partReplayed)}, moved on 87015df by part ${JSON.stringify(partWouldMove)}, ${failures.length} failed`);
  // The floors keep the sweep from going empty.
  assert.ok(Object.keys(TARGET).every((part) => partReplayed[part] > 0), `parts replayed: ${JSON.stringify(partReplayed)}`);
  assert.ok(Object.keys(TARGET).every((part) => partWouldMove[part] > 0), `parts with a press that 87015df moves: ${JSON.stringify(partWouldMove)}`);
  assert.ok(pool.length >= 190, `only ${pool.length} sliders`);
  assert.ok(pressed >= 10500, `only ${pressed} presses`);
  assert.ok(wouldMove >= 420, `only ${wouldMove} replayed presses that 87015df moves`);
  assert.ok(barWouldMove >= 100, `only ${barWouldMove} interval presses that 87015df moves`);
  assert.ok(halfStep >= 2900, `only ${halfStep} presses on half-step mins`);
  assert.ok(bars >= 1300, `only ${bars} presses on the bar`);
  assert.ok(nearMax >= 2300, `only ${nearMax} presses from within a step of max`);
  assert.deepEqual(failures.slice(0, 3), [], `${failures.length} presses changed something`);
});

// Every distinct slider of sweep() and family() (the two pools of the #938 tests: 560 and 1,408
// sliders, 1,956 without the repeats the two share): a press
// in place on the handle at the last step position and at a value between two step positions, and
// on the bar of a drag_interval pair at the same two values, changes nothing. The thick matrix
// above is too slow for all of them, so this one takes two start values and two parts a slider
// (the single handle and the bar).
// Bug caught: the same unconditional force_redraw in pointerUp(), on any slider of the pools.
test('#935: a press in place changes nothing on every slider of the sweep and the family (a thin matrix of two values and two parts)', (t) => {
  const now = page(t, '3.7.1');
  const pool = unique(sweep().concat(family()));
  const failures = [];
  const before = page(t, '3.7.1', (proto) => { Object.assign(proto, BEFORE_935); });
  let pressed = 0;
  let moved = 0;
  let barReplayed = 0;
  let barWouldMove = 0;
  for (const base of pool) {
    const list = starts(now, base);
    // The last step position and the between value after it (the 4th and the 6th entries when
    // they exist; the last entries otherwise).
    const values = [list[Math.min(3, list.length - 1)], list[Math.min(5, list.length - 1)]];
    for (const value of values.filter((v, i) => values.indexOf(v) === i)) {
      const both = presses(base, value, under(list, value, base.min));
      for (const [config, part] of [both[0], both[5]]) {
        const s = now.build(config);
        const was = snapshot(s);
        s.gesture(part, []);
        pressed++;
        if (part === 'bar') {
          const m = before.build(config);
          m.gesture(part, []);
          barReplayed++;
          if (JSON.stringify(snapshot(m)) !== JSON.stringify(was)) barWouldMove++;
        }
        if (JSON.stringify(snapshot(s)) !== JSON.stringify(was)) moved++;
        if (JSON.stringify(s.events) !== JSON.stringify(finishOnly(s, was))) {
          failures.push(`${JSON.stringify(config)} on ${part}: events ${JSON.stringify(s.events)}`);
        }
      }
    }
  }
  t.diagnostic(`${pool.length} sliders, ${pressed} presses, ${moved} that changed something, ${barWouldMove} of ${barReplayed} interval presses that 87015df moves`);
  assert.ok(barWouldMove >= 100, `only ${barWouldMove} interval presses that 87015df moves`);
  assert.ok(pool.length >= 1900, `only ${pool.length} sliders`);
  assert.ok(pressed >= 7000, `only ${pressed} presses`);
  assert.equal(moved, 0, 'presses that changed a value, an input or a position');
  assert.deepEqual(failures.slice(0, 3), [], `${failures.length} presses fired other callbacks than one onFinish`);
});

// A coincident pair pressed on the from handle, released in place, then the arrow keys: the same
// values as on 87015df. (The press leaves the target on "from", so the right arrow has nothing
// to move, where update({}) followed by a key press lets #507's resolution pick "to"; that is
// the case in which "the target as it was" and "as after update({})" differ, and the target is
// what the contract keeps.) Bug caught: the press in place clearing the target, or arming the
// keyboard resolution, which changes the key presses after it.
test('#935: after a press in place on the from handle of a coincident pair the arrow keys do what they did on 87015df', (t) => {
  const now = page(t, '3.7.1');
  const before = page(t, '3.7.1', (proto) => { Object.assign(proto, BEFORE_935); });
  const config = Object.assign({ type: 'double', from: 5, to: 5 }, HALF);
  const keys = (p) => {
    const s = p.build(config);
    s.gesture('s_from', []);
    const out = [`after the press: ${s.value()}`];
    for (const key of [RIGHT, RIGHT, LEFT, LEFT, LEFT]) { s.press(key); out.push(`${key}: ${s.value()}`); }
    return out;
  };
  const was = keys(before);
  assert.deepEqual(keys(now), was);
  assert.equal(was[0], 'after the press: 5;5', 'setup: 87015df already leaves 5;5 on this press');
  assert.deepEqual(was.slice(1), ['39: 5;5', '39: 5;5', '37: 4;5', '37: 3;5', '37: 2;5'], 'setup: the keys act on the from handle');
});

// ---- side 2 against 87015df: every event of a gesture with movement -------------------------

/** The gestures replayed on both pages: moves in pixels from the press position, each ends with the release. */
const GESTURES = [
  [1], [-1], [7], [-7], [30, 0], [-30, 0], [7, -7], [3, 3, -3, -3], [2000], [-2000], [2000, -2000], [-2000, 2000]
];

// Characterization (the whole test is green on 87015df by construction: it compares the plugin
// with it). Every gesture whose first move event leaves the press position gives the same line at
// every event (values, percents, input, inline positions, target, callbacks and DOM events heard
// so far) as the 87015df functions, on every pressable part (the handles, the value labels
// (single, from, to), the interval and a coincident pair). Bug caught: any change to what a real
// drag does: a movement tolerance; the first real move not calculated (a drag that starts one
// event late); the "has moved" state not set by a real move; a release that skips its redraw
// after a drag. (The limit sliders, where that last one shows in the drawn position, have a test
// of their own per jQuery build above.)
test('#935: a gesture whose first move leaves the press position is the same at every event as on 87015df (a pool of sliders, every pressable part)', (t) => {
  const now = page(t, '3.7.1');
  const before = page(t, '3.7.1', (proto) => { Object.assign(proto, BEFORE_935); });
  const pool = unique(NAMED.concat(halfStepMins().filter((c, i) => i % 4 === 0), sweep().filter((c, i) => i % 40 === 0), family().filter((c, i) => i % 120 === 0)));
  const differences = [];
  let gestures = 0;
  let events = 0;
  let moved = 0;
  let onChange = 0;
  const steps = {};
  for (const base of pool) {
    steps[base.step] = (steps[base.step] || 0) + 1;
    const list = starts(now, base);
    const values = list.filter((v, i) => i % 3 === 0);
    for (const value of values) {
      for (const [config, part] of presses(base, value, under(list, value, base.min))) {
        for (const moves of GESTURES) {
          const a = before.build(config).gesture(part, moves);
          const b = now.build(config).gesture(part, moves);
          gestures++;
          events += b.length;
          if (b[b.length - 1].indexOf('onChange') >= 0) onChange++;
          if (a.join('\n') !== b.join('\n')) {
            const i = a.findIndex((x, k) => x !== b[k]);
            differences.push(`${JSON.stringify(config)} on ${part} moves ${JSON.stringify(moves)}\n  87015df: ${a[i]}\n  now:     ${b[i]}`);
          } else if (a[0].split(' | ')[0].replace('down: ', '') !== a[a.length - 1].split(' | ')[0].replace('up: ', '')) {
            moved++;
          }
        }
      }
    }
  }
  t.diagnostic(`${pool.length} sliders (by step ${JSON.stringify(steps)}), ${gestures} gestures, ${events} events compared, ${moved} gestures that change the value, ${onChange} that fire onChange, ${differences.length} differ`);
  assert.ok(pool.length >= 50, `only ${pool.length} sliders`);
  assert.ok(steps[2] >= 2 && steps[0.25] >= 2, `steps of 2 and 0.25 in the pool: ${JSON.stringify(steps)}`);
  assert.ok(gestures >= 10700, `only ${gestures} gestures`);
  assert.ok(moved >= 4090, `only ${moved} gestures that move the value`);
  assert.ok(onChange >= 5460, `only ${onChange} gestures with an onChange`);
  assert.deepEqual(differences.slice(0, 3), [], `${differences.length} gestures differ`);
});
