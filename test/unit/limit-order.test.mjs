import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSlider } from './helpers.mjs';

// #928: validate() applied from_min, from_max, to_min and to_max after it had ordered the pair,
// and nothing ordered it again, so one limit could leave the from handle above the to handle:
// from 10, to 30, from_min 50 built 50;30. Only from_min (it raises from) and to_max (it lowers
// to) can do that to an ordered pair; from_max only lowers from and to_min only raises to. Now
// the handle that was raised (lowered) is the one the other handle meets (50;50 and 40;40),
// whether or not the limits moved the other handle too, inside min..max and its own limits, and
// never when it is fixed. Where the limits leave no ordered pair the old result stays.
//
// Each row reads the pair the three ways a caller sees it: the input (what a form submits),
// result.from/to, and the pair validate() left in options (calc()'s "base" pass re-clamps each
// handle to its own limits without a width, so the options half is what pins validate() itself).
// Expected pairs are worked out by hand from the issue, not computed.

const double = (options) => ({ type: 'double', min: 0, max: 100, step: 1, ...options });

function pairOf(slider, $input) {
  return {
    from: slider.result.from,
    to: slider.result.to,
    input: $input.prop('value'),
    options: [slider.options.from, slider.options.to]
  };
}

// Issue #928, first example. Bug: the re-order block missing -- the input holds "50;30" and
// onStart gets from 50, to 30.
test('#928 from_min 50 on from 10, to 30: the to handle meets the from handle, 50;50, and onStart sees it', (t) => {
  let started = null;
  const { slider, $input } = createSlider(t, '<input>', double({
    from: 10, to: 30, from_min: 50,
    onStart: (data) => { started = { from: data.from, to: data.to }; }
  }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 50, input: '50;50', options: [50, 50] });
  assert.deepEqual(started, { from: 50, to: 50 });
});

// Issue #928, second example. Bug: the re-order block missing -- "60;40". Bug: the wrong handle
// moves (to goes up to 60) -- "60;60".
test('#928 to_max 40 on from 60, to 80: the from handle meets the to handle, 40;40', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 40, input: '40;40', options: [40, 40] });
});

// Issue #928, the working case: to_min 60 beside from_min 50 already built 50;60. Bug: a fix that
// treats every crossed-looking limit pair alike and moves a handle that did not need to move.
test('#928 from_min 50 with to_min 60 on from 10, to 30 stays 50;60', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, to_min: 60 }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 60, input: '50;60', options: [50, 60] });
});

// from_max only lowers the from handle and to_min only raises the to handle, so neither can
// cross an ordered pair; the pair is clamped and left alone. Bug: a re-order that fires on these
// limits as well (it would pull the other handle along).
test('#928 from_max 20 on from 60, to 80 and to_min 70 on from 10, to 30 move only their own handle', (t) => {
  const a = createSlider(t, '<input>', double({ from: 60, to: 80, from_max: 20 }));
  assert.deepEqual(pairOf(a.slider, a.$input), { from: 20, to: 80, input: '20;80', options: [20, 80] });
  const b = createSlider(t, '<input>', double({ from: 10, to: 30, to_min: 70 }));
  assert.deepEqual(pairOf(b.slider, b.$input), { from: 10, to: 70, input: '10;70', options: [10, 70] });
});

// ------------------------------------------------------------------ no ordered pair

// from_min 50 sits above to_max 40: no pair holds both limits, so today's result stays (the
// to handle is not lifted past its own to_max). Bug: the moved handle not held to its own limit
// -- the to handle goes to 50, past to_max, "50;50".
test('#928 from_min 50 above to_max 40 on from 10, to 30: no ordered pair, the old 50;30 stays', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, to_max: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 30, input: '50;30', options: [50, 30] });
});

// The mirror: to_max 40 pulls to under from_min 45, so the from handle cannot meet it inside
// its own from_min. Bug: the moved handle not held to its own limit -- the from handle goes to
// 40, below from_min, "40;40".
test('#928 to_max 40 below from_min 45 on from 60, to 80: no ordered pair, the old 60;40 stays', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, from_min: 45, to_max: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 60, to: 40, input: '60;40', options: [60, 40] });
});

// from_min 50 lifts from above to_max 40, and to_max pulls to from 80 down to 40: the limits leave
// no ordered pair, so the old pair stays. Bug: the to_max bound dropped from the move of the to
// handle -- the to handle goes to 50, past its to_max (50;50). The mirror bound, the from_min
// bound on the from handle's move, is pinned by the row below this block.
test('#928 from_min 50 above to_max 40 with both handles moved: no ordered pair, the old 50;40 stays', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 80, from_min: 50, to_max: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 40, input: '50;40', options: [50, 40] });
});

// Both handles moved by their limits, but the limits do leave an ordered pair: to_min raises the
// to handle from 30 to 40, from_min lifts the from handle from 10 to 50, and 50 is inside to's
// window (to_max is unset), so the pair is 50;50. Bug: the branch chosen by "the other handle did
// not move" instead of by which way the limit moved this one -- the pair stays 50;40.
test('#928 from_min 50 with to_min 40 on from 10, to 30: both handles moved, an ordered pair exists, 50;50', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, to_min: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 50, input: '50;50', options: [50, 50] });
});

// The mirror: to_max lowers the to handle from 80 to 40, from_max lowers the from handle from 60
// to 50, and 40 is inside from's window (from_min is unset): 40;40. Bug: the same branch choice
// by "the other handle did not move" -- the pair stays 50;40.
test('#928 to_max 40 with from_max 50 on from 60, to 80: both handles moved, an ordered pair exists, 40;40', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: 40, from_max: 50 }));
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 40, input: '40;40', options: [40, 40] });
});

// ------------------------------------------------------------------ boundaries

// Each comparison in the re-order sits on its edge. from_min 100 lifts from to max itself: the to
// handle may reach max (`from <= max`). Bug: that bound made strict (`from < max`) -- 100;30.
test('#928 from_min 100 on a 0..100 range on from 10, to 30: the to handle may meet max, 100;100', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 100 }));
  assert.deepEqual(pairOf(slider, $input), { from: 100, to: 100, input: '100;100', options: [100, 100] });
});

// to_max 0 pulls to down to min: the from handle may reach min (`to >= min`). Bug: that bound made
// strict -- 60;0.
test('#928 to_max 0 on a 0..100 range on from 60, to 80: the from handle may meet min, 0;0', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: 0 }));
  assert.deepEqual(pairOf(slider, $input), { from: 0, to: 0, input: '0;0', options: [0, 0] });
});

// from_min 50 meets to_max 50 exactly: the pair 50;50 is inside both limits. Bug: the own-limit
// bound `from <= to_max` made strict -- 50;30 stays.
test('#928 from_min 50 with to_max 50 on from 10, to 30: the limits meet, 50;50', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, to_max: 50 }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 50, input: '50;50', options: [50, 50] });
});

// to_max 40 meets from_min 40 exactly. Bug: the own-limit bound `to >= from_min` made strict --
// 60;40 stays.
test('#928 to_max 40 with from_min 40 on from 60, to 80: the limits meet, 40;40', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: 40, from_min: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 40, input: '40;40', options: [40, 40] });
});

// The to handle's own to_min meets its to_max exactly: the window is the single value 40, the to
// handle sits inside it, and the from handle comes down to 40. Bug: the guard `to < to_min` made
// strict (`to <= to_min`) -- the from handle stays on 60 (60;40).
test('#928 to_min 40 with to_max 40 on from 60, to 80: the to handle has a one-value window, 40;40', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_min: 40, to_max: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 40, input: '40;40', options: [40, 40] });
});

// ------------------------------------------------------------------ a limit that is not a number

// validate() turns a string limit into a number, so "abc" becomes NaN, which clamps nothing
// (every comparison with NaN is false). A limit that bounds nothing must not make the re-order
// decline. Bug: the own-limit bound written as `from <= to_max` -- false against NaN, so 50;30 stays.
test('#928 a to_max that is not a number bounds nothing: from_min 50 on from 10, to 30 still gives 50;50', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, to_max: 'abc' }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 50, input: '50;50', options: [50, 50] });
});

// The mirror, on the from side. Bug: `to >= from_min` against NaN -- 60;40 stays.
test('#928 a from_min that is not a number bounds nothing: to_max 40 on from 60, to 80 still gives 40;40', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: 40, from_min: 'abc' }));
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 40, input: '40;40', options: [40, 40] });
});

// ------------------------------------------------------------------ with an interval option

// A limit against an interval that cannot hold (#894): to_max 40 pulls to below from 60, and
// min_interval 50 cannot hold anywhere with to under 40. The re-order runs first and brings from
// to 40; the interval then has no room and the limit wins. Before #928 the pair was 50;40, crossed.
// Bug: the block removed -- 50;40.
test('#928 to_max 40 with min_interval 50 on from 60, to 80: from meets to, 40;40, the interval gives way', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: 40, min_interval: 50 }));
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 40, input: '40;40', options: [40, 40] });
});

// ------------------------------------------------------------------ values mode

// In values mode from and to are entry indices and from_min is an index too: from_min 3 lifts the
// from handle onto "d" and the to handle (entry 1, "b") meets it. Bug: the block removed -- the
// from handle on "d" and the to handle on "b", d;b.
test('#928 values mode: from_min 3 on from 0, to 1 puts both handles on "d"', (t) => {
  const { slider, $input } = createSlider(t, '<input>', {
    type: 'double', values: ['a', 'b', 'c', 'd', 'e'], from: 0, to: 1, from_min: 3
  });
  assert.deepEqual(pairOf(slider, $input), { from: 3, to: 3, input: 'd;d', options: [3, 3] });
});

// ------------------------------------------------------------------ limits that contradict each other

// A handle whose own limits contradict each other has no window, so no ordered pair exists and
// the old pair stays (these three equal what the plugin built before #928). to_min 84 and to_max 20 on the to
// handle: to ends on 20 (the last clamp wins) and the from handle, on 50, is not pulled down to
// meet a to that sits below its own to_min. Bug: the `to < to_min` guard on the from handle's move
// dropped -- the from handle goes to 20 (20;20).
test('#928 to_min 84 above to_max 20 on from 50, to 80: the to handle has no window, the old 50;20 stays', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 50, to: 80, to_min: 84, to_max: 20 }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 20, input: '50;20', options: [50, 20] });
});

// The mirror: from_min 50 above from_max 40 on the from handle: from ends on 40 (the last clamp
// wins) and the to handle, on 30, is not lifted to meet a from that sits below its own from_min.
// Bug: the `from < from_min` guard on the to handle's move dropped -- the to handle goes to 40
// (40;40).
test('#928 from_min 50 above from_max 40 on from 10, to 30: the from handle has no window, the old 40;30 stays', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, from_max: 40 }));
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 30, input: '40;30', options: [40, 30] });
});

// The same through update() with an interval: built on from 75, to 29, to_min 36, to_max 20 and
// min_interval 10, then update({from: 59, to: 86, to_min: 84}) leaves the to handle with to_min 84
// above to_max 20. The to handle ends on 20 and the from handle on 10 (min_interval 10 below it),
// as before #928; without the guard the from handle was brought to 20 first and the pair read 20;20.
// Bug: the `to < to_min` guard dropped.
test('#928 update() leaving to_min 84 above to_max 20 with min_interval 10: the old 10;20 stays', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({
    from: 75, to: 29, to_min: 36, to_max: 20, min_interval: 10
  }));
  slider.update({ from: 59, to: 86, to_min: 84 });
  assert.deepEqual(pairOf(slider, $input), { from: 10, to: 20, input: '10;20', options: [10, 20] });
});

// ------------------------------------------------------------------ fixed handles

// #885's rule: a fixed handle is never the one that moves. to_fixed holds the to handle on 30,
// so the crossing from_min makes is left as it is. Bug: the fixed handle moved -- "50;50".
test('#928 to_fixed: from_min 50 on from 10, to 30 leaves the fixed to handle on 30', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, to_fixed: true }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 30, input: '50;30', options: [50, 30] });
});

// Same from the other side. Bug: the fixed from handle moved -- "40;40".
test('#928 from_fixed: to_max 40 on from 60, to 80 leaves the fixed from handle on 60', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: 40, from_fixed: true }));
  assert.deepEqual(pairOf(slider, $input), { from: 60, to: 40, input: '60;40', options: [60, 40] });
});

// The fixed handle is the one the limit moves, not the one that has to move: the limit still
// applies to it (as before) and the free handle meets it. Bug: from_fixed read as "nothing
// moves" -- "50;30".
test('#928 from_fixed does not stop the free to handle meeting a from handle that from_min moved', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 50, from_fixed: true }));
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 50, input: '50;50', options: [50, 50] });
});

// ------------------------------------------------------------------ min and max

// A from_min above max puts the from handle past the range (as it does today); the to handle
// is not lifted out of the range with it. Bug: the min..max bound skipped -- to goes to 150.
test('#928 from_min 150 on a 0..100 range: the to handle is not lifted past max', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, from_min: 150 }));
  assert.equal(slider.options.to, 30);
  assert.equal(slider.result.to, 30);
  assert.equal($input.prop('value').split(';')[1], '30');
});

// The mirror: a to_max of -5 on a 0..100 range puts the to handle below the range (as it does
// today); the from handle is not pulled out of the range with it. Bug: the min..max bound
// skipped -- the from handle goes to -5.
test('#928 to_max -5 on a 0..100 range: the from handle is not lowered past min', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 60, to: 80, to_max: -5 }));
  assert.equal(slider.options.from, 60);
  assert.equal(slider.result.from, 60);
  assert.equal($input.prop('value').split(';')[0], '60');
});

// The mirror in values mode: to_max 1 pulls the to handle (entry 4, "e") down onto "b" and the
// from handle (entry 3, "d") meets it. Bug: the block removed -- d;b.
test('#928 values mode: to_max 1 on from 3, to 4 puts both handles on "b"', (t) => {
  const { slider, $input } = createSlider(t, '<input>', {
    type: 'double', values: ['a', 'b', 'c', 'd', 'e'], from: 3, to: 4, to_max: 1
  });
  assert.deepEqual(pairOf(slider, $input), { from: 1, to: 1, input: 'b;b', options: [1, 1] });
});

// ------------------------------------------------------------------ update()

// Issue #928, third example: update({from_min: 50}) on a slider at 10;30 left 50;30 and handed
// it to onUpdate. Bug: the re-order block missing -- the payload and the input read 50;30.
test('#928 update({from_min: 50}) on 10;30: onUpdate and the input carry 50;50', (t) => {
  let updated = null;
  const { slider, $input } = createSlider(t, '<input>', double({
    from: 10, to: 30,
    onUpdate: (data) => { updated = { from: data.from, to: data.to }; }
  }));
  assert.deepEqual(pairOf(slider, $input), { from: 10, to: 30, input: '10;30', options: [10, 30] });
  slider.update({ from_min: 50 });
  assert.deepEqual(updated, { from: 50, to: 50 });
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 50, input: '50;50', options: [50, 50] });
});

// Bug: the same block, other limit, on update() -- update({to_max: 40}) on 60;80 leaves 60;40.
test('#928 update({to_max: 40}) on 60;80: onUpdate and the input carry 40;40', (t) => {
  let updated = null;
  const { slider, $input } = createSlider(t, '<input>', double({
    from: 60, to: 80,
    onUpdate: (data) => { updated = { from: data.from, to: data.to }; }
  }));
  slider.update({ to_max: 40 });
  assert.deepEqual(updated, { from: 40, to: 40 });
  assert.deepEqual(pairOf(slider, $input), { from: 40, to: 40, input: '40;40', options: [40, 40] });
});

// update() with a fixed handle keeps today's pair. Bug: the fixed check applied at build only.
test('#928 update({from_min: 50}) with to_fixed on 10;30 leaves the fixed to handle on 30', (t) => {
  const { slider, $input } = createSlider(t, '<input>', double({ from: 10, to: 30, to_fixed: true }));
  slider.update({ from_min: 50 });
  assert.deepEqual(pairOf(slider, $input), { from: 50, to: 30, input: '50;30', options: [50, 30] });
});

// ------------------------------------------------------------------ single type

// A single slider has one handle; from_min only clamps it, and the to option it was given is not
// touched. Bug: the re-order running for type single (the `o.type !== "single"` test dropped) --
// the pair 50;30 reads as crossed and to is lifted to 50.
test('#928 single slider: from_min 50 on from 10, to 30 gives from 50 and leaves to on 30', (t) => {
  let started = null;
  const { slider, $input } = createSlider(t, '<input>', {
    type: 'single', min: 0, max: 100, from: 10, to: 30, from_min: 50,
    onStart: (data) => { started = { from: data.from, to: data.to }; }
  });
  assert.equal(slider.result.from, 50);
  assert.equal(slider.result.to, 30);
  assert.equal(slider.options.to, 30);
  assert.equal($input.prop('value'), '50');
  assert.deepEqual(started, { from: 50, to: 30 });
});
