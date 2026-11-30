import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createSlider } from './helpers.mjs';

// #883: readme "Callback data": from_value and to_value are "the entry at this index when
// values is used (null on a slider without values)". updateFrom() and updateTo() tested
// `if (this.options.values)`, which is true for the empty array validate() leaves on a
// slider without values, and then read `this.options.values[this.result.from]` from that
// empty array: the first update() or reset() turned both fields undefined, and nothing
// wrote them back, so every later onChange and onFinish carried undefined too. Since
// #888/#897 calcResult() is the only writer of both fields, with the same
// `values.length` guard and a null for a slider without values.
//
// Each callback hands out the same result object, rewritten in place, so the recorder
// copies the two fields at the moment the callback runs; what a test reads afterwards is
// what that callback's handler saw.
//
// jsdom has no layout (see helpers.mjs). Since #888/#897 calc()'s "base" pass (build,
// update(), reset()) settles the pair and writes result without a width, and only the drawing
// waits for one; the drag rows stub the slider to 600 px with 16 px handles, the pattern
// drag-end-callbacks.test.mjs uses, and then drive the real pointerDown / pointerMove /
// pointerUp code. Real geometry and rendering belong to the browser suite
// (test/browser/contract/callbacks.spec.mjs).

const TYPES = ['single', 'double'];

const PLAIN = {
  single: { type: 'single', min: 0, max: 100, from: 30, step: 1 },
  double: { type: 'double', min: 0, max: 100, from: 30, to: 70, step: 1 }
};

// Strings, so an entry can never be mistaken for its index.
const ENTRIES = ['a', 'b', 'c', 'd', 'e'];
const VALUES = {
  single: { type: 'single', values: ENTRIES, from: 1 },
  double: { type: 'double', values: ENTRIES, from: 1, to: 3 }
};
// to_value of each VALUES slider after an update() that keeps its `to`.
const LAST_TO = { single: 'e', double: 'd' };

/**
 * Callbacks that copy what each handler saw, in firing order. onInit is recorded only when
 * asked for, so the rows that list every event since the build keep their onStart-only list.
 */
function recorder(withInit) {
  const events = [];
  const record = (type) => (data) => {
    events.push({ type, from: data.from, from_value: data.from_value, to_value: data.to_value });
  };
  const options = {
    onStart: record('onStart'),
    onChange: record('onChange'),
    onFinish: record('onFinish'),
    onUpdate: record('onUpdate')
  };
  if (withInit) options.onInit = record('onInit');
  return { events, options };
}

/** The events recorded since `n`, as the two fields under test. */
const valueFields = (rec, n) => rec.events.slice(n).map((e) => ({ type: e.type, from_value: e.from_value, to_value: e.to_value }));

/**
 * Give the current DOM a 600 px track and 16 px handles, then settle one draw so the
 * resize it looks like is not mistaken for the drag. update() and reset() rebuild the
 * DOM, so this runs again after either.
 */
function prime(slider) {
  const $c = slider.$cache;
  $c.rs.outerWidth = () => 600;
  $c.rs.offset = () => ({ left: 0 });
  for (const handle of [$c.s_single, $c.s_from, $c.s_to]) {
    if (handle) handle.outerWidth = () => 16;
  }
  slider.drawHandles();
}

/**
 * Drag the single handle (or the from handle) to real percent `real` and release it.
 * The press lands exactly on the handle, so the pointer's offset from the handle stays 0
 * and the move converts straight to the value at `real`.
 */
function dragFromTo(slider, real) {
  prime(slider);
  const single = slider.options.type === 'single';
  const fake = single ? slider.coords.p_single_fake : slider.coords.p_from_fake;
  slider.pointerDown(single ? 'single' : 'from', { pageX: fake / 100 * 600, preventDefault() {} });
  slider.pointerMove({ pageX: slider.convertToFakePercent(real) / 100 * 600 });
  slider.pointerUp({});
}

// ------------------------------------------------------------ a slider without values

for (const type of TYPES) {
  // Green before and after the #883 fix: the constructor's result object starts both
  // fields at null, and nothing writes them before onStart on a slider without values.
  // Mutation caught: the constructor's result object -> `from_value: null,` becomes
  // `from_value: undefined,` (or `to_value: null,` becomes `to_value: undefined,`).
  test(`${type}, no values: onStart carries from_value and to_value null (#883)`, (t) => {
    const rec = recorder();
    createSlider(t, '<input>', { ...PLAIN[type], ...rec.options });
    assert.deepEqual(valueFields(rec, 0), [{ type: 'onStart', from_value: null, to_value: null }]);
  });

  // Red before the fix: onUpdate carried undefined/undefined.
  // Mutation caught: calcResult() -> the type's `if (this.options.values.length) {` becomes
  // `if (this.options.values) {` (the truthiness check #883 fixed), and both fields come
  // back undefined.
  test(`${type}, no values: update({ from }) hands onUpdate from_value and to_value null (#883)`, (t) => {
    const rec = recorder();
    const { slider } = createSlider(t, '<input>', { ...PLAIN[type], ...rec.options });
    const n = rec.events.length;

    slider.update({ from: 40 });

    assert.equal(rec.events.at(-1).from, 40, 'setup: update() must have moved from to 40');
    assert.deepEqual(valueFields(rec, n), [{ type: 'onUpdate', from_value: null, to_value: null }]);
  });

  // Red before the fix, for the same reason: reset() rewrites the result through
  // updateResult() and then runs update().
  // Mutation caught: the truthiness check back in calcResult(), as above.
  test(`${type}, no values: reset() hands onUpdate from_value and to_value null (#883)`, (t) => {
    const rec = recorder();
    const { slider } = createSlider(t, '<input>', { ...PLAIN[type], ...rec.options });
    const n = rec.events.length;

    slider.reset();

    assert.deepEqual(valueFields(rec, n), [{ type: 'onUpdate', from_value: null, to_value: null }]);
  });

  // Red before the fix: calc() writes neither field on a slider without values, so the
  // undefined left by update() or reset() reached every later onChange and onFinish.
  // Mutation caught: the truthiness check back in calcResult(), as above.
  test(`${type}, no values: a drag after update() and reset() hands onChange and onFinish from_value and to_value null (#883)`, (t) => {
    const rec = recorder();
    const { slider } = createSlider(t, '<input>', { ...PLAIN[type], ...rec.options });
    slider.update({ from: 40 });
    slider.reset();
    const n = rec.events.length;

    dragFromTo(slider, 60);

    assert.equal(slider.result.from, 60, 'setup: the drag must land on 60');
    assert.deepEqual(valueFields(rec, n), [
      { type: 'onChange', from_value: null, to_value: null },
      { type: 'onFinish', from_value: null, to_value: null }
    ]);
  });

  // A slider that leaves values mode through update() is a slider without values from
  // then on, and its fields go back to null; before the fix they came back undefined, and
  // a fix without the null branch would keep the last entry.
  // Mutation caught: calcResult() -> the type's no-values `this.result.from_value = null;`
  // deleted, and from_value keeps "b" (its `to_value` twin leaves to_value on its entry).
  // This is the only row that catches it: a slider built without values starts at null
  // and would stay there.
  test(`${type}: update({ values: [] }) leaves values mode with from_value and to_value null (#883)`, (t) => {
    const rec = recorder();
    const { slider } = createSlider(t, '<input>', { ...VALUES[type], ...rec.options });
    // Guard: the fields must hold entries before the update, or a missing null branch
    // would have nothing stale to keep and this row would prove nothing. Since #888/#897
    // calc()'s widthless "base" pass writes them at init too, and the update() below writes
    // them once more.
    slider.update({ from: 1 });
    assert.equal(rec.events.at(-1).from_value, 'b', 'setup: values mode must report the entry first');
    // The entry at `to`: 3 on the double slider, and max (4) on a single one, which
    // validate() gives the `to` it was never set. calc()'s widthless "base" pass
    // (calcResult()) writes it on this update().
    assert.equal(rec.events.at(-1).to_value, LAST_TO[type], 'setup: to_value must hold its entry first');
    const n = rec.events.length;

    slider.update({ values: [], min: 0, max: 100, from: 40, to: 70 });

    assert.equal(rec.events.at(-1).from, 40, 'setup: the update must leave values mode');
    assert.deepEqual(valueFields(rec, n), [{ type: 'onUpdate', from_value: null, to_value: null }]);
  });
}

// -------------------------------------------------------------------------- values mode

// Values mode is untouched by #883; these rows are green before and after the fix.

// Mutation caught (single): calcResult() -> the single type's
// `this.result.from_value = this.options.values[this.result.from];` deleted, and the drag
// reports from_value null instead of "c". Double: the same line deleted from the double
// type's branch. Its to_value twin is caught here too (to_value stays null), and by the next
// row, which is the one that moves the to handle.
test('single, values mode: a drag before any update() hands onChange and onFinish the entry', (t) => {
  const rec = recorder();
  const { slider } = createSlider(t, '<input>', { ...VALUES.single, ...rec.options });
  const n = rec.events.length;

  dragFromTo(slider, 50);

  assert.equal(slider.result.from, 2, 'setup: the drag must land on index 2');
  assert.deepEqual(rec.events.slice(n).map((e) => [e.type, e.from_value]), [
    ['onChange', 'c'],
    ['onFinish', 'c']
  ]);
});

test('double, values mode: a drag before any update() hands onChange and onFinish the entries', (t) => {
  const rec = recorder();
  const { slider } = createSlider(t, '<input>', { ...VALUES.double, ...rec.options });
  const n = rec.events.length;

  dragFromTo(slider, 50);

  assert.equal(slider.result.from, 2, 'setup: the drag must land on index 2');
  assert.deepEqual(valueFields(rec, n), [
    { type: 'onChange', from_value: 'c', to_value: 'd' },
    { type: 'onFinish', from_value: 'c', to_value: 'd' }
  ]);
});

// The row that moves the to handle, so to_value has to follow it to a new entry.
// Mutation caught: calcResult() -> the double type's
// `this.result.to_value = this.options.values[this.result.to];` deleted, and the drag reports
// to_value null instead of "e".
test('double, values mode: a drag of the to handle before any update() hands onChange and onFinish the new to entry', (t) => {
  const rec = recorder();
  const { slider } = createSlider(t, '<input>', { ...VALUES.double, ...rec.options });
  const n = rec.events.length;

  prime(slider);
  slider.pointerDown('to', { pageX: slider.coords.p_to_fake / 100 * 600, preventDefault() {} });
  slider.pointerMove({ pageX: slider.convertToFakePercent(100) / 100 * 600 });
  slider.pointerUp({});

  assert.equal(slider.result.to, 4, 'setup: the drag must land on index 4');
  assert.deepEqual(valueFields(rec, n), [
    { type: 'onChange', from_value: 'b', to_value: 'e' },
    { type: 'onFinish', from_value: 'b', to_value: 'e' }
  ]);
});

// Mutation caught: calcResult() -> the single type's
// `this.result.from_value = this.options.values[this.result.from];` becomes
// `this.result.from_value = null;` (a fix for #883 that forgot values mode), and onUpdate
// reports from_value null; in the double type the same change to
// `this.result.to_value = this.options.values[this.result.to];` reds the double row.
test('single, values mode: update() hands onUpdate the entry, and a later drag the next one', (t) => {
  const rec = recorder();
  const { slider } = createSlider(t, '<input>', { ...VALUES.single, ...rec.options });
  const n = rec.events.length;

  slider.update({ from: 3 });
  dragFromTo(slider, 25);

  assert.deepEqual(rec.events.slice(n).map((e) => [e.type, e.from, e.from_value]), [
    ['onUpdate', 3, 'd'],
    ['onChange', 1, 'b'],
    ['onFinish', 1, 'b']
  ]);
});

test('double, values mode: update() hands onUpdate the entries', (t) => {
  const rec = recorder();
  const { slider } = createSlider(t, '<input>', { ...VALUES.double, ...rec.options });
  const n = rec.events.length;

  slider.update({ from: 0, to: 4 });

  assert.deepEqual(valueFields(rec, n), [{ type: 'onUpdate', from_value: 'a', to_value: 'e' }]);
});

// reset() goes back to the from and to the slider was created or last updated with, and
// hands onUpdate the entries there, not the ones the drag left.
// Mutation caught: the same `= null;` change in calcResult() as above.
test('single, values mode: reset() after a drag hands onUpdate the entry it goes back to', (t) => {
  const rec = recorder();
  const { slider } = createSlider(t, '<input>', { ...VALUES.single, ...rec.options });
  dragFromTo(slider, 75);
  assert.equal(rec.events.at(-1).from_value, 'd', 'setup: the drag must land on "d"');
  const n = rec.events.length;

  slider.reset();

  assert.deepEqual(rec.events.slice(n).map((e) => [e.type, e.from, e.from_value]), [['onUpdate', 1, 'b']]);
});

test('double, values mode: reset() after a drag hands onUpdate the entries it goes back to', (t) => {
  const rec = recorder();
  const { slider } = createSlider(t, '<input>', { ...VALUES.double, ...rec.options });
  dragFromTo(slider, 50);
  assert.equal(rec.events.at(-1).from_value, 'c', 'setup: the drag must land on "c"');
  const n = rec.events.length;

  slider.reset();

  assert.deepEqual(valueFields(rec, n), [{ type: 'onUpdate', from_value: 'b', to_value: 'd' }]);
});

// ------------------------------------------------------------------------------- #909
//
// calc()'s single branch wrote from_pretty (and from_value, in values mode) but never
// touched to_pretty or to_value -- updateTo() (run by update()/reset()) wrote both for
// every type. So a single slider's callback data had no to_pretty, and in values mode
// to_value stayed the constructor's null, until the first update() or reset() wrote
// them -- and then kept whatever updateTo() last wrote even through later drags and key
// presses, because result is one object mutated in place. Since #888/#897 calcResult()
// writes all of them, for every type, and is their only writer.
//
// These rows were written while jsdom never completed calc() at construction (see
// helpers.mjs: $cache.rs.outerWidth() is 0 until a test stubs it, same as prime()/
// dragFromTo() above do); since #888/#897 the widthless "base" pass writes result there too.
// The keys half of the contract (onStart's keys matching the readme's list) is the browser
// suite's callbacks spec (test/browser/contract/callbacks.spec.mjs). These rows read the
// state right after prime()'s settle draw -- the first calc() with a width, before any
// update() or reset() -- and a key press for the onChange/onFinish comparison, matching the
// file's other "before any update()" rows above.

test('single, no values: to_pretty before any update() matches what update() computes (#909)', (t) => {
  const { slider } = createSlider(t, '<input>', { ...PLAIN.single });
  prime(slider);

  const beforeUpdate = slider.result.to_pretty;
  // Guard: calc() must have actually written the field, or the row below would
  // trivially pass by comparing two undefineds.
  assert.notEqual(beforeUpdate, undefined, 'setup: to_pretty must be set before any update()');

  slider.update({});

  assert.equal(beforeUpdate, slider.result.to_pretty);
});

test('single, values mode: to_value before any update() matches what update() computes (#909)', (t) => {
  const { slider } = createSlider(t, '<input>', { ...VALUES.single });
  prime(slider);

  const beforeUpdate = slider.result.to_value;
  // Guard: anchor to the real entry, not just "equal to itself" -- a slider stuck
  // at null both before and after update() would otherwise pass this row for the
  // wrong reason.
  // Mutation caught: calcResult() -> the single type's
  // `this.result.to_value = this.options.values[this.result.to];` deleted, and to_value stays
  // the constructor's null.
  assert.equal(beforeUpdate, LAST_TO.single, 'setup: to_value must already hold the entry before any update()');
  // Independent of the to_value guard above: calc()'s values-mode branch has its own
  // to_pretty line (this.result.to_pretty = this.options.p_values[this.result.to]),
  // never exercised by another assertion in this file. ENTRIES' last entry is 'e',
  // non-numeric, so validate()'s prettify pass (see the p_values loop) leaves it as
  // the plain string 'e' -- the literal here, not a value read back from the slider.
  assert.equal(slider.result.to_pretty, 'e', "setup: to_pretty must already hold the entry's formatted text before any update()");

  slider.update({});

  assert.equal(beforeUpdate, slider.result.to_value);
});

// calc()'s single branch wrote no to_percent either (same cause as to_pretty/to_value
// above): it stayed at the constructor's 0 until the first update() or reset(), when
// updateTo() (then) wrote convertToPercent(to). Three configs: the default to (max, 100), an
// explicit to that is not max (40), and values mode (last index, 100 again) -- each
// guard is the number itself, not a value read back from the slider.
// Mutation caught: the new to_percent line removed from calc()'s single branch -- all
// three rows below read the constructor's stale 0 before update() and 100/40/100 after,
// so beforeUpdate no longer equals the post-update value.
test('single, no values: to_percent before any update() matches what update() computes (#909)', (t) => {
  const { slider } = createSlider(t, '<input>', { ...PLAIN.single });
  prime(slider);

  const beforeUpdate = slider.result.to_percent;
  assert.equal(beforeUpdate, 100, 'setup: to_percent must already be 100 (the default to, at max) before any update()');

  slider.update({});

  assert.equal(beforeUpdate, slider.result.to_percent);
});

test('single, no values, to: 40: to_percent before any update() matches what update() computes (#909)', (t) => {
  const { slider } = createSlider(t, '<input>', { ...PLAIN.single, to: 40 });
  prime(slider);

  const beforeUpdate = slider.result.to_percent;
  assert.equal(beforeUpdate, 40, 'setup: to_percent must already be 40 before any update()');

  slider.update({});

  assert.equal(beforeUpdate, slider.result.to_percent);
});

test('single, values mode: to_percent before any update() matches what update() computes (#909)', (t) => {
  const { slider } = createSlider(t, '<input>', { ...VALUES.single });
  prime(slider);

  const beforeUpdate = slider.result.to_percent;
  assert.equal(beforeUpdate, 100, 'setup: to_percent must already be 100 (the last index) before any update()');

  slider.update({});

  assert.equal(beforeUpdate, slider.result.to_percent);
});

// This test's slider is PLAIN.single -- no values -- so only calc()'s no-values twin
// (`this.result.to_pretty = this._prettify(this.result.to);`) runs for it; the
// values-mode to_pretty line sits behind `if (this.options.values.length)`, which is
// false here and never executes. Proven below (see the report): removing the no-values
// twin reds this test; removing the values-mode line leaves it green.
// Mutation caught: the no-values twin's to_pretty line removed from calcResult()'s single
// branch. Since #888/#897 onUpdate runs through calcResult() too, so all three payloads
// lose the key together and the key sets stay equal; the check of onChange's to fields at
// the end is what reds (to_pretty undefined).
test('single, no values: onChange, onFinish and onUpdate carry the same keys after a key press (#909)', (t) => {
  const keysOf = (data) => Object.keys(data).sort();
  const seen = [];
  const { slider } = createSlider(t, '<input>', {
    ...PLAIN.single,
    onChange: (data) => seen.push(['onChange', keysOf(data), { to_percent: data.to_percent, to_pretty: data.to_pretty, to_value: data.to_value }]),
    onFinish: (data) => seen.push(['onFinish', keysOf(data)]),
    onUpdate: (data) => seen.push(['onUpdate', keysOf(data)])
  });
  prime(slider);

  // Arms keyboard control exactly like a real focus does (#742), then moves the
  // handle one step right -- a real calc() through the single branch, same code
  // path a drag or a click on the line would take.
  slider.pointerFocus({});
  assert.equal(slider.target, 'single', 'setup: a fresh focus must arm the single handle');
  slider.key('keyboard', { which: 39, preventDefault: function () {} }); // ArrowRight
  slider.drawHandles();

  slider.update({});

  assert.deepEqual(seen.map((e) => e[0]), ['onChange', 'onFinish', 'onUpdate'], 'setup: exactly these three callbacks must fire, in this order');
  const onChangeKeys = seen[0][1];
  const onFinishKeys = seen[1][1];
  const onUpdateKeys = seen[2][1];
  assert.deepEqual(onChangeKeys, onUpdateKeys);
  // A single slider's to is max (100): its position, its text and, without values, a null entry.
  assert.deepEqual(seen[0][2], { to_percent: 100, to_pretty: '100', to_value: null });
  assert.deepEqual(onFinishKeys, onUpdateKeys);
});

// double is untouched by #909 -- calc()'s double branch already wrote to_pretty/to_value
// (that's how #883 found double already carried to_pretty from the start). Green before
// and after the fix; pinned by a mutation, since nothing else in this file checks
// from_pretty/to_pretty together against literal values for a slider that has not yet
// been updated.
// Mutation caught (proven, not just asserted -- see the report): calc()'s double branch
// -- `this.result.to_pretty = this._prettify(this.result.to);` commented out -- reds
// to_pretty: undefined against the pinned '70'.
test('double, no values: from_pretty/to_pretty/from_value/to_value are pinned after the first draw, before any update() (#909)', (t) => {
  const { slider } = createSlider(t, '<input>', { ...PLAIN.double });
  prime(slider);

  assert.deepEqual(
    {
      from: slider.result.from,
      to: slider.result.to,
      from_pretty: slider.result.from_pretty,
      to_pretty: slider.result.to_pretty,
      from_value: slider.result.from_value,
      to_value: slider.result.to_value
    },
    {
      from: 30,
      to: 70,
      from_pretty: '30',
      to_pretty: '70',
      from_value: null,
      to_value: null
    }
  );
});

// ------------------------------------------------------------------------- #888, #897
//
// readme "Callback data": from_percent, from_pretty ("FROM formatted") and, in values mode,
// from_value ("the entry at this index") describe where the handle stands, and the input
// carries the value (the entry, not the index, in values mode). A slider built inside a
// display:none container has no width at init. calc(), which settled the pair and wrote all of
// these, returned before any of it while the slider had no width, and init() wrote the input
// and fired onStart and onInit all the same. So such a slider reported what validate() left:
// from_percent and to_percent 0, no from_pretty or to_pretty (#897), from_value and to_value
// null in values mode, with an empty input (single) or the text "null;null" (double) (#888),
// and a from_min between two entries left from on an index that is no entry at all. All of it
// changed on the first render after the container was shown.
//
// jsdom has no layout at all (helpers.mjs), so every slider built here is in exactly the state
// of one built hidden on a jQuery build that measures a hidden track as 0 (3.3 and later). The
// rows run on the npm jQuery (3.7.1) and on the vendored 1.8.3: in jsdom both measure no width.
// What a slider built VISIBLE reports for the same options is the oracle (the browser suite's
// layout spec and the combination tests compare the two directly): from_value and to_value are
// the entries at from and to, a single slider's to is max (its to fields are written since
// #909), the formatted text is the user's prettify applied to the value, and the percents are
// the values' positions on the track.

const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const JQUERY_1_8_3 = readFileSync(new URL('../vendor/jquery-1.8.3.js', import.meta.url), 'utf8');

/** createSlider() on the vendored jQuery 1.8.3 instead of the npm build. */
function createSlider183(t, html, options) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  window.eval(JQUERY_1_8_3);
  const $ = window.jQuery;
  assert.equal($.fn.jquery, '1.8.3', 'setup: the vendored build must be jQuery 1.8.3');
  window.eval(PLUGIN);
  const $input = $('input').first();
  let slider;
  t.after(() => { if (slider && slider.input) slider.destroy(); window.close(); });
  $input.ionRangeSlider(options);
  slider = $.data($input[0], 'ionRangeSlider');
  return { window, $, $input, slider };
}

const BUILDS = {
  '3.7.1': (t, options) => createSlider(t, '<input>', options),
  '1.8.3': (t, options) => createSlider183(t, '<input>', options)
};

for (const [jquery, build] of Object.entries(BUILDS)) {
  // Red before the fix: the input held "" and both callbacks carried from_value null.
  // Mutations caught: calc() -> the widthless pass's `this.calcResult();` deleted (input "",
  // from_value null); its `if (this.target === "base") {` made `if (false) {` (the same);
  // calcResult() -> the single type's `this.result.to_value = ...` line deleted (to_value null
  // in onStart and onInit while the input, a single slider's, stays right).
  test(`single, values mode, no width at init (jQuery ${jquery}): the input holds the entry at once, and onStart and onInit carry it (#888)`, (t) => {
    const rec = recorder(true);
    const { slider, $input } = build(t, { ...VALUES.single, ...rec.options });
    assert.equal(slider.coords.w_rs, 0, 'setup: the slider must have no width, as one built hidden');

    assert.equal($input.prop('value'), 'b');
    assert.deepEqual(valueFields(rec, 0), [
      { type: 'onStart', from_value: 'b', to_value: 'e' },
      { type: 'onInit', from_value: 'b', to_value: 'e' }
    ]);
  });

  // Red before the fix: the input held the text "null;null".
  // Mutations caught: calc() -> the widthless pass's `this.calcResult();` deleted (input
  // "null;null"); calcResult() -> the double type's to_value line deleted (input "b;null").
  test(`double, values mode, no width at init (jQuery ${jquery}): the input holds both entries at once, and onStart and onInit carry them (#888)`, (t) => {
    const rec = recorder(true);
    const { slider, $input } = build(t, { ...VALUES.double, ...rec.options });
    assert.equal(slider.coords.w_rs, 0, 'setup: the slider must have no width, as one built hidden');

    assert.equal($input.prop('value'), 'b;d');
    assert.deepEqual(valueFields(rec, 0), [
      { type: 'onStart', from_value: 'b', to_value: 'd' },
      { type: 'onInit', from_value: 'b', to_value: 'd' }
    ]);
  });

  // #897: the formatted text is written at build, through the user's prettify, as a visible
  // build writes it. Red before the fix: both fields were missing from onStart and onInit.
  // Mutations caught: calc() -> the widthless pass's `this.calcResult();` deleted (both
  // missing); calcResult() -> the single type's
  // `this.result.from_pretty = this._prettify(this.result.from);` deleted (single row), the
  // double type's `this.result.to_pretty = this._prettify(this.result.to);` deleted (double row).
  test(`single, no width at init (jQuery ${jquery}): onStart and onInit carry from_pretty and to_pretty through prettify (#897)`, (t) => {
    const seen = [];
    const record = (type) => (data) => seen.push([type, data.from_pretty, data.to_pretty]);
    const { slider } = build(t, {
      min: 0, max: 100, from: 30, prettify: (n) => n + ' u', onStart: record('onStart'), onInit: record('onInit')
    });
    assert.equal(slider.coords.w_rs, 0, 'setup: the slider must have no width, as one built hidden');

    assert.deepEqual(seen, [['onStart', '30 u', '100 u'], ['onInit', '30 u', '100 u']]);
  });

  test(`double, no width at init (jQuery ${jquery}): onStart and onInit carry from_pretty and to_pretty through prettify (#897)`, (t) => {
    const seen = [];
    const record = (type) => (data) => seen.push([type, data.from_pretty, data.to_pretty]);
    const { slider } = build(t, {
      type: 'double', min: 0, max: 100, from: 30, to: 70, prettify: (n) => n + ' u',
      onStart: record('onStart'), onInit: record('onInit')
    });
    assert.equal(slider.coords.w_rs, 0, 'setup: the slider must have no width, as one built hidden');

    assert.deepEqual(seen, [['onStart', '30 u', '70 u'], ['onInit', '30 u', '70 u']]);
  });

  // The percents are the values' positions on the track (min 0 % to max 100 %), not 0. Red
  // before the fix: both were 0 in onStart and onInit.
  // Mutation caught: calc() -> the widthless pass's `this.calcBaseReal();` deleted, and the
  // percents are read from positions nothing computed.
  test(`no width at init (jQuery ${jquery}): onStart carries from_percent and to_percent as positions on the track`, (t) => {
    const seen = [];
    const record = (type) => (data) => seen.push([type, data.from_percent, data.to_percent]);
    build(t, { type: 'double', min: 0, max: 200, from: 50, to: 150, onStart: record('onStart') });
    build(t, { values: ENTRIES, from: 1, onStart: record('onStart') });

    assert.deepEqual(seen, [['onStart', 25, 75], ['onStart', 25, 100]]);
  });

  // A from_min between two entries (index 2.4): validate() clamps from onto 2.4, and the pass
  // that settles the pair converts it back onto the scale, entry 2 ("30"), as a visible build
  // does (which entry it lands on is #882's question, not this one: the oracle is the visible
  // build). Red before the fix: from 2.4, from_value null, input "null;null".
  // Mutation caught: calcResult() -> the double type's
  // `this.result.from = this.convertToValue(this.coords.p_from_real);` deleted, and from stays
  // on validate()'s 2.4 (from_value undefined, input "undefined;40").
  test(`double, values mode, a from_min between two entries, no width at init (jQuery ${jquery}): from lands on an entry (#888)`, (t) => {
    const rec = recorder(true);
    const { $input } = build(t, {
      type: 'double', values: ['10', '20', '30', '40', '50'], from: 1, to: 3, from_min: 2.4, ...rec.options
    });

    assert.equal($input.prop('value'), '30;40');
    assert.deepEqual(rec.events.map((e) => [e.type, e.from, e.from_value, e.to_value]), [
      ['onStart', 2, 30, 40],
      ['onInit', 2, 30, 40]
    ]);
  });
}
