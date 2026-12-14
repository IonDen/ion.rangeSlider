import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSlider } from './helpers.mjs';

// #974: destroy() called from onChange on a click on the track threw
// "Cannot read properties of null (reading 'type')". The redraw that fired onChange went
// on after the callback returned: it wrote the input and fired onFinish on the slider
// destroy() had just torn down (options and input are null by then).
//
// jsdom has no layout, so the geometry is stubbed the way track-click-handle.test.mjs
// does it, and the click goes through the real pointerClick() -> calc(), then drawHandles() as the next frame runs it.

function primeGeometry(slider) {
  slider.$cache.rs.outerWidth = function () { return 600; };
  slider.$cache.rs.offset = function () { return { left: 0 }; };
  slider.$cache.s_single.outerWidth = function () { return 16; };
  slider.drawHandles();
}

test('destroy() from onChange on a track click neither throws nor fires onFinish (#974)', (t) => {
  const calls = [];
  const { slider, $input } = createSlider(t, '<input>', {
    min: 0,
    max: 100,
    from: 30,
    onChange: function () {
      calls.push('change');
      $input.data('ionRangeSlider').destroy();
    },
    onFinish: function () {
      calls.push('finish');
    },
  });
  primeGeometry(slider);

  assert.doesNotThrow(() => {
    slider.pointerClick('click', { pageX: 300, preventDefault: function () {} });
    // The animation frame that redraws after the click, run by hand.
    slider.drawHandles();
  });
  assert.deepEqual(calls, ['change'], 'no callback of the slider fires after destroy()');
  assert.equal(slider.input, null, 'the slider is destroyed');
});
