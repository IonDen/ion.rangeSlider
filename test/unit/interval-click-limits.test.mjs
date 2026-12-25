import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// #963: with drag_interval a click on the track moves the whole interval. On 2.6.4 each handle was then
// held inside its own limits on its own, so a limit that stopped one handle did not stop the other.
// {type: "double", min: 0, max: 100, from: 60, to: 80, drag_interval: true, from_min: 50}, clicked at
// 10 %, went to 50;0, and with from_max 70, clicked at 95 %, to 70;100. The next click and the arrow
// keys started from that pair and changed its width again.
//
// Now the interval stops as a whole where the first limit stops it. The expected pairs are worked out
// from the settings by hand: the interval is 20 wide, so with from_min 50 it stops at 50;70. It keeps its
// width at a limit between two steps too, so with a step of 5 from_min 52 gives 52;72.
//
// jsdom has no layout, so the geometry is stubbed: a 600 px track with 20 px handles. A redraw is a
// direct call of updateScene(), the function the idle timer calls.

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY = {
  '3.7.1': readFileSync(require.resolve('jquery/dist/jquery.js'), 'utf8'),
  '1.8.3': readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8')
};

const LEFT = 37, RIGHT = 39;
const PAIR = { type: 'double', min: 0, max: 100, from: 60, to: 80, drag_interval: true };

/** One slider, drawn at 600 px. Its callbacks and the DOM events of its input go to `heard`. */
function build(t, jquery, options) {
  const dom = new JSDOM('<!doctype html><html><body><input></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => window.close());
  window.eval(JQUERY[jquery]);
  window.eval(PLUGIN);
  const $ = window.jQuery;
  assert.equal($.fn.jquery, jquery, 'setup: the page must run the jQuery build under test');
  $.fn.outerWidth = function () {
    const cls = ` ${this[0].className || ''} `;
    if (cls === ' irs ') return 600;
    return cls.includes(' irs-handle ') ? 20 : 40;
  };
  $.fn.offset = function () { return { left: 0, top: 0 }; };

  const input = window.document.querySelector('input');
  let heard = [];
  const record = (name) => (r) => heard.push(`${name} ${r.from};${r.to}`);
  $(input).ionRangeSlider({ ...options, onChange: record('onChange'), onFinish: record('onFinish') });
  const slider = $.data(input, 'ionRangeSlider');
  $(input).on('change input', (e) => heard.push(`${e.type} ${input.value}`));
  /** Runs a gesture and its redraw, and returns the input and what was heard. */
  const after = (gesture) => {
    heard = [];
    gesture();
    slider.updateScene();
    return { value: input.value, heard };
  };
  return {
    value: () => input.value,
    /** The places of the two handles, as written to their style. */
    places: () => ['s_from', 's_to'].map((name) => slider.$cache[name][0].style.left),
    /** An update() and its redraw. */
    update: (changes) => after(() => slider.update(changes)),
    /** A click on the track where a handle at `percent` of the range has its centre. */
    click: (percent) => after(() => {
      slider.$cache.line.trigger($.Event('mousedown', { pageX: 10 + 5.8 * percent, button: 0 }));
    }),
    /** An arrow key on the focused track. */
    key: (which) => after(() => {
      slider.$cache.line.trigger('focus').trigger($.Event('keydown', { which }));
    })
  };
}

/** What a gesture that takes the slider to `pair` gives, and what one that changes nothing gives. */
const moved = (pair) => ({
  value: pair,
  heard: [`change ${pair}`, `input ${pair}`, `onChange ${pair}`, `onFinish ${pair}`]
});
const stayed = (pair) => ({ value: pair, heard: [`onFinish ${pair}`] });

// The four limits. `keys` are the arrow towards the limit, the one away from it, and the pair one step away.
// [limit, the place clicked, the pair at the limit, keys]
const LIMITS = [
  ['from_min 50', { from_min: 50 }, 10, '50;70', [LEFT, RIGHT, '51;71']],
  ['to_max 90', { to_max: 90 }, 95, '70;90', [RIGHT, LEFT, '69;89']],
  ['from_max 70', { from_max: 70 }, 95, '70;90', [RIGHT, LEFT, '69;89']],
  ['to_min 70', { to_min: 70 }, 10, '50;70', [LEFT, RIGHT, '51;71']]
];

for (const jquery of Object.keys(JQUERY)) {
  // ---- the limit stops the interval ------------------------------------------------------------

  for (const [name, limit, at, end, [towards, away, next]] of LIMITS) {
    // Bug caught: this limit's comparison removed from getLimitShift() (2.6.4: 50;0, 90;90, 70;100, 0;70).
    test(`#963 (jQuery ${jquery}): ${name}, a click past it stops the whole interval`, (t) => {
      const s = build(t, jquery, { ...PAIR, ...limit });
      assert.deepEqual(s.click(at), moved(end));
    });

    // Bug caught: the shift not applied. The first click then leaves a pair of another width, and the
    // second one starts from it (2.6.4 with to_max 90: 90;90, then 98;90).
    test(`#963 (jQuery ${jquery}): ${name}, the same click again changes nothing`, (t) => {
      const s = build(t, jquery, { ...PAIR, ...limit });
      s.click(at);
      assert.deepEqual(s.click(at), stayed(end));
      assert.deepEqual(s.click(at), stayed(end));
    });

    // Bug caught: the shift not applied (`limit_shift = 0`): the keys go on moving the free handle.
    test(`#963 (jQuery ${jquery}): ${name}, arrow keys after the click stay at the limit and leave it one step at a time`, (t) => {
      const s = build(t, jquery, { ...PAIR, ...limit });
      s.click(at);
      for (let i = 0; i < 12; i++) assert.deepEqual(s.key(towards), stayed(end), `press ${i + 1} towards the limit`);
      assert.deepEqual(s.key(away), moved(next), 'a press away from the limit');
      assert.deepEqual(s.key(towards), moved(end), 'and back to the limit');
    });
  }

  // On a range that does not start at 0 a value and its place in percent are different numbers.
  // Bug caught: a limit read without convertToPercent(), or converted without taking min off.
  for (const [name, limit, at, end] of [
    ['from_min 200', { from_min: 200 }, 10, '200;240'],
    ['to_max 280', { to_max: 280 }, 95, '240;280'],
    ['from_max 240', { from_max: 240 }, 95, '240;280'],
    ['to_min 240', { to_min: 240 }, 10, '200;240']
  ]) {
    test(`#963 (jQuery ${jquery}): a range from 100 to 300: ${name}`, (t) => {
      const s = build(t, jquery, { ...PAIR, min: 100, max: 300, from: 220, to: 260, ...limit });
      assert.deepEqual(s.click(at), moved(end));
    });
  }

  // Both limits are passed, and the one that is met first stops the interval.
  // Bug caught: the second limit's gap compared with 0 and not with the shift so far (50;60 and 70;95).
  for (const [name, limits, at, end] of [
    ['from_min 50 before to_min 60', { from_min: 50, to_min: 60 }, 10, '50;70'],
    ['from_max 70 before to_max 95', { from_max: 70, to_max: 95 }, 95, '70;90']
  ]) {
    test(`#963 (jQuery ${jquery}): two limits on one side: ${name}`, (t) => {
      const s = build(t, jquery, { ...PAIR, ...limits });
      assert.deepEqual(s.click(at), moved(end));
    });
  }

  // The click is inside the limits, but the interval centred on it is not (2.6.4: 50;47 and 48;60).
  // Bug caught: the shift not applied, or applied only when the click itself is past the limit.
  for (const [name, options, at, end] of [
    ['from_min 50, clicked at 45 %', { from_min: 50 }, 45, '50;70'],
    ['to_max 60, clicked at 55 %', { from: 20, to: 40, to_max: 60 }, 55, '40;60']
  ]) {
    test(`#963 (jQuery ${jquery}): a limit in the middle of the track: ${name}`, (t) => {
      const s = build(t, jquery, { ...PAIR, ...options });
      assert.deepEqual(s.click(at), moved(end));
      assert.deepEqual(s.click(at), stayed(end));
    });
  }

  // Bug caught: the shift not applied: the interval grows to 30 and nothing narrows it.
  test(`#963 (jQuery ${jquery}): max_interval 20 with from_max 70: the interval does not grow past max_interval`, (t) => {
    const s = build(t, jquery, { ...PAIR, from_max: 70, max_interval: 20 });
    assert.deepEqual(s.click(95), moved('70;90'));
  });

  // In values mode the limits are places in the list: from_min 5 is "f".
  // Bug caught: the from_min comparison removed from getLimitShift().
  test(`#963 (jQuery ${jquery}): values mode, from_min stops the whole interval`, (t) => {
    const s = build(t, jquery, {
      type: 'double', values: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'], from: 6, to: 8, from_min: 5, drag_interval: true
    });
    const end = s.click(10);
    assert.equal(end.value, 'f;h');
    assert.deepEqual(end.heard, ['change f;h', 'input f;h', 'onChange 5;7', 'onFinish 5;7']);
  });

  // Bug caught: the shift not applied: the free handle leaves its place on a click at either side.
  test(`#963 (jQuery ${jquery}): from_min 60 and to_max 80 leave the interval no room: no click moves it`, (t) => {
    const s = build(t, jquery, { ...PAIR, from_min: 60, to_max: 80 });
    for (const at of [10, 50, 95]) assert.deepEqual(s.click(at), stayed('60;80'), `clicked at ${at} %`);
  });

  // ---- a limit between two steps ---------------------------------------------------------------

  // Bug caught: the pair rounded to the step after the shift: one handle goes back to a step, the other
  // stays at its limit, and the width changes (52;70, 70;88, 68;90, 50;72).
  for (const [name, limit, at, end] of [
    ['from_min 52', { from_min: 52 }, 10, '52;72'],
    ['to_max 88', { to_max: 88 }, 95, '68;88'],
    ['from_max 68', { from_max: 68 }, 95, '68;88'],
    ['to_min 72', { to_min: 72 }, 10, '52;72']
  ]) {
    test(`#963 (jQuery ${jquery}): step 5 and ${name}: the interval stops at the limit and keeps its width`, (t) => {
      const s = build(t, jquery, { ...PAIR, ...limit, step: 5 });
      assert.deepEqual(s.click(at), moved(end));
      assert.deepEqual(s.click(at), stayed(end));
    });
  }

  // Bug caught: the same rounding after the shift. Each click makes the interval narrower, down to 55;55.
  test(`#963 (jQuery ${jquery}): step 5, from_min 53 and to_max 78: clicks from side to side keep the width`, (t) => {
    const s = build(t, jquery, { ...PAIR, step: 5, from: 55, to: 75, from_min: 53, to_max: 78 });
    for (let i = 0; i < 4; i++) {
      assert.deepEqual(s.click(10), moved('53;73'), `click ${i + 1} at the left`);
      assert.deepEqual(s.click(95), moved('58;78'), `click ${i + 1} at the right`);
    }
  });

  // from_min is half a step from the nearest steps, so both handles are on the edge between two of them.
  // Bug caught: the width not restored before the shift. The handles round to different sides, and each press
  // makes the interval 10 wider (245;355, 245;365).
  test(`#963 (jQuery ${jquery}): step 10 and from_min 245: arrow keys against the limit keep the width`, (t) => {
    const s = build(t, jquery, { ...PAIR, max: 1000, step: 10, from: 450, to: 550, from_min: 245 });
    assert.deepEqual(s.click(2), moved('245;345'));
    for (let i = 0; i < 4; i++) assert.deepEqual(s.key(LEFT), stayed('245;345'), `press ${i + 1}`);
  });

  // The mirror at to_max. Bug caught: the shift not measured again after the width is restored: every second
  // press jumps a step away from the limit and back (275;675).
  test(`#963 (jQuery ${jquery}): step 50 and to_max 725: arrow keys against the limit keep the interval there`, (t) => {
    const s = build(t, jquery, { ...PAIR, max: 1000, step: 50, from: 300, to: 700, to_max: 725 });
    assert.deepEqual(s.click(98), moved('325;725'));
    for (let i = 0; i < 4; i++) assert.deepEqual(s.key(RIGHT), stayed('325;725'), `press ${i + 1}`);
  });

  // Characterization: on 2.6.4 a pair that stands at both of its limits stays there as well.
  // Bug caught: the same rounding after the shift (50;70).
  test(`#963 (jQuery ${jquery}, characterization): step 5, a pair at from_max 52 and to_max 72 stays there`, (t) => {
    const s = build(t, jquery, { ...PAIR, step: 5, from: 52, to: 72, from_max: 52, to_max: 72 });
    assert.deepEqual(s.click(95), stayed('52;72'));
  });

  // to_max 47.5 is written as 48, and only the to handle is held at 47.5 itself (from_min 10 is far away).
  // Bugs caught: the order rule removed, and its from_min check made to see only that there is a from_min:
  // the from handle is then drawn right of the to handle.
  test(`#963 (jQuery ${jquery}): step 5 and to_max 47.5: two handles on one value stay in one place`, (t) => {
    const s = build(t, jquery, { ...PAIR, step: 5, from: 30, to: 30, from_min: 10, to_max: 47.5 });
    assert.deepEqual(s.click(95), moved('48;48'));
    const [from, to] = s.places();
    assert.equal(from, to);
  });

  // The mirror: from_min 47.4 is written as 47, and only the from handle is held at 47.4 itself. The to handle
  // comes up to it, because from may not come down (to_max 90 is far away).
  // Bugs caught: that part of the order rule removed, and its to_max check made to see only that there is a to_max.
  test(`#963 (jQuery ${jquery}): from_min 47.4: two handles on one value stay in one place`, (t) => {
    const s = build(t, jquery, { ...PAIR, from: 60, to: 60, from_min: 47.4, to_max: 90 });
    assert.deepEqual(s.click(10), moved('47;47'));
    assert.deepEqual(s.click(10), stayed('47;47'));
    const [from, to] = s.places();
    assert.equal(from, to);
  });

  // Bug caught: checkDiapason() left out for the from handle, which is then drawn at 42.5 and the to handle at 43.
  test(`#963 (jQuery ${jquery}): from_min 42.5: two handles on one value stay in one place`, (t) => {
    const s = build(t, jquery, { ...PAIR, from: 80, to: 80, from_min: 42.5 });
    assert.deepEqual(s.click(2), moved('43;43'));
    const [from, to] = s.places();
    assert.equal(from, to);
  });

  // Bug caught: checkDiapason() left out for one handle. Only the other one is then rounded to a value, and
  // the next redraw takes the width from that pair (43;53 and 43;43).
  test(`#963 (jQuery ${jquery}): step 5 and from_min 42.5: both handles are rounded to a value`, (t) => {
    const s = build(t, jquery, { ...PAIR, step: 5, from: 70, to: 75, from_min: 42.5 });
    assert.deepEqual(s.click(10), moved('43;48'));
    assert.deepEqual(s.click(10), stayed('43;48'));
  });

  // ---- a limit outside the range ---------------------------------------------------------------

  // Bug caught: the end of the track not taken for a to_min above max. from is pushed to max as well, and
  // the interval stays closed (40;40).
  test(`#963 (jQuery ${jquery}): to_min 50 after update({max: 40}): a click does not close the interval`, (t) => {
    const s = build(t, jquery, { ...PAIR, from: 20, to: 60, to_min: 50 });
    assert.equal(s.update({ max: 40 }).value, '20;40', 'setup: the pair after update()');
    for (const at of [50, 10, 95]) assert.deepEqual(s.click(at), stayed('20;40'), `clicked at ${at} %`);
  });

  // to_max is above the new max too. Bug caught: the interval measured to to_max and not to the end of the
  // track. It is then too wide, and a click stretches it (0;40, as in 2.6.4).
  test(`#963 (jQuery ${jquery}): to_min 50 and to_max 70 after update({max: 40}): a click keeps the width`, (t) => {
    const s = build(t, jquery, { ...PAIR, from: 20, to: 60, to_min: 50, to_max: 70 });
    assert.equal(s.update({ max: 40 }).value, '20;40', 'setup: the pair after update()');
    for (const at of [50, 10, 95]) assert.deepEqual(s.click(at), stayed('20;40'), `clicked at ${at} %`);
  });

  // from_min above max holds the from handle at max, so the to handle has to come up to it (2.6.4: 40;20,
  // then 40;0). The shift and the order rule each do that.
  // Bug caught: both of them left out.
  test(`#963 (jQuery ${jquery}): from_min 50 after update({max: 40}): a click keeps the handles in order`, (t) => {
    const s = build(t, jquery, { ...PAIR, from_min: 50 });
    assert.equal(s.update({ max: 40 }).value, '40;40', 'setup: the pair after update()');
    for (const at of [50, 10, 95]) assert.deepEqual(s.click(at), stayed('40;40'), `clicked at ${at} %`);
  });

  // The same limit from the start: the slider is built as 100;80, and a click brings to up to from (2.6.4:
  // 100;0). The shift and the order rule each do that here as well.
  // Bug caught: both of them left out.
  test(`#963 (jQuery ${jquery}): from_min 150 and to_max 200 above max: a click puts the handles in order`, (t) => {
    const s = build(t, jquery, { ...PAIR, from_min: 150, to_max: 200 });
    assert.equal(s.value(), '100;80', 'setup: the pair as built');
    assert.deepEqual(s.click(10), moved('100;100'));
    assert.deepEqual(s.click(10), stayed('100;100'));
  });

  // from_max is above max too, and the from handle is drawn past the track, as before. The to handle is not.
  // Bug caught: the to handle sent after from without a stop at the end of the track.
  test(`#963 (jQuery ${jquery}): from_min 150 and from_max 200 above max: the to handle stays on the track`, (t) => {
    const s = build(t, jquery, { ...PAIR, from_min: 150, from_max: 200 });
    assert.deepEqual(s.click(10), moved('100;100'));
    const [, to] = s.places();
    assert.ok(parseFloat(to) < 97, `the to handle ends at 96.67 % of the track, not at ${to}`);
  });

  // to_max below min. The slider is built as 60;0, and a click brings from down to 0 (2.6.4: 100;0).
  // Bugs caught: the order rule removed (100;0 for -Infinity), and the from handle sent after to without a
  // stop at the start of the track (drawn left of it for -50, NaN;NaN for -Infinity).
  for (const to_max of [-50, -Infinity]) {
    test(`#963 (jQuery ${jquery}): to_max ${to_max} below min: a click leaves both handles at min`, (t) => {
      const s = build(t, jquery, { ...PAIR, to_max });
      assert.equal(s.value(), '60;0', 'setup: the pair as built');
      assert.deepEqual(s.click(95), moved('0;0'));
      assert.deepEqual(s.click(95), stayed('0;0'));
      assert.equal(s.places()[0], '0%', 'the from handle is at the start of the track');
    });
  }

  // from_min above to_max leaves no ordered pair. The slider is built as 60;50 (#928) and stays so.
  // Bugs caught: one of the two checks in the order rule removed (50;50, below from_min, or 60;60, past to_max).
  test(`#963 (jQuery ${jquery}): from_min 60 above to_max 50: a click leaves the pair as it was built`, (t) => {
    const s = build(t, jquery, { ...PAIR, from_min: 60, to_max: 50 });
    assert.equal(s.value(), '60;50', 'setup: the pair as built');
    for (const at of [10, 55, 95]) assert.deepEqual(s.click(at), stayed('60;50'), `clicked at ${at} %`);
  });

  // ---- no limit in the way (characterization, green before the fix) ----------------------------

  // Bugs caught: the shift applied without need (`gap > shift` turned round in getLimitShift()), the pair
  // not rounded to the step (37;57), the width restored where no limit is passed (35;52), and for
  // the clicks near the ends the handling of 0 or of 100 removed (the interval is cut to 0;8 or 93;100).
  for (const [name, options, at, end] of [
    ['four limits, none reached', { from_min: 20, from_max: 70, to_min: 40, to_max: 90 }, 45, '35;55'],
    ['no limits, in the middle', {}, 45, '35;55'],
    ['no limits, step 5, between two steps', { step: 5 }, 47, '35;55'],
    ['no limits, step 5, an interval of 17', { step: 5, to: 77 }, 45, '35;55'],
    ['no limits, near min', {}, 2, '0;20'],
    ['no limits, near max', {}, 99, '80;100']
  ]) {
    test(`#963 (jQuery ${jquery}, characterization): the interval is centred on the click: ${name}`, (t) => {
      const s = build(t, jquery, { ...PAIR, ...options });
      assert.deepEqual(s.click(at), moved(end));
    });
  }

  // A limit that is not a number ("abc" in a data attribute) becomes NaN and limits nothing.
  // Bug caught: a comparison in getLimitShift() that NaN passes (`!(gap <= shift)`, Math.max()).
  for (const key of ['from_min', 'from_max', 'to_min', 'to_max']) {
    test(`#963 (jQuery ${jquery}, characterization): ${key} "abc" limits nothing`, (t) => {
      const s = build(t, jquery, { ...PAIR, [key]: 'abc' });
      assert.deepEqual(s.click(45), moved('35;55'));
    });
  }

  // Bug caught: the from_fixed/to_fixed check removed from calc()'s "both_one" case.
  for (const key of ['from_fixed', 'to_fixed']) {
    test(`#963 (jQuery ${jquery}, characterization): ${key} with from_min 50: a click moves nothing`, (t) => {
      const s = build(t, jquery, { ...PAIR, from_min: 50, [key]: true });
      assert.deepEqual(s.click(10), stayed('60;80'));
    });
  }
}
