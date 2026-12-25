import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #988: a resize while the slider is in use. The redraw that found a new container width cleared the
// slider's target, the field that says which handle a drag holds and which one the arrow keys move:
// a drag stood still until the release, and the keys did nothing until the next focus. A key pressed
// before that redraw (up to 300 ms) was calculated with the old width and fired no onChange, and a
// slider that was shown and focused at once took no key at all.
//
// Now a resize keeps the value, the held handle and the handle of the keys. A focus, a key and a move
// of a held drag draw an undrawn width first, as a press (#973) and a click (#982) do.
//
// jsdom has no layout, so the geometry is stubbed through $.fn.outerWidth and $.fn.offset: every slider
// sits in its own box, which has the width and the left edge a row gives it, with 20 px handles and
// 40 px labels. The expected values are literals. The place of a value on the page follows from the
// geometry alone: the centre of the handle travels from 10 px to 10 px before the end of the track.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const LEFT = 37;
const RIGHT = 39;
const SINGLE = { min: 0, max: 100, from: 30 };
const DOUBLE = { type: 'double', min: 0, max: 100, from: 20, to: 50 };
const INTERVAL = { ...DOUBLE, drag_interval: true };
const COINCIDENT = { type: 'double', min: 0, max: 100, from: 50, to: 50 };
/**
 * The start value sits off the step scale, and a width change settles it once more: built at 600 px
 * it reads -0.4, the resize takes it to -0.3. So this resize fires the DOM change event, and page code
 * runs in a draw that nothing else was waiting for.
 */
const SETTLES = { min: -1.15, max: -0.15, step: 0.9, from: -0.75 };

const RESIZES = [['narrower', 600, 400], ['wider', 400, 600]];
const DOM = ['dom change', 'dom input'];
/** What one new value fires, `end` as "from;to". */
const changed = (end) => [...DOM, `onChange ${end}`];
const finished = (end) => [...changed(end), `onFinish ${end}`];
const pair = (value) => (value.includes(';') ? value : `${value};100`);

/** The pixel on the page where the centre of a handle at `value` (0 to 100) stands. */
const centreAt = (track, value, left = 0) => left + 10 + (track - 20) * value / 100;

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
  // An error in a handler of a native event (the focus of jQuery 3) goes to the window.
  const errors = [];
  window.addEventListener('error', (e) => { errors.push(e.message); e.preventDefault(); });
  const boxes = new Map();
  const boxOf = (el) => (el && boxes.get(el.closest('.box'))) || { width: 0, left: 0 };
  $.fn.outerWidth = function () {
    const cls = ` ${this[0].className || ''} `;
    if (cls === ' irs ') return boxOf(this[0]).width;
    return cls.includes(' irs-handle ') ? 20 : 40;
  };
  $.fn.offset = function () { return { left: boxOf(this[0]).left, top: 0 }; };

  /**
   * Builds a slider in a box of its own, `width` px wide. `hooks` maps a callback or a DOM event of the
   * input to what its first call runs, once, with the slider built here.
   */
  function build(options, width, hooks = {}) {
    const el = window.document.createElement('div');
    el.className = 'box';
    window.document.body.appendChild(el);
    const box = { width, left: 0 };
    boxes.set(el, box);
    const input = window.document.createElement('input');
    el.appendChild(input);

    let heard = [];
    const pending = { ...hooks };
    const hear = (name, text) => {
      heard.push(text);
      const action = pending[name];
      if (action) { delete pending[name]; action(s); }
    };
    const record = (name) => (r) => hear(name, `${name} ${r.from};${r.to}`);
    $(input).ionRangeSlider({
      ...options, onChange: record('onChange'), onFinish: record('onFinish'), onUpdate: record('onUpdate')
    });
    const slider = $.data(input, 'ionRangeSlider');
    $(input).on('change input', (e) => hear(e.type, `dom ${e.type}`));

    const pointer = (kind, type, pageX) => (kind === 'touch'
      ? $.Event({ down: 'touchstart', move: 'touchmove', up: 'touchend' }[type],
        { originalEvent: { touches: [{ pageX }], preventDefault() {} } })
      : $.Event({ down: 'mousedown', move: 'mousemove', up: 'mouseup' }[type], { pageX, button: 0 }));

    const s = {
      slider,
      value: () => input.value,
      /** What was heard since the last call. */
      take: () => { const log = heard; heard = []; return log; },
      /** The box changes its width (and its left edge); nothing is drawn until the next tick. */
      resize: (px, left = box.left) => { box.width = px; box.left = left; },
      /** The redraw of the idle timer or the animation frame; after destroy() it does nothing. */
      tick: () => slider.updateScene(),
      /** The track gets the focus, once; the keys below do not focus it again. */
      focus: () => { slider.$cache.line.trigger('focus'); },
      blur: () => { slider.$cache.line.trigger('blur'); },
      /** `times` presses of an arrow key on the track, left undrawn. */
      key: (which, times = 1) => {
        for (let i = 0; i < times; i++) slider.$cache.line.trigger($.Event('keydown', { which }));
      },
      /** A mousedown on the track at `x`, left undrawn. */
      click: (x) => { slider.$cache.line.trigger(pointer('mouse', 'down', x)); },
      /** One pointer event each, nothing drawn after it. */
      down: (part, x, kind) => { slider.$cache[part].trigger(pointer(kind, 'down', x)); },
      move: (x, kind) => { $(window.document.body).trigger(pointer(kind, 'move', x)); },
      up: (kind) => { $(window).trigger(pointer(kind, 'up')); },
      /** The pixel at the centre of a handle as it is drawn. */
      centre: (part) => box.left + parseFloat(slider.$cache[part][0].style.left) / 100 * box.width + 10,
      /** What waits for the redraw, the width last measured and the width last drawn. */
      state: () => ({ target: slider.target, w_rs: slider.coords.w_rs, w_rs_old: slider.coords.w_rs_old }),
      /** Whether the slider believes that a press is still held. */
      armed: () => slider.is_active || slider.dragging
    };
    return s;
  }
  // The first slider of a page has the number 0, which every slider starts with as the one in use. No
  // slider under test is the first.
  build(SINGLE, 600);
  return { build, errors };
}

/** The slider has not drawn the width of its box: `width` is the one it knows. */
function undrawn(s, width, about) {
  const { w_rs, w_rs_old } = s.state();
  assert.deepEqual({ w_rs, w_rs_old }, { w_rs: width, w_rs_old: width }, `setup: ${about}: the resize is not drawn`);
}

// How a slider comes to have a handle for the arrow keys: [name, config, the gesture on a track of
// `px`, the input after it, after one key to the right and after three, after one key to the left].
const press = (part, value) => (s, px) => { s.down(part, centreAt(px, value) + 7); s.tick(); s.up(); s.tick(); };
const IN_USE = [
  ['focused', SINGLE, (s) => s.focus(), '30', '31', '33', '29'],
  ['double, focused: from', DOUBLE, (s) => s.focus(), '20;50', '21;50', '23;50', '19;50'],
  ['after a click on the track', SINGLE, (s, px) => { s.click(centreAt(px, 60)); s.tick(); }, '60', '61', '63', '59'],
  ['after a press on the from handle', DOUBLE, press('s_from', 20), '20;50', '21;50', '23;50', '19;50'],
  ['after a press on the to handle', DOUBLE, press('s_to', 50), '20;50', '20;51', '20;53', '20;49'],
  ['drag_interval, after a click on the track', INTERVAL, (s, px) => { s.click(centreAt(px, 60)); s.tick(); }, '45;75', '46;76', '48;78', '44;74'],
  ['drag_interval, after a press on the bar', INTERVAL, press('bar', 35), '20;50', '21;51', '23;53', '19;49']
];

// The parts a drag can hold: [name, config, part, the place of the press as a value, and the input at
// the start, after the first move, after the move that follows the resize, at the left end, at the
// right end, and after one more key to the left once it is released].
const HELD = [
  ['the handle', SINGLE, 's_single', '30', '40', '70', '0', '100', '99'],
  ['the from handle', DOUBLE, 's_from', '20;50', '30;50', '45;50', '0;50', '50;50', '49;50'],
  ['the to handle', DOUBLE, 's_to', '20;50', '20;60', '20;70', '20;20', '20;100', '20;99'],
  ['the interval', INTERVAL, 'bar', '20;50', '30;60', '40;70', '0;30', '70;100', '69;99']
];
/**
 * The pointer that holds `part` when the input reads `value`. A handle is held 7 px right of its centre.
 * The interval is held in its middle, and stays held there: its width is a share of the track.
 */
function holding(part, value, track, left = 0) {
  const [from, to] = value.split(';').map(Number);
  if (part === 'bar') return left + (track - 20) * (from + 15) / 100;
  return centreAt(track, part === 's_to' ? to : from, left) + 7;
}

/** A drag that holds `part` and has moved it from the start value to `first`, the move left undrawn. */
function hold(p, config, part, start, first, width, kind, hooks) {
  const s = p.build(config, width, hooks);
  s.down(part, holding(part, start, width), kind);
  s.tick();
  s.move(holding(part, first, width), kind);
  return s;
}

for (const jquery of Object.keys(JQUERY)) {
  // ---- the arrow keys --------------------------------------------------------------------------

  // Bugs caught: `this.target = held;` removed from drawHandles() (the value stays); the target put back
  // for a handle only, not for an interval (the last two rows).
  test(`#988 (jQuery ${jquery}): after a resize is drawn the arrow keys go on with the same handle`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of RESIZES) {
      for (const [name, config, gesture, start, right, right3, left] of IN_USE) {
        const about = `${name}, ${width}`;
        for (const [which, times, value] of [[RIGHT, 3, right3], [LEFT, 1, left]]) {
          const s = p.build(config, from);
          gesture(s, from);
          assert.equal(s.value(), start, `setup: ${about}`);
          s.resize(to);
          s.take();
          s.tick();
          assert.equal(s.value(), start, `${about}: the resize keeps the value`);
          assert.deepEqual(s.take(), [], `${about}: the resize reports nothing`);
          s.key(which);
          s.tick();
          const one = which === RIGHT ? right : left;
          assert.equal(s.value(), one, `${about}: one key`);
          assert.deepEqual(s.take(), finished(pair(one)), `${about}: one key`);
          for (let i = 1; i < times; i++) { s.key(which); s.tick(); }
          assert.equal(s.value(), value, `${about}: ${times} keys`);
        }
      }
    }
    assert.deepEqual(p.errors, []);
  });

  // 11 and 14 keys pass the tenth calc() call, which measures the track by itself: the old code went
  // from one width to the other in the middle of the row and jumped.
  // Bug caught: the draw at the top of moveByKey() removed (other values, and no onChange).
  test(`#988 (jQuery ${jquery}): arrow keys pressed before the redraw of a resize count one step each and fire onChange`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of RESIZES) {
      for (const [which, times, value] of [
        [RIGHT, 1, '31'], [RIGHT, 10, '40'], [RIGHT, 11, '41'], [RIGHT, 14, '44'],
        [LEFT, 1, '29'], [LEFT, 10, '20'], [LEFT, 11, '19'], [LEFT, 14, '16']
      ]) {
        const about = `${times} of key ${which}, ${width}`;
        const s = p.build(SINGLE, from);
        s.focus();
        s.resize(to);
        undrawn(s, from, about);
        s.key(which, times);
        s.tick();
        assert.equal(s.value(), value, about);
        assert.deepEqual(s.take(), finished(pair(value)), about);
      }
      for (const [name, config, gesture, start, right] of IN_USE) {
        const about = `${name}, ${width}`;
        const s = p.build(config, from);
        gesture(s, from);
        assert.equal(s.value(), start, `setup: ${about}`);
        s.take();
        s.resize(to);
        undrawn(s, from, about);
        s.key(RIGHT);
        s.tick();
        assert.equal(s.value(), right, about);
        assert.deepEqual(s.take(), finished(pair(right)), about);
      }
    }
  });

  // Hidden, a track measures 0 on jQuery 3.3 and later and 100 px on older builds. The plugin does the
  // same with either number on every build, so both are run on both.
  // Bug caught: the draw at the top of pointerFocus() removed (built with the width 0: the focus finds
  // the geometry pass waiting and takes no handle, the value stays 30).
  test(`#988 (jQuery ${jquery}): a slider built hidden, shown and focused before the redraw takes the arrow keys`, (t) => {
    const p = page(t, jquery);
    for (const hidden of [0, 100]) {
      for (const [config, value] of [[SINGLE, '31'], [DOUBLE, '21;50']]) {
        const about = `hidden width ${hidden}, ${value}`;
        const s = p.build(config, hidden);
        s.resize(600);
        undrawn(s, hidden, about);
        s.focus();
        s.take();
        s.key(RIGHT);
        s.tick();
        assert.equal(s.value(), value, about);
        assert.deepEqual(s.take(), finished(pair(value)), about);
      }
    }
    assert.deepEqual(p.errors, []);
  });

  // Bug caught: hasUndrawnWidth() without the comparison with coords.w_rs (hidden width 0: the keys are
  // calculated on a track with no width).
  test(`#988 (jQuery ${jquery}): a slider hidden for a redraw, shown at its old width and focused takes ten arrow keys`, (t) => {
    const p = page(t, jquery);
    for (const hidden of [0, 100]) {
      for (const focusFirst of [false, true]) {
        const about = `hidden width ${hidden}, focused ${focusFirst ? 'before it was hidden' : 'after it was shown'}`;
        const s = p.build(SINGLE, 600);
        if (focusFirst) s.focus();
        s.resize(hidden);
        s.tick();
        s.resize(600);
        assert.equal(s.state().w_rs, hidden, `setup: ${about}`);
        if (!focusFirst) s.focus();
        s.key(RIGHT, 10);
        s.tick();
        assert.equal(s.value(), '40', about);
        assert.deepEqual(s.take(), finished('40;100'), about);
      }
    }
  });

  // #507: the focus of a pair on one value takes the from handle, and the first key picks the handle that
  // can go its way.
  // Bug caught: the pending choice cleared by the resize (the right key stays at 50;50).
  test(`#988 (jQuery ${jquery}): two handles on one value, focused and resized: the first key still picks the handle by its direction`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of RESIZES) {
      for (const drawn of [true, false]) {
        for (const [which, one, two] of [[RIGHT, '50;51', '50;52'], [LEFT, '49;50', '48;50']]) {
          const about = `key ${which}, ${width}, resize ${drawn ? 'drawn' : 'not drawn'}`;
          const s = p.build(COINCIDENT, from);
          s.focus();
          s.resize(to);
          if (drawn) s.tick();
          s.key(which);
          s.tick();
          assert.equal(s.value(), one, about);
          assert.deepEqual(s.take(), finished(one), about);
          s.key(which);
          s.tick();
          assert.equal(s.value(), two, `${about}, second key`);
        }
      }
    }
  });

  // ---- a held drag -----------------------------------------------------------------------------

  // The left edge of the track moves by 50 px with the resize, and each handle is held 7 px off its
  // centre.
  // Bugs caught: `this.target = held;` removed (the value stays 40); the line that rescales p_gap removed
  // (70 becomes 71, and the right end is not reached on the wider track); the line that reads x_gap again
  // removed (the values are off by 50 px); the draw at the top of pointerMove() removed ("not drawn": the
  // move is calculated on the old track); `this.press_x = x;` removed ("an event at the same place" moves
  // the handle).
  for (const kind of ['mouse', 'touch']) {
    for (const [width, from, to] of RESIZES) {
      test(`#988 (jQuery ${jquery}, ${kind}): a held drag goes on after the container became ${width}`, (t) => {
        const p = page(t, jquery);
        for (const [name, config, part, start, first, next, leftEnd, rightEnd, afterKey] of HELD) {
          for (const drawn of [true, false]) {
            for (const still of [true, false]) {
              const about = `${name}, resize ${drawn ? 'drawn' : 'not drawn'}${still ? ', then an event at the same place' : ''}`;
              const s = hold(p, config, part, start, first, from, kind);
              const at = holding(part, first, from);
              s.tick();
              assert.equal(s.value(), first, `setup: ${about}`);
              assert.deepEqual(s.take(), changed(pair(first)), `setup: ${about}`);

              s.resize(to, 50);
              if (drawn) s.tick();
              else undrawn(s, from, about);
              if (still) { s.move(at, kind); s.tick(); }
              assert.equal(s.value(), first, `${about}: the resize keeps the value`);
              assert.deepEqual(s.take(), [], `${about}: the resize reports nothing`);

              s.move(holding(part, next, to, 50), kind);
              s.tick();
              assert.equal(s.value(), next, `${about}: the next move`);
              if (part !== 'bar') {
                const off = Math.abs(s.centre(part) - (holding(part, next, to, 50) - 7));
                assert.ok(off < 0.01, `${about}: the handle is under the pointer, off by ${off} px`);
              }
              for (const [x, end] of [[-500, leftEnd], [3000, rightEnd]]) {
                s.move(x, kind);
                s.tick();
                assert.equal(s.value(), end, `${about}: the pointer at ${x}`);
              }
              assert.deepEqual(s.take(), [next, leftEnd, rightEnd].flatMap((v) => changed(pair(v))), about);

              s.up(kind);
              s.tick();
              assert.equal(s.value(), rightEnd, `${about}: the release`);
              assert.deepEqual(s.take(), [`onFinish ${pair(rightEnd)}`], `${about}: the release`);
              assert.equal(s.armed(), false, `${about}: nothing is left held`);

              s.key(LEFT);
              s.tick();
              assert.equal(s.value(), afterKey, `${about}: a key after the release`);
              assert.deepEqual(s.take(), finished(pair(afterKey)), `${about}: a key after the release`);
            }
          }
        }
      });
    }
  }

  // Characterization (green before the fix, when the drag was over by then).
  // Bugs caught, by the rows with an event at the same place: `this.pointer_moved = false;` removed from
  // drawHandles() or `this.press_x = x;` removed (the event counts as a move, and 40 becomes another value).
  test(`#988 (jQuery ${jquery}): a drag released after a resize with no further move keeps the value and fires one onFinish`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of RESIZES) {
      for (const [name, config, part, start, first] of HELD) {
        for (const drawn of [true, false]) {
          for (const still of [true, false]) {
            const about = `${name}, ${width}, resize ${drawn ? 'drawn' : 'not drawn'}${still ? ', an event at the same place' : ''}`;
            const s = hold(p, config, part, start, first, from);
            s.tick();
            s.take();
            s.resize(to, 50);
            if (drawn) s.tick();
            if (still) s.move(holding(part, first, from));
            s.up();
            s.tick();
            s.tick();
            assert.equal(s.value(), first, about);
            assert.deepEqual(s.take(), [`onFinish ${pair(first)}`], about);
            assert.equal(s.armed(), false, about);
          }
        }
      }
    }
  });

  // Bug caught: the held target restored only once the pointer has moved: the drag never starts.
  test(`#988 (jQuery ${jquery}): a press resized before its first move changes nothing until the pointer moves, and then drags`, (t) => {
    const p = page(t, jquery);
    for (const [name, config, part, start, first] of HELD) {
      for (const moves of [false, true]) {
        const s = p.build(config, 600);
        s.down(part, holding(part, start, 600));
        s.resize(400, 50);
        s.tick();
        if (moves) { s.move(holding(part, first, 400, 50)); s.tick(); }
        s.up();
        s.tick();
        const end = moves ? first : start;
        assert.equal(s.value(), end, `${name}, moves ${moves}`);
        assert.deepEqual(s.take(), moves ? finished(pair(end)) : [`onFinish ${pair(end)}`], `${name}, moves ${moves}`);
      }
    }
  });

  // ---- onChange --------------------------------------------------------------------------------

  // Bug caught: `this.is_resize = true;` for every resize: the DOM events come and onChange does not.
  test(`#988 (jQuery ${jquery}): a move, a key or a click that waits when the resize is drawn fires onChange, once`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of RESIZES) {
      const waiting = [
        ['a move', (s) => { s.down('s_single', holding('s_single', '30', from)); s.move(holding('s_single', '40', from)); }, changed('40;100')],
        ['a key', (s) => { s.focus(); s.key(RIGHT); }, finished('31;100')],
        ['a click', (s) => s.click(centreAt(from, 60)), finished('60;100')]
      ];
      for (const [name, act, heard] of waiting) {
        const s = p.build(SINGLE, from);
        act(s);
        s.resize(to);
        s.tick();
        assert.deepEqual(s.take(), heard, `${name}, ${width}`);
        s.tick();
        assert.deepEqual(s.take(), [], `${name}, ${width}: once`);
      }
    }
    // On a double slider either end can be the one that waits.
    // Bug caught: one of the two comparisons with old_from and old_to removed.
    for (const [part, start, first] of [['s_from', '20;50', '30;50'], ['s_to', '20;50', '20;60']]) {
      const s = hold(p, DOUBLE, part, start, first, 600);
      s.resize(400);
      s.tick();
      assert.deepEqual(s.take(), changed(first), part);
    }
  });

  // Characterization (green before the fix).
  // Bug caught: is_resize left false by every resize: the settled value fires onChange.
  test(`#988 (jQuery ${jquery}): a resize with nothing waiting fires no onChange, also when it settles the start value`, (t) => {
    const p = page(t, jquery);
    for (const [config, value, heard] of [[SINGLE, '30', []], [DOUBLE, '20;50', []], [SETTLES, '-0.3', DOM]]) {
      for (const use of [() => {}, (s) => s.focus()]) {
        const s = p.build(config, 600);
        use(s);
        s.resize(400);
        s.tick();
        assert.equal(s.value(), value);
        assert.deepEqual(s.take(), heard, value);
      }
    }
  });

  // A CSS transition: the width differs at every redraw.
  // Bugs caught: `this.is_resize = true;` for every resize (no onChange for the whole drag).
  test(`#988 (jQuery ${jquery}): a drag during an animated resize fires onChange for every value`, (t) => {
    const p = page(t, jquery);
    const s = p.build(SINGLE, 600);
    s.down('s_single', holding('s_single', '30', 600));
    s.tick();
    let track = 600;
    for (const value of ['40', '45', '50', '20', '65']) {
      s.move(holding('s_single', value, track));
      track -= 40;
      s.resize(track);
      s.tick();
      assert.equal(s.value(), value);
      assert.deepEqual(s.take(), changed(`${value};100`), value);
    }
    s.up();
    s.tick();
    assert.equal(s.value(), '65');
    assert.deepEqual(s.take(), ['onFinish 65;100']);
  });

  // The page shows a panel beside the slider from 40 on.
  // Bug caught: the draw at the top of pointerMove() removed (the move after 40 is calculated on 600 px).
  test(`#988 (jQuery ${jquery}): a drag whose own onChange changes the width goes on`, (t) => {
    const p = page(t, jquery);
    const s = p.build(SINGLE, 600);
    const recorded = s.slider.options.onChange;
    let track = 600;
    s.slider.options.onChange = (r) => { recorded(r); track = r.from >= 40 ? 400 : 600; s.resize(track); };
    s.down('s_single', holding('s_single', '30', 600));
    s.tick();
    for (const [value, before, after] of [['35', 600, 600], ['40', 600, 400], ['70', 400, 400], ['20', 400, 600], ['90', 600, 400]]) {
      assert.equal(track, before, `setup: ${value}`);
      s.move(holding('s_single', value, track));
      s.tick();
      assert.equal(s.value(), value);
      assert.deepEqual(s.take(), changed(`${value};100`), value);
      assert.equal(track, after, `setup: ${value}`);
    }
    s.up();
    s.tick();
    assert.equal(s.value(), '90');
    assert.deepEqual(s.take(), ['onFinish 90;100']);
  });

  // ---- page code in the draws ------------------------------------------------------------------

  // The draw inside a move reports the move that waited, and the page's code runs there. After update()
  // and reset() the elements the press went to are gone: the drag moves nothing more, and the release
  // fires its onFinish. A disabled slider has no release handler, so no onFinish.
  // The release is sent at the end of the scale: the draw it forces calculates the handle once more from
  // the last pointer position, which there gives the same value on both widths.
  // Bugs caught: the container check of pointerMove() removed (update({}) and a focus: the same move
  // drags the rebuilt slider, 70); `|| !this.dragging` removed (the press that the page has released
  // drags on, and the key after it starts from 70).
  test(`#988 (jQuery ${jquery}): update(), reset(), destroy() or a release from the draw inside a move ends the move`, (t) => {
    const p = page(t, jquery);
    for (const [name, code, value, rest, release] of [
      ['update({})', (s) => s.slider.update({}), '40', ['onUpdate 40;100'], true],
      ['update({}), focus', (s) => { s.slider.update({}); s.focus(); }, '40', ['onUpdate 40;100'], true],
      ['reset()', (s) => s.slider.reset(), '30', ['onUpdate 30;100', ...DOM], true],
      ['update({block: true})', (s) => s.slider.update({ block: true }), '40', ['onUpdate 40;100'], true],
      ['update({disable: true})', (s) => s.slider.update({ disable: true }), '40', ['onUpdate 40;100'], false],
      ['destroy()', (s) => s.slider.destroy(), '40', [], false],
      ['a release', (s) => s.up(), '100', ['onFinish 100;100'], false]
    ]) {
      const first = name === 'a release' ? '100' : '40';
      const s = hold(p, SINGLE, 's_single', '30', first, 600, 'mouse', { onChange: code });
      s.resize(400);
      s.move(holding('s_single', '70', 400));
      assert.equal(s.value(), value, `${name}: the move`);
      assert.deepEqual(s.take(), [...changed(`${first};100`), ...rest], `${name}: the move`);
      s.up();
      s.tick();
      assert.equal(s.value(), value, `${name}: the release`);
      assert.deepEqual(s.take(), release ? [`onFinish ${value};100`] : [], `${name}: the release`);
      assert.equal(s.armed(), false, `${name}: nothing is left held`);
      if (name === 'a release') {
        // A move that went on after the release would show in the next draw.
        s.key(LEFT);
        s.tick();
        assert.equal(s.value(), '99', `${name}: the key after it starts from the value`);
      }
    }
    assert.deepEqual(p.errors, []);
  });

  // The same from the page's listener for the DOM change event, which runs before onChange.
  test(`#988 (jQuery ${jquery}): update(), reset() or destroy() from a change listener in the draw inside a move ends the move`, (t) => {
    const p = page(t, jquery);
    for (const [name, code, value, finishes] of [
      ['update({})', (s) => s.slider.update({}), '40', ['onFinish 40;100']],
      ['reset()', (s) => s.slider.reset(), '30', ['onFinish 30;100']],
      ['destroy()', (s) => s.slider.destroy(), '40', []]
    ]) {
      const s = hold(p, SINGLE, 's_single', '30', '40', 600, 'mouse', { change: code });
      s.resize(400);
      s.move(holding('s_single', '70', 400));
      s.up();
      s.tick();
      assert.equal(s.value(), value, name);
      assert.deepEqual(s.take().filter((e) => e.startsWith('onFinish')), finishes, name);
      assert.equal(s.armed(), false, name);
    }
    assert.deepEqual(p.errors, []);
  });

  // The draw inside a key reports the key that waited. A rebuilt slider has no focus and takes no key; one
  // that the page focuses again takes this key too, unless it is blocked.
  // Bugs caught: `|| this.options.block` removed from moveByKey() (the blocked slider goes to 32);
  // `!this.options ||` removed (an error on the destroyed one); the key dropped after its draw (31 for 32).
  test(`#988 (jQuery ${jquery}): update(), reset() or destroy() from the draw inside a key`, (t) => {
    const p = page(t, jquery);
    for (const hook of ['onChange', 'change']) {
      for (const [name, code, value] of [
        ['nothing', () => {}, '32'],
        ['update({})', (s) => s.slider.update({}), '31'],
        ['update({}), focus', (s) => { s.slider.update({}); s.focus(); }, '32'],
        ['reset()', (s) => s.slider.reset(), '30'],
        ['update({block: true}), focus', (s) => { s.slider.update({ block: true }); s.focus(); }, '31'],
        ['update({disable: true})', (s) => s.slider.update({ disable: true }), '31'],
        ['destroy()', (s) => s.slider.destroy(), '31']
      ]) {
        const about = `${name} from ${hook}`;
        const s = p.build(SINGLE, 600, { [hook]: code });
        s.focus();
        s.key(RIGHT);
        s.resize(400);
        undrawn(s, 600, about);
        s.key(RIGHT);
        s.tick();
        assert.equal(s.value(), value, about);
      }
    }
    assert.deepEqual(p.errors, []);
  });

  // Characterization (green before the fix, when a focus drew nothing).
  // Bug caught: the stop for a destroyed slider removed from pointerFocus() (an error).
  test(`#988 (jQuery ${jquery}): update(), reset() or destroy() from the draw inside a focus: no error, and the resize's value stays`, (t) => {
    const p = page(t, jquery);
    for (const [name, code, value] of [
      ['update({})', (s) => s.slider.update({}), '-0.3'],
      ['reset()', (s) => s.slider.reset(), '-0.6'],
      ['update({disable: true})', (s) => s.slider.update({ disable: true }), '-0.3'],
      ['update({block: true})', (s) => s.slider.update({ block: true }), '-0.3'],
      ['destroy()', (s) => s.slider.destroy(), '-0.3']
    ]) {
      const s = p.build(SETTLES, 600, { change: code });
      s.resize(400);
      s.focus();
      s.tick();
      assert.equal(s.value(), value, name);
      assert.deepEqual(s.take().filter((e) => /onChange|onFinish/.test(e)), [], name);
    }
    assert.deepEqual(p.errors, []);
  });

  // ---- what a resize must not keep -------------------------------------------------------------

  // Two things on the slider that are no handle and wait for a draw: the geometry of an update() on a
  // hidden slider, and a click on a hidden one, which the page can only send itself. The draw at a new
  // width takes both, and the next focus finds the slider free. Characterization (green before the fix).
  // Bugs caught: "base_geometry" or "click" kept as a held handle: the focus takes no handle, 31 is missing.
  test(`#988 (jQuery ${jquery}): after a hidden update() or a hidden click and a resize, a focus takes a handle`, (t) => {
    const p = page(t, jquery);
    for (const [name, target, act] of [
      ['update()', 'base_geometry', (s) => s.slider.update({})],
      ['click', 'click', (s) => s.click(300)]
    ]) {
      const s = p.build(SINGLE, 600);
      s.resize(0);
      s.tick();
      act(s);
      assert.equal(s.state().target, target, `setup: ${name}`);
      s.resize(400);
      s.tick();
      assert.equal(s.value(), '30', name);
      s.blur();
      s.focus();
      s.key(RIGHT);
      s.tick();
      assert.equal(s.value(), '31', name);
    }
  });

  // The page's prettify throws once, in the redraw that draws the resize: the new width is measured and
  // not drawn, and the timer has ended. The next press, focus or click draws it.
  // Bugs caught: the comparison with coords.w_rs_old removed from hasUndrawnWidth() (the first pixel of
  // the drag moves the value); "base" kept as a held handle (the focus takes none, 31 is missing).
  test(`#988 (jQuery ${jquery}): a resize that was measured but not drawn, because prettify threw, is drawn by the next press, focus or click`, (t) => {
    const p = page(t, jquery);
    const broken = () => {
      let armed = false;
      const s = p.build({ ...SINGLE, prettify: (n) => { if (armed) { armed = false; throw new Error('prettify threw'); } return n; } }, 600);
      s.resize(400);
      armed = true;
      assert.throws(() => s.tick(), /prettify threw/);
      assert.deepEqual(s.state(), { target: 'base', w_rs: 400, w_rs_old: 600 }, 'setup');
      return s;
    };
    const dragged = broken();
    dragged.down('s_single', holding('s_single', '30', 400));
    dragged.tick();
    dragged.move(holding('s_single', '30', 400) + 1);
    dragged.tick();
    assert.equal(dragged.value(), '30', 'the first pixel');
    dragged.move(holding('s_single', '70', 400));
    dragged.tick();
    assert.equal(dragged.value(), '70');
    dragged.up();
    dragged.tick();
    assert.deepEqual(dragged.take(), finished('70;100'));

    const keyed = broken();
    keyed.focus();
    keyed.key(RIGHT);
    keyed.tick();
    assert.equal(keyed.value(), '31');
    assert.deepEqual(keyed.take(), finished('31;100'));

    // 80 % of the new track.
    const clicked = broken();
    clicked.click(320);
    clicked.tick();
    assert.equal(clicked.value(), '82');
    assert.deepEqual(clicked.take(), finished('82;100'));
  });

  // The fifth call of prettify in the draw of a resize is the first one for the value labels: the handle is
  // calculated by then, and the width does not count as drawn yet, so the next draw does it all again.
  // Bug caught: the pointer's offset inside the handle rescaled before the labels are drawn (it is rescaled
  // twice, and the handle stays beside the pointer: 64 for 70).
  test(`#988 (jQuery ${jquery}): prettify throws while the labels of a resize are drawn during a drag: the drag goes on under the pointer`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of [['narrower', 600, 300], ['wider', 300, 600]]) {
      let calls = 0;
      const prettify = (n) => { if (--calls === 0) throw new Error('prettify threw'); return n; };
      const s = hold(p, { ...SINGLE, prettify }, 's_single', '30', '40', from);
      s.tick();
      s.resize(to);
      calls = 5;
      assert.throws(() => s.tick(), /prettify threw/, width);
      assert.deepEqual(s.state(), { target: 'single', w_rs: to, w_rs_old: from }, `setup: ${width}`);
      s.take();
      s.move(holding('s_single', '70', to));
      s.tick();
      assert.equal(s.value(), '70', width);
      s.up();
      s.tick();
      assert.deepEqual(s.take(), finished('70;100'), width);
    }
  });

  // A min or max that is no number ("1,000") makes the value NaN, which is not equal to itself. Reference:
  // 2.6.4, where a resize of such a slider fires the DOM change event and no callback.
  // Bug caught: the value of a resize compared with === (every resize fires onChange).
  test(`#988 (jQuery ${jquery}): a resize fires no callback on a slider whose value range is not a number`, (t) => {
    const p = page(t, jquery);
    for (const config of [
      { min: 0, max: '1,000', from: 30 }, { min: 'abc', max: 100, from: 3 },
      { type: 'double', min: '1,000', max: '5,000', from: 2000, to: 3000 }
    ]) {
      const s = p.build(config, 600);
      for (const width of [400, 500, 300]) {
        s.resize(width);
        s.tick();
        assert.deepEqual(s.take().filter((e) => e.startsWith('on')), [], `${JSON.stringify(config)}, ${width}`);
      }
    }
  });

  // The draw of a resize runs page code while the last pointer position still belongs to the old track.
  // Bug caught: that position left in coords.x_pointer (40 becomes 61, 31 becomes 47).
  test(`#988 (jQuery ${jquery}): page code that throws or sends a release while the resize is drawn does not change the value`, (t) => {
    const p = page(t, jquery);
    const boom = () => { throw new Error('page code threw'); };
    for (const [name, hooks, throws] of [
      ['a release', { onChange: (s) => s.up() }, false], ['an error', { onChange: boom }, true]
    ]) {
      for (const [width, from, to] of RESIZES) {
        const s = hold(p, SINGLE, 's_single', '30', '40', from, 'mouse', hooks);
        s.resize(to);
        if (throws) assert.throws(() => s.tick(), /page code threw/); else s.tick();
        s.tick();
        assert.equal(s.value(), '40', `${name}, ${width}`);
        s.up();
        s.tick();
        assert.equal(s.value(), '40', `${name}, ${width}: released`);
        assert.deepEqual(s.take(), finished('40;100'), `${name}, ${width}`);
      }
    }
    const s = p.build(SINGLE, 600, { onFinish: boom });
    s.focus();
    s.key(RIGHT);
    s.resize(400);
    assert.throws(() => s.tick(), /page code threw/);
    s.tick();
    assert.equal(s.value(), '31', 'a key');
    s.key(RIGHT);
    s.tick();
    assert.equal(s.value(), '32', 'the next key');
  });

  // Bug caught: the direction and the offset taken from the place of the press on the old track (4;50 for
  // 30;50, 44;50 for 50;70).
  test(`#988 (jQuery ${jquery}): two handles on one value held through a resize: the pointer's side of the handle picks the one that moves`, (t) => {
    const p = page(t, jquery);
    for (const [width, from, to] of RESIZES) {
      for (const drawn of [true, false]) {
        for (const [value, end] of [[70, '50;70'], [30, '30;50']]) {
          const about = `${end}, ${width}, resize ${drawn ? 'drawn' : 'not drawn'}`;
          const s = p.build(COINCIDENT, from);
          s.down('s_to', centreAt(from, 50) + 7);
          s.resize(to, 50);
          if (drawn) s.tick();
          s.move(centreAt(to, value, 50) + 7);
          s.tick();
          assert.equal(s.value(), end, about);
          s.up();
          s.tick();
          assert.deepEqual(s.take(), finished(end), about);
        }
      }
    }
  });

  // A limit between two steps holds "to" at 50.4, which reads 50: the handles share a value and stand 1.5 px
  // apart. The rows are what the same drag does on a slider that was 400 px wide all the time.
  // Bug caught: the pointer's place counted from the from handle for a press on the to handle (50;50 instead
  // of 40;50, 50;61 instead of 50;60).
  test(`#988 (jQuery ${jquery}): two handles that read one value but stand apart: the first pixel after a resize still picks the side`, (t) => {
    const p = page(t, jquery);
    const place = (track) => centreAt(track, 50.4) + 7;
    for (const [first, then, end] of [[-1, -38, '40;50'], [1, 38, '50;60']]) {
      for (const resized of [false, true]) {
        const about = `${end}, ${resized ? 'resized during the hold' : 'no resize'}`;
        const s = p.build({ ...COINCIDENT, to_min: 50.4 }, resized ? 600 : 400);
        s.down('s_to', place(resized ? 600 : 400));
        s.tick();
        if (resized) { s.resize(400); s.tick(); }
        s.move(place(400) + first);
        s.tick();
        s.move(place(400) + then);
        s.tick();
        assert.equal(s.value(), end, about);
      }
    }
  });

  // The page's prettify hides the slider in the middle of the draw of a resize. The grid measures the track
  // again, so the rest of that draw has no width.
  // Bug caught: the offset inside the handle divided by that width (the next key submits NaN).
  test(`#988 (jQuery ${jquery}): prettify hides the slider while a resize is drawn: shown again, it takes the next key`, (t) => {
    const p = page(t, jquery);
    let calls = 0;
    let s = null;
    const prettify = (n) => { if (--calls === 0) s.resize(0); return n; };
    s = hold(p, { ...SINGLE, grid: true, prettify }, 's_single', '30', '40', 600);
    s.tick();
    s.up();
    s.tick();
    s.resize(300);
    calls = 5;
    s.tick();
    assert.equal(s.state().w_rs, 0, 'setup: the track lost its width during the draw');
    s.resize(600);
    s.tick();
    s.key(RIGHT);
    s.tick();
    assert.equal(s.value(), '41');
  });

  // ---- two sliders -----------------------------------------------------------------------------

  // Characterization (green before the fix).
  // Bug caught: a move of the pointer that draws a slider nobody holds (`if (!this.dragging)` placed after
  // the draw in pointerMove()).
  test(`#988 (jQuery ${jquery}): of two sliders on a page only the one in use changes`, (t) => {
    const p = page(t, jquery);
    const first = p.build(SINGLE, 600);
    const second = p.build(SINGLE, 600);
    first.focus();
    first.resize(400);
    second.resize(300);
    first.key(RIGHT, 3);
    first.tick();
    assert.equal(first.value(), '33');
    assert.equal(second.value(), '30');
    undrawn(second, 600, 'the keys of the first');

    first.down('s_single', holding('s_single', '33', 400));
    first.move(holding('s_single', '60', 400));
    first.tick();
    first.up();
    assert.equal(first.value(), '60');
    undrawn(second, 600, 'the drag of the first');
    second.tick();
    assert.equal(second.value(), '30');
    assert.deepEqual(second.take(), []);

    // The second has not been used, so a key on it does nothing; the first keeps its handle.
    first.key(LEFT);
    first.tick();
    assert.equal(first.value(), '59');
    assert.equal(second.value(), '30');
  });
}
