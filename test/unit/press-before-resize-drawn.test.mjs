import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #973: the slider notices a new container width on its next redraw (up to 300 ms later). A press
// on a handle, a value label or the interval in that gap could not drag: pointerDown() put its
// target on the slider, and its own draw then found the new width, settled the resize and cleared
// the target, so no move reached a handle ({min: 0, max: 100, from: 30} stayed 30 for the whole
// drag, with one onFinish). A slider built in a hidden container and pressed before its first draw
// had the same defect. A drawn slider that was hidden and shown again at its old width took the
// press with a track width of 0, and jumped at the first move.
//
// The fix: such a press draws the slider at its present width first, as it draws a pending click on
// the track (#968), and then behaves like any press.
//
// The reference is the same gesture with a late press (the resize was drawn first), plus literals:
// moving the pointer by 20 % of the handle's travel moves the value by 20 % of the range.
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth and $.fn.offset, as in
// press-before-click-drawn.test.mjs: 20 px handles, 40 px labels. The press goes to where the
// pressed part is DRAWN at that moment, read from its own style (in percent of the track), which
// after an undrawn resize is not the place the redraw gives it.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const RIGHT = 39;
const HANDLE = 20;
const LABEL = 40;

const SINGLE = { min: 0, max: 100, from: 30 };
const DOUBLE = { type: 'double', min: 0, max: 100, from: 20, to: 50 };
const INTERVAL = { ...DOUBLE, drag_interval: true };
/** The two value labels are merged into one on a 400 px and on a 600 px track. */
const MERGED = { type: 'double', min: 0, max: 100, from: 40, to: 42 };
const COINCIDENT = { type: 'double', min: 0, max: 100, from: 50, to: 50 };
/**
 * The start value sits off the step scale, and every width change settles it once more: built at
 * 600 px it reads -0.4, the resize takes it to -0.3. So this resize fires the DOM change event.
 */
const SETTLES = { min: -1.15, max: -0.15, step: 0.9, from: -0.75 };

/** One jsdom page per jQuery build with the layout stub. */
function page(t, jquery) {
  const dom = new JSDOM('<!doctype html><html><body><div id="wrap"></div></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  let track = 600;
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  const $ = window.jQuery;
  $.fn.outerWidth = function () {
    const el = this[0];
    if (!el) return null;
    const cls = ' ' + (el.className || '') + ' ';
    if (cls === ' irs ') return track;
    if (cls.indexOf(' irs-handle ') >= 0) return HANDLE;
    return LABEL;
  };
  $.fn.offset = function () { return { left: 0, top: 0 }; };
  let current = null;
  t.after(() => { if (current && current.input) current.destroy(); window.close(); });
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');

  /**
   * Builds a slider at `width` on a fresh input (the previous one is destroyed) and clears the
   * event log. `onChangeEvent`, when given, is called with the slider by the first DOM change.
   */
  function build(options, width, onChangeEvent) {
    if (current && current.input) current.destroy();
    track = width;
    const wrap = window.document.getElementById('wrap');
    wrap.innerHTML = '';
    const input = window.document.createElement('input');
    wrap.appendChild(input);
    const heard = [];
    const record = (type) => (r) => { heard.push(`${type} ${r.from};${r.to}`); };
    $(input).ionRangeSlider({
      ...options, onChange: record('onChange'), onFinish: record('onFinish'), onUpdate: record('onUpdate')
    });
    const slider = $.data(input, 'ionRangeSlider');
    current = slider;
    let hook = onChangeEvent;
    $(input).on('change input', (e) => {
      heard.push(`dom ${e.type}`);
      if (e.type === 'change' && hook) { const run = hook; hook = null; run(slider); }
    });

    const pointer = (kind, type, pageX) => (kind === 'touch'
      ? $.Event({ down: 'touchstart', move: 'touchmove', up: 'touchend' }[type],
        { originalEvent: { touches: [{ pageX }], preventDefault() {} } })
      : $.Event({ down: 'mousedown', move: 'mousemove', up: 'mouseup' }[type], { pageX }));

    return {
      slider,
      heard,
      value: () => input.value,
      /** The container's width changes; nothing is drawn until the next tick. */
      resize: (px) => { track = px; },
      /** The redraw (the idle timer or the animation frame). */
      tick: () => slider.drawHandles(),
      /** A mousedown on the track at `x`, left undrawn. */
      click: (x) => { slider.$cache.line.trigger(pointer('mouse', 'down', x)); },
      /** An arrow key on the focused track, left undrawn. */
      key: (which) => {
        slider.$cache.line.trigger('focus');
        slider.$cache.line.trigger($.Event('keydown', { which }));
      },
      /** The pixel at the centre of `part` as it is drawn now (an element never drawn is at 0). */
      drawnAt: (part) => {
        const style = slider.$cache[part][0].style;
        const left = (parseFloat(style.left) || 0) / 100 * track;
        const width = part === 'bar' ? (parseFloat(style.width) || 0) / 100 * track : part.startsWith('s_') ? HANDLE : LABEL;
        return Math.round(left + width / 2);
      },
      /** One pointer event each, nothing drawn after it: a press on `part`, a move, the release. */
      down: (part, x, kind) => { slider.$cache[part].trigger(pointer(kind, 'down', x)); },
      move: (x, kind) => { slider.$cache.body.trigger(pointer(kind, 'move', x)); },
      up: (kind) => { slider.$cache.win.trigger(pointer(kind, 'up')); },
      /** What the slider knows of its track and what waits for the redraw. */
      state: () => ({ target: slider.target, w_rs: slider.coords.w_rs, w_rs_old: slider.coords.w_rs_old }),
      /**
       * A press on `part` at `x`, one move per entry of `moves` (pixels from the press), the
       * release; every move and the release are followed by a redraw. Returns the input after the
       * press, after each move and after the release.
       */
      gesture: (part, moves, x, kind) => {
        const trace = [];
        slider.$cache[part].trigger(pointer(kind, 'down', x));
        trace.push(input.value);
        for (const dx of moves) {
          slider.$cache.body.trigger(pointer(kind, 'move', x + dx));
          slider.drawHandles();
          trace.push(input.value);
        }
        slider.$cache.win.trigger(pointer(kind, 'up'));
        slider.drawHandles();
        trace.push(input.value);
        return trace;
      }
    };
  }
  return { build, window, $ };
}

/**
 * A slider built at `from` px whose container becomes `to` px wide, then a press on `part`, the
 * moves and the release. The press comes before the redraw, or after it with `late`. `before` runs
 * right before the resize. Returns the slider's state right before the press, the trace, and what was
 * heard since the build.
 */
function run(p, config, { from = 600, to = 400, part, moves, kind, before, late = false }) {
  const s = p.build(config, from);
  if (before) before(s);
  s.resize(to);
  if (late) s.tick();
  const x = s.drawnAt(part);
  const state = s.state();
  const trace = s.gesture(part, moves, x, kind);
  return { state, trace, heard: s.heard, armed: s.slider.is_active || s.slider.dragging };
}

/** The gesture with the early press and with the late one, compared; returns the early one. */
function same(p, config, row, name) {
  const late = run(p, config, { ...row, late: true });
  const early = run(p, config, row);
  assert.deepEqual(early.trace, late.trace, `${name}: the input at every step, as after the redraw`);
  assert.deepEqual(early.heard, late.heard, `${name}: the callbacks, as after the redraw`);
  assert.equal(early.armed, false, `${name}: nothing is left held`);
  return early;
}

/** 20 % of the handle's travel on a track of `px`. */
const fifth = (px) => (px - HANDLE) / 5;

// [name, config, part, the input after the press and a 1 px move, after a move of 20 %]
const PARTS = [
  ['the handle', SINGLE, 's_single', '30', '50'],
  ['the value label', SINGLE, 'single', '30', '50'],
  ['the from handle', DOUBLE, 's_from', '20;50', '40;50'],
  ['the to handle', DOUBLE, 's_to', '20;50', '20;70'],
  ['the interval', INTERVAL, 'bar', '20;50', '40;70'],
  // The merged value label takes the from handle, and to stops it.
  ['the merged value label', MERGED, 'single', '40;42', '42;42']
];
const pair = (config, value) => (config === SINGLE ? `${value};100` : value);
/** What a drag that changes the value once fires, `end` as "from;to". */
const dragged = (end) => ['dom change', 'dom input', `onChange ${end}`, `onFinish ${end}`];

// jQuery 3.3 and later report 0 for a hidden container, older builds 100 px. The plugin does the
// same with either number on every build, so both are run on both.
const RESIZES = [
  ['narrower', 600, 400],
  ['wider', 400, 600]
];
const BUILT_HIDDEN = ['shown after it was built hidden, hidden width 0', 0, 600];
const WIDTHS = [...RESIZES, BUILT_HIDDEN, ['shown after it was built hidden, hidden width 100', 100, 600]];

for (const jquery of Object.keys(JQUERY)) {
  // ---- the drag --------------------------------------------------------------------------------

  // Bugs caught: narrower, wider and hidden width 100 (a resize like the others): the condition of the
  // block in pointerDown() narrowed to a pending click (`if (this.is_click)`), or the width read from
  // coords.w_rs, which is still the old one. Hidden width 0: a slider that was never drawn left out of
  // the condition (`width && this.coords.w_rs_old && (...)`). Every trace then stays at the start
  // value. The 1 px move says that the handle does not jump to the pointer, which is a little off its
  // new centre, or far off for a slider that was never drawn. Built hidden, the interval has no width
  // to press. Touch takes the same way through the block, so one width is enough for it; bug caught:
  // the block run for a mouse press only (`e.type === "mousedown" && (...)`).
  for (const [kind, widths] of [['mouse', WIDTHS], ['touch', [RESIZES[0]]]]) {
    for (const [width, from, to] of widths) {
      test(`#973 (jQuery ${jquery}, ${kind}): a press before the redraw drags as it does after it, container ${width}`, (t) => {
        const p = page(t, jquery);
        for (const [name, config, part, start, end] of PARTS) {
          if (part === 'bar' && from === 0) continue;
          const early = same(p, config, { from, to, part, kind, moves: [1, fifth(to)] }, name);
          assert.deepEqual(early.trace, [start, start, end, end], name);
          assert.deepEqual(early.heard, dragged(pair(config, end)), name);
        }
      });
    }
  }

  // Bug caught: the condition narrowed to a pending click (the traces stay at the start value).
  test(`#973 (jQuery ${jquery}): a press before the redraw drags to the left as it does after it`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of RESIZES) {
      for (const [name, config, part, start, end] of [
        ['the handle', SINGLE, 's_single', '30', '10'],
        ['the from handle', DOUBLE, 's_from', '20;50', '0;50'],
        ['the to handle', DOUBLE, 's_to', '20;50', '20;30'],
        ['the interval', INTERVAL, 'bar', '20;50', '0;30']
      ]) {
        const about = `${name}, ${width}`;
        const early = same(p, config, { from, to, part, moves: [-1, -fifth(to)] }, about);
        assert.deepEqual(early.trace, [start, start, end, end], about);
        assert.deepEqual(early.heard, dragged(pair(config, end)), about);
      }
    }
  });

  // Coincident handles found their target again at the first move (#507), so after a plain resize
  // they dragged before the fix too. On a slider built at the 100 px an old jQuery reports for a
  // hidden container the offset was taken on that track, and the first pixel moved the value to 76 here.
  // Bug caught: the condition narrowed to a pending click (that row).
  test(`#973 (jQuery ${jquery}): a press on coincident handles before the redraw drags as it does after it`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of WIDTHS) {
      const early = same(p, COINCIDENT, { from, to, part: 's_to', moves: [1, fifth(to)] }, width);
      assert.deepEqual(early.trace, ['50;50', '50;50', '50;70', '50;70'], width);
      assert.deepEqual(early.heard, dragged('50;70'), width);
    }
  });

  // ---- the press in place ----------------------------------------------------------------------

  // Characterization (green before the fix). Bug caught: the press dropped once it has drawn the
  // resize (`if (!this.is_click) { this.updateScene(); return; }` at the top of the block): no onFinish.
  test(`#973 (jQuery ${jquery}): a press and release in place before the redraw changes nothing and fires one onFinish`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of [...RESIZES, BUILT_HIDDEN]) {
      for (const [name, config, part, start] of PARTS) {
        if (part === 'bar' && from === 0) continue;
        const early = same(p, config, { from, to, part, moves: [] }, `${name}, ${width}`);
        assert.deepEqual(early.trace, [start, start], `${name}, ${width}`);
        assert.deepEqual(early.heard, [`onFinish ${pair(config, start)}`], `${name}, ${width}`);
      }
    }
  });

  // Characterization (green before the fix): with no width there is nothing to draw and nothing to
  // drag on. Bug caught: a press on a track with no width dropped (`if (!width) { return; }`): the
  // release fires no onFinish.
  test(`#973 (jQuery ${jquery}): a press while the track has no width moves nothing and fires one onFinish`, (t) => {
    const p = page(t, jquery);
    const early = same(p, SINGLE, { to: 0, part: 's_single', moves: [1, 100] }, 'no width');
    assert.deepEqual(early.trace, ['30', '30', '30', '30']);
    assert.deepEqual(early.heard, ['onFinish 30;100']);
  });

  // Characterization (green before the fix). The press finds no width, the container is shown while
  // the button is held, and the drag goes on from the handle: the offset was taken on the last drawn
  // width. Bug caught: `width &&` removed from the condition: drawHandles() writes the width 0 into
  // coords.w_rs before the offset is taken, and the first pixel moves the value to 62.
  test(`#973 (jQuery ${jquery}): a press while the track has no width, shown again during the hold, drags from where the handle is`, (t) => {
    const p = page(t, jquery);
    const s = p.build(SINGLE, 600);
    const trace = [];
    const step = (act) => { act(); s.tick(); trace.push(s.value()); };
    s.resize(0);
    // The centre of the handle at 30: 580 * 0.3 + 10.
    s.down('s_single', 184);
    trace.push(s.value());
    step(() => s.resize(600));
    step(() => s.move(185));
    step(() => s.move(300));
    step(() => s.up());
    assert.deepEqual(trace, ['30', '30', '30', '50', '50']);
    assert.deepEqual(s.heard, dragged('50;100'));
  });

  // ---- shown again at the width it was drawn at ------------------------------------------------

  // A slider that was drawn, hidden, given an update() and shown again at its old width waits for the
  // same redraw, on jQuery 3.3 and later with no width change to see: update() settled the value with
  // no width and left the geometry for later (target "base_geometry"). A press calculated the value
  // from the undrawn handle at the left end of the track instead: a press in place took 60 to 32 here.
  // A hidden width of 100, as jQuery below 3.3 reports, is the resize case again.
  // Bug caught: the comparison with coords.w_rs removed from the condition (the rows with a hidden
  // width of 0, where update() left it at 0 and the old width is the present one).
  test(`#973 (jQuery ${jquery}): after hide, update() and show at the old width, a press before the redraw is what it is after it`, (t) => {
    const p = page(t, jquery);
    for (const [hidden, state] of [
      [0, { target: 'base_geometry', w_rs: 0, w_rs_old: 600 }],
      [100, { target: null, w_rs: 100, w_rs_old: 100 }]
    ]) {
      for (const [name, config, part, change, start, end] of [
        ['the handle', SINGLE, 's_single', { from: 60 }, '60', '80'],
        ['the handle, update({})', SINGLE, 's_single', {}, '30', '50'],
        ['the value label', SINGLE, 'single', { from: 60 }, '60', '80'],
        ['the from handle', DOUBLE, 's_from', { from: 40, to: 70 }, '40;70', '60;70'],
        ['the to handle', DOUBLE, 's_to', { from: 40, to: 70 }, '40;70', '40;90']
      ]) {
        const row = {
          part, to: 600, before: (s) => { s.resize(hidden); s.slider.update(change); s.tick(); s.heard.length = 0; }
        };
        const about = `${name}, hidden width ${hidden}`;
        // With no width a new value is not drawn, and the DOM events come with the press's draw.
        const drawn = hidden === 0 && change.from ? ['dom change', 'dom input'] : [];
        const placed = same(p, config, { ...row, moves: [] }, `${about}, in place`);
        assert.deepEqual(placed.state, state, `setup: ${about}`);
        assert.deepEqual(placed.trace, [start, start], `${about}, in place`);
        assert.deepEqual(placed.heard, [...drawn, `onFinish ${pair(config, start)}`], `${about}, in place`);
        const moved = same(p, config, { ...row, moves: [1, fifth(600)] }, `${about}, dragged`);
        assert.deepEqual(moved.state, state, `setup: ${about}`);
        assert.deepEqual(moved.trace, [start, start, end, end], `${about}, dragged`);
        assert.deepEqual(moved.heard, [...drawn, ...dragged(pair(config, end))], `${about}, dragged`);
      }
    }
  });

  // The same with no update(): a redraw while the slider is hidden measures the width 0 and draws
  // nothing. Shown again, the slider looks right, but the press took its offset with the width 0, and
  // the first pixel moved 30 to 62 here. Only on jQuery 3.3 and later; a hidden width of 100 is drawn
  // and is the resize case again.
  // Bug caught: the comparison with coords.w_rs removed from the condition.
  test(`#973 (jQuery ${jquery}): after hide, a redraw and show at the old width, a press before the redraw is what it is after it`, (t) => {
    const p = page(t, jquery);
    for (const [name, config, part, start, end] of PARTS) {
      const row = { part, to: 600, before: (s) => { s.resize(0); s.tick(); } };
      const state = { target: null, w_rs: 0, w_rs_old: 600 };
      const placed = same(p, config, { ...row, moves: [] }, `${name}, in place`);
      assert.deepEqual(placed.state, state, `setup: ${name}`);
      assert.deepEqual(placed.trace, [start, start], `${name}, in place`);
      assert.deepEqual(placed.heard, [`onFinish ${pair(config, start)}`], `${name}, in place`);
      const moved = same(p, config, { ...row, moves: [1, fifth(600)] }, `${name}, dragged`);
      assert.deepEqual(moved.state, state, `setup: ${name}`);
      assert.deepEqual(moved.trace, [start, start, end, end], `${name}, dragged`);
      assert.deepEqual(moved.heard, dragged(pair(config, end)), `${name}, dragged`);
    }
  });

  // The draw inside the press fires the DOM change of the value that update() set while the slider was
  // hidden, and the page's listener calls update() again: the elements the press went to are gone.
  // The 60 is reported once, and the draw fires no onChange: the value is update()'s own (#985).
  // Bugs caught: the container check of the block removed (the press goes on on the rebuilt slider and
  // the move changes the value); the `current_plugin` line removed (no onFinish, the press stays held).
  test(`#973 (jQuery ${jquery}): after hide, update() and show, a press whose change listener calls update() fires one onFinish and leaves nothing held`, (t) => {
    const p = page(t, jquery);
    p.build(SINGLE, 600);
    for (const moves of [[], [100]]) {
      const s = p.build(SINGLE, 600, (sl) => sl.update({}));
      s.resize(0);
      s.slider.update({ from: 60 });
      s.resize(600);
      assert.deepEqual(s.state(), { target: 'base_geometry', w_rs: 0, w_rs_old: 600 }, 'setup');
      assert.notEqual(s.slider.current_plugin, s.slider.plugin_count, 'setup: never touched');
      assert.deepEqual(s.heard, ['onUpdate 60;100'], 'setup: the new value is not drawn, the listener has not run');
      const trace = s.gesture('s_single', moves, s.drawnAt('s_single'));
      assert.deepEqual(trace, moves.map(() => '60').concat('60', '60'));
      assert.deepEqual(s.heard, [
        'onUpdate 60;100', 'dom change', 'onUpdate 60;100', 'dom input', 'onFinish 60;100'
      ]);
      assert.equal(s.slider.is_active, false, 'is_active');
      assert.equal(s.slider.dragging, false, 'dragging');
    }
  });

  // ---- something else is waiting for the same redraw -------------------------------------------

  // Characterization (green before the fix: the pending click draws both, #968). Bug caught: the
  // block of pointerDown() disabled (`if (false)`): the resize clears the press's target, 50 stays.
  // The click waited when the resize was drawn, and it fires its onChange (#988; not before).
  test(`#973 (jQuery ${jquery}): a click on the track, a resize and a press before one redraw: the click counts and the press drags`, (t) => {
    const p = page(t, jquery);
    // The middle of the 600 px track is 50; 20 % of the travel further is 70.
    const early = same(p, SINGLE, { part: 's_single', moves: [1, fifth(400)], before: (s) => s.click(300) }, 'click');
    assert.deepEqual(early.trace, ['50', '50', '70', '70']);
    assert.deepEqual(early.heard, [
      'dom change', 'dom input', 'onChange 50;100', 'onFinish 50;100', 'dom change', 'dom input', 'onChange 70;100', 'onFinish 70;100'
    ]);
  });

  // Bug caught: the condition narrowed to a pending click: the key's 31 stays for the whole drag.
  // The key waited when the resize was drawn, and it fires its onChange (#988; not before).
  test(`#973 (jQuery ${jquery}): an arrow key, a resize and a press before one redraw: the key counts and the press drags`, (t) => {
    const p = page(t, jquery);
    const early = same(p, SINGLE, { part: 's_single', moves: [1, fifth(400)], before: (s) => s.key(RIGHT) }, 'key');
    assert.deepEqual(early.trace, ['31', '31', '51', '51']);
    assert.deepEqual(early.heard, [
      'dom change', 'dom input', 'onChange 31;100', 'onFinish 31;100', 'dom change', 'dom input', 'onChange 51;100', 'onFinish 51;100'
    ]);
  });

  // The tenth calc() call in a row measures the track by itself. An arrow key that made this call after a
  // resize used to leave the new width measured and the old one drawn, and jumped; since #988 the key draws
  // the resize first, and only the key itself waits for the redraw.
  // Bug caught: the draw at the top of moveByKey() removed (the key jumps from 39 to 61).
  test(`#973 (jQuery ${jquery}): a resize drawn by an arrow key that itself waits for the redraw, then a press: the press drags`, (t) => {
    const p = page(t, jquery);
    const before = (s) => {
      for (let i = 0; i < 9; i++) { s.key(RIGHT); s.tick(); }
      s.resize(400);
      s.slider.$cache.line.trigger(p.$.Event('keydown', { which: RIGHT }));
      s.heard.length = 0;
    };
    const early = same(p, SINGLE, { part: 's_single', moves: [-1, -fifth(400)], before }, 'measured');
    assert.deepEqual(early.trace, ['40', '40', '20', '20']);
    assert.deepEqual(early.heard, [...dragged('40;100'), ...dragged('20;100')]);
    assert.deepEqual(early.state, { target: 'single', w_rs: 400, w_rs_old: 400 }, 'the key has drawn the resize');
  });

  // ---- the resize changes the value ------------------------------------------------------------

  // The row proves that the value is settled first and that the drag is alive. It says nothing about the
  // press's offset: the move runs into the end of the scale.
  // Bug caught: the condition narrowed to a pending click (the value stays -0.3).
  test(`#973 (jQuery ${jquery}): a resize that settles the value on the step scale, then a press before the redraw: the press drags from the settled value`, (t) => {
    const p = page(t, jquery);
    const early = same(p, SETTLES, { part: 's_single', moves: [100] }, 'settling');
    assert.deepEqual(early.trace, ['-0.3', '-0.15', '-0.15']);
    assert.deepEqual(early.heard, ['dom change', 'dom input', ...dragged('-0.15;-0.15')]);
  });

  // The settling draw runs inside the press, and its change event runs page code there (so does the
  // onFinish of an arrow key that waits for the same draw, see above). The expected values are literals
  // (after the redraw the event has fired before the press, so the late press is another gesture). They
  // are what 2.6.3 fired, less two things (#985): a rebuild that keeps the settled value does not report
  // it a second time, and the draw of a resize fires no onChange.
  // update() and reset() replace the elements the press went to: the drag moves nothing, the release
  // fires one onFinish and nothing stays held. Each slider keeps its own current_plugin; it starts at
  // 0 and gets the slider's number (plugin_count, from 0 on the page) at the first press, click or
  // focus. So the slider here is not the first on the page and was never touched: on the first one the
  // two are equal from the start.
  // Bugs caught: `this.current_plugin = this.plugin_count;` removed from the block (the release is
  // ignored: no onFinish, is_active and dragging stay true, and that slider redraws on every frame for
  // good); the container check of the block removed (the press goes on on the rebuilt slider and the
  // move takes the value to -0.15, or, after destroy(), throws).
  test(`#973 (jQuery ${jquery}): update(), reset() or destroy() from the change event of the settling draw: each value is reported once (#985), and nothing stays held`, (t) => {
    const p = page(t, jquery);
    p.build(SINGLE, 600);
    // reset() sets another value than the settled one, so it reports that value with a pair of its own.
    const rebuilt = (value) => ['dom change', `onUpdate ${value};-0.15`, 'dom input'];
    const moved = (value) => ['dom change', `onUpdate ${value};-0.15`, 'dom change', 'dom input', 'dom input'];
    for (const [name, hook, value, expected] of [
      ['update({})', (sl) => sl.update({}), '-0.3', rebuilt('-0.3').concat('onFinish -0.3;-0.15')],
      ['reset()', (sl) => sl.reset(), '-0.6', moved('-0.6').concat('onFinish -0.6;-0.15')],
      // A disabled slider has no release handler, so no onFinish.
      ['update({disable: true})', (sl) => sl.update({ disable: true }), '-0.3', rebuilt('-0.3')],
      ['destroy()', (sl) => sl.destroy(), '-0.3', ['dom change', 'dom input']]
    ]) {
      for (const moves of [[], [100]]) {
        const s = p.build(SETTLES, 600, hook);
        const row = `${name} ${JSON.stringify(moves)}`;
        assert.ok(s.slider.plugin_count > 0, `setup: ${row}: not the first slider on the page`);
        assert.notEqual(s.slider.current_plugin, s.slider.plugin_count, `setup: ${row}: never touched`);
        assert.equal(s.value(), '-0.4', `setup: ${row}`);
        s.resize(400);
        const trace = s.gesture('s_single', moves, s.drawnAt('s_single'));
        assert.deepEqual(trace, moves.map(() => value).concat(value, value), `${row}: the input`);
        assert.deepEqual(s.heard, expected, `${row}: the callbacks`);
        assert.equal(s.slider.is_active, false, `${row}: is_active`);
        assert.equal(s.slider.dragging, false, `${row}: dragging`);
      }
    }
  });

  // The page's change listener ends the press itself: it sends a mouseup to the document, which the
  // slider's release handler hears. The press is over then, before the user's own release.
  // Characterization (green before the fix, when the press drew the resize at its end). Bugs caught: the
  // `current_plugin` line removed from the block (the listener's release is ignored and the press stays
  // held); `|| !this.is_active` removed (the press takes the handle again after its release).
  test(`#973 (jQuery ${jquery}): a release sent from the change event of the settling draw ends the press, with one onFinish`, (t) => {
    const p = page(t, jquery);
    p.build(SINGLE, 600);
    const s = p.build(SETTLES, 600, () => {
      p.window.document.dispatchEvent(new p.window.MouseEvent('mouseup', { bubbles: true }));
    });
    assert.ok(s.slider.plugin_count > 0, 'setup: not the first slider on the page');
    assert.notEqual(s.slider.current_plugin, s.slider.plugin_count, 'setup: never touched');
    s.resize(400);
    const x = s.drawnAt('s_single');
    const finishes = () => s.heard.filter((e) => e.startsWith('onFinish'));
    s.down('s_single', x);
    assert.equal(s.value(), '-0.3');
    assert.deepEqual(finishes(), ['onFinish -0.3;-0.15'], 'right after the press');
    assert.equal(s.slider.is_active, false, 'is_active');
    assert.equal(s.slider.dragging, false, 'dragging');
    // What the user does next, a move and the real release, reaches no handle.
    s.move(x + 100);
    s.tick();
    s.up();
    s.tick();
    assert.equal(s.value(), '-0.3');
    assert.deepEqual(finishes(), ['onFinish -0.3;-0.15'], 'after the real release');
  });

  // ---- no resize is waiting --------------------------------------------------------------------

  // Characterization (green before the fix). An arrow key moved from, and the page's onFinish for it
  // throws; the draw that calls it runs inside the press on the to handle, as its last step, so the
  // press still holds the handle it went to. Bug caught: the block run at every press (its condition
  // widened to `true`): the error then leaves the press half done and the move drags from.
  test(`#973 (jQuery ${jquery}): with no resize waiting, a press on the to handle that draws a pending arrow key drags to, also when the key's onFinish throws`, (t) => {
    const p = page(t, jquery);
    const s = p.build(DOUBLE, 600);
    const boom = new Error('onFinish threw');
    const record = s.slider.options.onFinish;
    let armed = true;
    s.slider.options.onFinish = (r) => { record(r); if (armed) { armed = false; throw boom; } };
    s.key(RIGHT);
    const x = s.drawnAt('s_to');
    assert.throws(() => s.slider.$cache.s_to.trigger(p.$.Event('mousedown', { pageX: x })), (e) => e === boom);
    s.slider.$cache.body.trigger(p.$.Event('mousemove', { pageX: x + fifth(600) }));
    s.tick();
    assert.equal(s.value(), '21;70');
  });
}
