import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSlider } from './helpers.mjs';

// #973: a container width change (or showing a slider that was built hidden)
// is picked up on the next redraw (up to 300 ms later). A press that arrives
// in that gap must drag the handle just as the same press does after the
// redraw.

function stubGeometry(slider, state) {
  slider.$cache.rs.outerWidth = function () { return state.track; };
  slider.$cache.rs.offset = function () { return { left: 0 }; };
  if (slider.$cache.s_single) {
    slider.$cache.s_single.outerWidth = function () { return state.track ? state.handle : 0; };
  }
  if (slider.$cache.s_from) {
    slider.$cache.s_from.outerWidth = function () { return state.track ? state.handle : 0; };
  }
  if (slider.$cache.s_to) {
    slider.$cache.s_to.outerWidth = function () { return state.track ? state.handle : 0; };
  }
}

function handleCenterX(track_px, handle_px, value, min, max) {
  const ratio = (value - min) / (max - min);
  return Math.round(handle_px / 2 + ratio * (track_px - handle_px));
}

function drag(slider, target, start_x, end_x) {
  slider.pointerDown(target, { pageX: start_x, preventDefault: function () {} });
  slider.pointerMove({ pageX: end_x });
  slider.drawHandles();
  slider.pointerUp({ target: slider.$cache.cont[0] });
}

test('single slider: press after resize before redraw matches press after redraw (#973)', (t) => {
  const opts = { min: 0.5, max: 10.5, step: 1, from: 5.5 };
  const changes_before = [];
  const finishes_before = [];
  const changes_after = [];
  const finishes_after = [];

  const a = createSlider(t, '<input>', Object.assign({}, opts, {
    onChange: (d) => changes_before.push(d.from),
    onFinish: (d) => finishes_before.push(d.from)
  })).slider;
  const b = createSlider(t, '<input>', Object.assign({}, opts, {
    onChange: (d) => changes_after.push(d.from),
    onFinish: (d) => finishes_after.push(d.from)
  })).slider;

  const state_a = { track: 400, handle: 16 };
  const state_b = { track: 400, handle: 16 };
  stubGeometry(a, state_a);
  stubGeometry(b, state_b);
  a.drawHandles();
  b.drawHandles();

  // Both resize to 600 px; only twin `b` gets the redraw before the press.
  state_a.track = 600;
  state_b.track = 600;
  b.drawHandles();

  const initial = b.result.from;
  const start_x = handleCenterX(600, 16, initial, 0.5, 10.5);
  const end_x = handleCenterX(600, 16, 9, 0.5, 10.5);

  drag(a, 'single', start_x, end_x);
  drag(b, 'single', start_x, end_x);

  assert.notEqual(b.result.from, initial, 'control press after redraw must move the handle');
  assert.equal(a.result.from, b.result.from, 'press before redraw must reach the same value');
  assert.deepEqual(changes_before, changes_after);
  assert.deepEqual(finishes_before, finishes_after);
});

test('single slider built hidden: press after container is shown before first redraw drags (#973)', (t) => {
  const opts = { min: 0.5, max: 10.5, step: 1, from: 5.5 };
  const changes_before = [];
  const finishes_before = [];
  const changes_after = [];
  const finishes_after = [];

  const a = createSlider(t, '<input>', Object.assign({}, opts, {
    onChange: (d) => changes_before.push(d.from),
    onFinish: (d) => finishes_before.push(d.from)
  })).slider;
  const b = createSlider(t, '<input>', Object.assign({}, opts, {
    onChange: (d) => changes_after.push(d.from),
    onFinish: (d) => finishes_after.push(d.from)
  })).slider;

  assert.equal(a.coords.w_rs_old, 0);
  stubGeometry(a, { track: 600, handle: 16 });
  stubGeometry(b, { track: 600, handle: 16 });
  b.drawHandles();

  const initial = b.result.from;
  const start_x = handleCenterX(600, 16, initial, 0.5, 10.5);
  const end_x = handleCenterX(600, 16, 2, 0.5, 10.5);

  drag(a, 'single', start_x, end_x);
  drag(b, 'single', start_x, end_x);

  assert.notEqual(b.result.from, initial);
  assert.equal(a.result.from, b.result.from, 'first press after reveal must drag the handle');
  assert.deepEqual(changes_before, changes_after);
  assert.deepEqual(finishes_before, finishes_after);
});

test('double slider with drag_interval: bar drag after resize before redraw moves both handles (#973)', (t) => {
  const { slider } = createSlider(t, '<input>', {
    type: 'double',
    min: 0,
    max: 100,
    step: 1,
    from: 20,
    to: 50,
    drag_interval: true
  });
  const state = { track: 400, handle: 16 };
  stubGeometry(slider, state);
  slider.drawHandles();

  state.track = 600;
  const start_x = handleCenterX(600, 16, 35, 0, 100);
  const end_x = handleCenterX(600, 16, 55, 0, 100);

  drag(slider, 'both', start_x, end_x);

  assert.equal(slider.result.from, 40);
  assert.equal(slider.result.to, 70);
});

test('press in place while resize is waiting leaves value unchanged and fires no onChange (#973, #935)', (t) => {
  const changes = [];
  const finishes = [];
  const { slider } = createSlider(t, '<input>', {
    min: 0.5,
    max: 10.5,
    step: 1,
    from: 5.5,
    onChange: (data) => changes.push(data.from),
    onFinish: (data) => finishes.push(data.from)
  });
  const state = { track: 400, handle: 16 };
  stubGeometry(slider, state);
  slider.drawHandles();

  const initial = slider.result.from;
  state.track = 600;
  const press_x = handleCenterX(600, 16, initial, 0.5, 10.5);

  slider.pointerDown('single', { pageX: press_x, preventDefault: function () {} });
  slider.pointerUp({ target: slider.$cache.cont[0] });

  assert.equal(slider.result.from, initial);
  assert.deepEqual(changes, []);
  assert.deepEqual(finishes, [initial]);
});
