import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// #958: fitStepValue() looked at the three step positions around a position with
// `for (j = m0 - 1; j <= m0 + 1; j++)`. Once the step index m0 is +-Infinity, or about 2^53 or
// more in size (either direction), `j++` no longer changes j, `j <= m0 + 1` stays true and the
// loop never ends: the page freezes. The fit applies to a scale with a negative min that has more
// decimals than the step. Three ways in, each with its own rows below: a per-handle limit far
// outside the value range, a `to` far outside it in single type (build and update()), and a
// value range of more than 2^53 steps, where the position can be inside the range. The fit now
// visits the three positions by offset.
//
// The red state of this bug is an endless synchronous loop, which an in-process test cannot
// report: it would block the runner's own event loop and hang the whole run instead of failing.
// Every row therefore builds the slider in a CHILD PROCESS (fixtures/build-child.mjs, the same
// jsdom setup as the other unit tests) that is killed after 10 s. A green row takes about a quarter
// of a second (a child start plus jsdom); a killed child is the red state, and the message says so.
//
// Bug caught by every row except the control: the loop in fitStepValue() counting with `j++` from
// m0 - 1 again (the child never exits). The control row (limits that cut nothing) passes before
// and after the fix; if it is red too, the machine is too slow for the 10 s, not the loop.
// The row on a range of more than 2^53 steps also catches the old loop kept behind a guard that
// returns early for a position outside 0..100 %; the two rows on the first index the old loop
// cannot leave (one per direction) catch it behind a size guard such as `m0 + 1 === m0`; the
// `convert` row catches it behind the 0..100 % guard together with a guard on a value that
// converts to its own position. The rows pin these forms, not every guard one could stack in
// front of the old loop: a fixed set of settings cannot.

const CHILD = fileURLToPath(new URL('./fixtures/build-child.mjs', import.meta.url));
const KILL_AFTER_MS = 10000;

/** Builds the slider in a child process; fails the row with the real cause when it does not return a result. */
function build(job) {
  const r = spawnSync(process.execPath, [CHILD, JSON.stringify(job)], { encoding: 'utf8', timeout: KILL_AFTER_MS });
  if (r.error && r.error.code === 'ETIMEDOUT') {
    assert.fail(`killed after ${KILL_AFTER_MS / 1000} s: the child never finished its build, update() or conversion (if the control row is red too, the machine is too slow, not the loop)`);
  }
  if (r.error) assert.fail(`the child failed: ${r.error.message}`);
  if (r.signal !== null) assert.fail(`the child was killed by ${r.signal} before it finished; stderr: ${r.stderr}`);
  if (r.status !== 0) assert.fail(`the child crashed with status ${r.status}; stderr: ${r.stderr}`);
  try {
    return JSON.parse(r.stdout);
  } catch (e) {
    return assert.fail(`the child printed no parsable result (${e.message}); stdout: ${JSON.stringify(r.stdout)}; stderr: ${r.stderr}`);
  }
}

// The #958 scale: min -0.05 has more decimals than step 0.1. 1e17 is far past 2^53 steps of 0.1.
const SINGLE = { min: -0.05, max: 0.25, step: 0.1, type: 'single', from: 0 };
// A start value that is no step position (those are -0.05, 0.05, 0.15, 0.25) but a value a step
// position reports (0.05 is reported as 0.1), so the rows below do not depend on how 0 is rounded.
const ON_STEP = { min: -0.05, max: 0.25, step: 0.1, from: 0.1 };
const DOUBLE = { min: -0.05, max: 0.25, step: 0.1, type: 'double', from: 0, to: 0.2 };

// Way in 1: a per-handle limit far outside the range. 1e17 is finite and past 2^53 steps.
test('#958: a from_min of 1e17 (finite, past 2^53 steps) finishes the build, the from handle goes to max', () => {
  assert.deepEqual(build({ build: Object.assign({}, SINGLE, { from_min: 1e17 }) }), { value: '0.25', from: 0.25, to: 0.25 });
});

// "-1e400" is a string that coerces to -Infinity, which the loop skips through `j <= 0`.
test('#958: a from_max of "-1e400" (-Infinity) finishes the build, the from handle goes to min', () => {
  assert.deepEqual(
    build({ build: { min: -83.85, max: -79.85, step: 0.2, from: -83, from_max: '-1e400' } }),
    { value: '-83.85', from: -83.85, to: -79.85 }
  );
});

// "1e400" is +Infinity, which the loop skips through `p >= 100`.
test('#958: a from_min of "1e400" (+Infinity) finishes the build, the from handle goes to max', () => {
  assert.deepEqual(build({ build: Object.assign({}, SINGLE, { from_min: '1e400' }) }), { value: '0.25', from: 0.25, to: 0.25 });
});

// The first step index the old loop cannot leave, one row per direction. On this scale the step
// index of a value is (value + 0.05) / 0.1. Going up, index 2^53 - 1 is the first where the old
// loop hangs: its last position, m0 + 1, is 2^53, past which `j++` changes nothing. The start
// value 900719925474099 sits on that index. Going down, a limit of -900719925474099.5 is index
// -2^53 - 2, the first one the old loop cannot leave on that side. A size guard that is right
// going up and loose going down, such as `m0 >= 9007199254740991 || m0 < -1e16`, passes one of the
// two rows, not both (`m0 + 1 === m0` passes neither).
test('#958: a start value at step index 2^53 - 1 finishes the build and stays where it was given', () => {
  assert.deepEqual(
    build({ build: { min: -0.05, max: 1e15, step: 0.1, from: 900719925474099 } }),
    { value: '900719925474099', from: 900719925474099, to: 1e15 }
  );
});

test('#958: a from_max at step index -2^53 - 2 finishes the build, the from handle goes to min', () => {
  assert.deepEqual(
    build({ build: Object.assign({}, SINGLE, { from_max: -900719925474099.5 }) }),
    { value: '-0.05', from: -0.05, to: 0.25 }
  );
});

// The double type's other limits, asserting only the handle the limit acts on (the other
// handle's value is the #958 rounding of its start value, not what this row is about).
test('#958: a double type slider with to_min 1e17 finishes the build, the to handle goes to max', () => {
  assert.equal(build({ build: Object.assign({}, DOUBLE, { to_min: 1e17 }) }).to, 0.25);
});

test('#958: a double type slider with from_max -1e17 finishes the build, the from handle goes to min', () => {
  assert.equal(build({ build: Object.assign({}, DOUBLE, { from_max: -1e17 }) }).from, -0.05);
});

// Control, green before the fix too: to_min -1e17 and to_max 1e17 limit nothing, so the to handle
// stays where it started. It pins that the fix leaves a harmless limit alone.
test('#958: to_min -1e17 and to_max 1e17 (limits that cut nothing) leave the to handle where it started (control)', () => {
  assert.equal(build({ build: Object.assign({}, DOUBLE, { to_min: -1e17, to_max: 1e17 }) }).to, 0.2);
});

// update() runs the same conversion on a slider that built normally.
test('#958: update({from_min: 1e17}) on a slider that built normally finishes, the from handle goes to max', () => {
  assert.deepEqual(
    build({ build: SINGLE, update: { from_min: 1e17 } }),
    { value: '0.25', from: 0.25, to: 0.25 }
  );
});

// Way in 2: a `to` far outside the range on a single type slider. result.to stays 1e17 (as in
// 2.6.0 in a browser), an older quirk outside this change, so only the from handle and the input
// value are asserted. (2.6.0 in a browser builds this from as 0.25: the drift #958 fixed, not the
// loop.)
test('#958: a single type slider built with to: 1e17 finishes the build, the from handle stays on 0.1', () => {
  const r = build({ build: Object.assign({}, ON_STEP, { to: 1e17 }) });
  assert.equal(r.value, '0.1');
  assert.equal(r.from, 0.1);
});

test('#958: update({to: 1e17}) on a built single type slider finishes, the from handle stays on 0.1', () => {
  const r = build({ build: ON_STEP, update: { to: 1e17 } });
  assert.equal(r.value, '0.1');
  assert.equal(r.from, 0.1);
});

// Way in 3: a value range of more than 2^53 steps (1e16 / 0.1 = 1e17), with the start value
// inside it. The position is about 50 %, so a guard that skips positions outside 0..100 % cannot
// save the old loop here.
test('#958: a value range of more than 2^53 steps with a start value inside it finishes the build', () => {
  assert.deepEqual(
    build({ build: { min: -0.05, max: 1e16, step: 0.1, from: 5e15 } }),
    { value: '5000000000000000', from: 5e15, to: 1e16 }
  );
});

// The grid converts the positions of its ticks, so it reaches the loop even when the start value
// is on min (on the old code the child never returned).
test('#958: a grid on a value range of more than 2^53 steps finishes the build, the from handle stays on min', () => {
  assert.deepEqual(
    build({ build: { min: -0.05, max: 1e16, step: 0.1, from: -0.05, grid: true } }),
    { value: '-0.05', from: -0.05, to: 1e16 }
  );
});

// A position that is no value's own, which is what a key press, a click or a drag converts:
// 50.000000000000014 % is not the position of 5e15 (50 %), so a guard that returns the computed
// value whenever the value converts back to its own position does not help the old loop here.
test('#958: converting a position that is no value\'s own on a range of more than 2^53 steps finishes', () => {
  assert.deepEqual(
    build({ build: { min: -0.05, max: 1e16, step: 0.1, from: 5e15 }, convert: [50.000000000000014] }).converted,
    [5000000000000001]
  );
});
