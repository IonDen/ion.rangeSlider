import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';

// #974: destroy() called from onChange, or from a page listener for the DOM change event of the
// input, threw an uncaught error on 2.6.3: the redraw (or the release) that had just called it
// went on with the fields destroy() had nulled. The value was right and nothing fired afterwards,
// so the page only saw the error. destroy() must end the slider with no error and no callback
// after it.
//
// Every row uses real input (mouse, keyboard, or touch through CDP) and reads the page after the
// container is gone: destroy() runs in the same task as the code that threw, so once the
// container is gone the error, if there is one, has been reported. Errors are collected twice, by
// a window error listener in the page and by Playwright's pageerror.
//
// Bugs caught: the click, key, tap and early press rows, the guard of callOnFinish() removed; the
// two DOM change rows, the guard of callOnChange() removed; the release rows, the guard of
// pointerUp() removed. Two rows were right on 2.6.3 (a click with destroy() from onFinish, a drag
// whose move is drawn with destroy() from onChange): they catch a line after the callbacks in
// drawHandles() that reads what destroy() nulled (`this.is_finish = this.options.disable && false;`).

const CONFIG = { min: 0, max: 100, step: 10, from: 50 };
const HANDLE = '.irs-handle.single';

/** The errors the page reported, per page object. */
const reported = new WeakMap();

test.beforeEach(async ({ page }) => {
  const list = [];
  reported.set(page, list);
  page.on('pageerror', (e) => list.push(e.message));
  await page.addInitScript(() => {
    window.__errors = [];
    window.addEventListener('error', (e) => window.__errors.push(e.message));
  });
});

/**
 * Opens the page and makes the first call of `where` ('onChange', 'onFinish', or 'change' for a
 * DOM listener) destroy the slider; with `rebuild` it then builds a new one on the same input,
 * whose callbacks are recorded as 'new onChange' and 'new onFinish'.
 */
async function openWith(page, where, { rebuild = false } = {}) {
  await open(page, CONFIG, { dom_events: '1' });
  await expect(input(page)).toHaveValue('50');
  await page.evaluate(([name, again, config]) => {
    const slider = window.__irs.slider;
    let done = false;
    window.__irs.events.length = 0;
    const end = () => {
      if (done) return;
      done = true;
      slider.destroy();
      if (!again) return;
      const record = (type) => (r) => { window.__irs.events.push({ type, from: r.from }); };
      window.jQuery('#slider').ionRangeSlider(Object.assign({}, config, {
        from: 40, onChange: record('new onChange'), onFinish: record('new onFinish')
      }));
    };
    if (name === 'change') {
      window.jQuery('#slider').on('change', end);
    } else {
      const recorded = slider.options[name];
      slider.options[name] = function (r) { recorded.call(this, r); end(); };
    }
  }, [where, rebuild, CONFIG]);
}

/** The callbacks and DOM events so far: 'onChange 20', 'dom:change 20'. */
const log = async (page) => (await events(page)).map((e) => `${e.type} ${e.type.startsWith('dom:') ? e.value : e.from}`);

const at = async (page, selector) => {
  const b = await page.locator(selector).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** The point on the track at `fraction` of its width. */
const onTrack = async (page, fraction) => {
  const b = await page.locator('.irs-line').boundingBox();
  return { x: b.x + b.width * fraction, y: b.y + b.height / 2 };
};

/** destroy() ran (a click or a key is drawn by the idle timer, which a background page can delay). */
const destroyed = (page) => expect(page.locator('.irs')).toHaveCount(0, { timeout: 15_000 });

/**
 * Asserts the end state. The log, read once the gesture is over, is what proves "no later
 * callback". No redraw is sent to the destroyed slider: after these gestures nothing is left for
 * it to draw, so it would find nothing.
 */
async function expectQuietEnd(page, value, expected) {
  await destroyed(page);
  expect(await log(page)).toEqual(expected);
  const after = await page.evaluate(() => ({
    errors: window.__errors,
    handle: !!window.jQuery.data(document.getElementById('slider'), 'ionRangeSlider')
  }));
  expect(after.errors, 'no uncaught error in the page').toEqual([]);
  expect(reported.get(page), 'no pageerror').toEqual([]);
  expect(after.handle, 'the input has no slider in its data').toBe(false);
  await expect(input(page)).toHaveValue(value);
}

/**
 * Parks the idle redraw, so that a click on the track is not drawn before the press that follows:
 * the 300 ms re-arm is held back, and the pending timer is cleared and re-armed through the wrapper.
 */
async function holdRedraw(page) {
  await page.evaluate(() => {
    const real = window.setTimeout;
    window.setTimeout = function (fn, ms) {
      if (ms === 300) return 0;
      return real.apply(window, arguments);
    };
    window.__irs.slider.updateScene();
  });
}

/**
 * Parks the animation frame of a held press, so that a move is not drawn before the release: the
 * pending frame is cancelled and re-armed through the wrapper, which drops it.
 */
async function holdFrame(page) {
  await page.evaluate(() => {
    window.requestAnimationFrame = function () { return 0; };
    window.__irs.slider.updateScene();
  });
}

/** Fails (never skips) unless the last move, or the click on the track, is still waiting to be drawn. */
async function expectUndrawn(page, before) {
  expect(await at(page, HANDLE), 'the handle is still drawn where it was').toEqual(before);
  expect(await input(page).inputValue(), 'the input still shows the old value').toBe('50');
  expect(await log(page), 'nothing has fired yet').toEqual([]);
}

test.describe(`destroy() from a callback (#974, ${LABEL})`, () => {
  // The first page a WebKit worker opens can take most of the default 20 s on a loaded machine
  // (measured: 19.7 s for the first row).
  test.describe.configure({ timeout: 60_000 });

  for (const [where, name, expected] of [
    ['onChange', 'onChange', ['dom:change 20', 'dom:input 20', 'onChange 20']],
    ['onFinish', 'onFinish', ['dom:change 20', 'dom:input 20', 'onChange 20', 'onFinish 20']],
    // The input event of the same value change still arrives, as on 2.6.3.
    ['change', 'a DOM change listener', ['dom:change 20', 'dom:input 20']]
  ]) {
    test(`a click on the track, destroy() from ${name}: no error and no later callback`, async ({ page }) => {
      await openWith(page, where);
      const p = await onTrack(page, 0.2);
      await page.mouse.click(p.x, p.y);
      await expectQuietEnd(page, '20', expected);
    });
  }

  test('an arrow key, destroy() from onChange: no error and no later callback', async ({ page }) => {
    await openWith(page, 'onChange');
    await page.locator('.irs-line').focus();
    await page.keyboard.press('ArrowRight');
    await expectQuietEnd(page, '60', ['dom:change 60', 'dom:input 60', 'onChange 60']);
  });

  for (const [where, name, expected] of [
    ['onChange', 'onChange', ['dom:change 70', 'dom:input 70', 'onChange 70']],
    ['change', 'a DOM change listener', ['dom:change 70', 'dom:input 70']]
  ]) {
    test(`a drag whose move is drawn, destroy() from ${name}: no error and no later callback, the release included`, async ({ page }) => {
      await openWith(page, where);
      const h = await at(page, HANDLE);
      const p = await onTrack(page, 0.7);
      await page.mouse.move(h.x, h.y);
      await page.mouse.down();
      await page.mouse.move(p.x, h.y);
      await destroyed(page);
      await page.mouse.move(p.x + 50, h.y);
      await page.mouse.up();
      await expectQuietEnd(page, '70', expected);
    });
  }

  // The press draws the click itself, so destroy() runs inside the mousedown.
  test('a press on the handle before the click on the track is drawn, destroy() from onChange: no error and no later callback', async ({ page }) => {
    await openWith(page, 'onChange');
    const h = await at(page, HANDLE);
    const p = await onTrack(page, 0.2);
    await holdRedraw(page);
    await page.mouse.click(p.x, p.y);
    await expectUndrawn(page, h);
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await destroyed(page);
    await page.mouse.up();
    await expectQuietEnd(page, '20', ['dom:change 20', 'dom:input 20', 'onChange 20']);
  });

  test('a release that draws the last move of a drag, destroy() from onChange: no error and no later callback', async ({ page }) => {
    await openWith(page, 'onChange');
    const h = await at(page, HANDLE);
    const p = await onTrack(page, 0.7);
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await holdFrame(page);
    await page.mouse.move(p.x, h.y);
    await expectUndrawn(page, h);
    await page.mouse.up();
    await expectQuietEnd(page, '70', ['dom:change 70', 'dom:input 70', 'onChange 70']);
  });

  // Bug caught: a guard in callOnFinish() that asks whether the input has a slider, not whether
  // this one is alive (`if (!$.data(this.$cache.input[0], "ionRangeSlider"))`): the input has the
  // new one, so the old slider goes on and throws. Only the new slider may answer the second click.
  test('a click, destroy() and a new slider from onChange: the new slider answers the next click, the old one stays silent', async ({ page }) => {
    await openWith(page, 'onChange', { rebuild: true });
    let p = await onTrack(page, 0.2);
    await page.mouse.click(p.x, p.y);
    await expect(input(page), 'the new slider starts on its own from').toHaveValue('40', { timeout: 15_000 });
    await expect(page.locator('.irs-line')).toHaveCount(1);
    expect(await log(page)).toEqual(['dom:change 20', 'dom:input 20', 'onChange 20']);

    p = await onTrack(page, 0.8);
    await page.mouse.click(p.x, p.y);
    await expect(input(page)).toHaveValue('80', { timeout: 15_000 });
    expect(await page.evaluate(() => window.__errors), 'no uncaught error in the page').toEqual([]);
    expect(reported.get(page), 'no pageerror').toEqual([]);
    expect(await log(page)).toEqual([
      'dom:change 20', 'dom:input 20', 'onChange 20',
      'dom:change 80', 'dom:input 80', 'new onChange 80', 'new onFinish 80'
    ]);
  });

  test.describe('touch', () => {
    test.use({ hasTouch: true });

    /** Real touch input through CDP: touch(type, x, y), with no point for touchEnd. */
    async function touchInput(page) {
      const cdp = await page.context().newCDPSession(page);
      return (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }]
      });
    }

    test('a tap on the track, destroy() from onChange: no error and no later callback', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
      await openWith(page, 'onChange');
      const touch = await touchInput(page);
      const p = await onTrack(page, 0.2);
      await touch('touchStart', p.x, p.y);
      await touch('touchEnd');
      await expectQuietEnd(page, '20', ['dom:change 20', 'dom:input 20', 'onChange 20']);
    });

    test('a lift that draws the last move of a touch drag, destroy() from onChange: no error and no later callback', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
      await openWith(page, 'onChange');
      const touch = await touchInput(page);
      const h = await at(page, HANDLE);
      const p = await onTrack(page, 0.7);
      await touch('touchStart', h.x, h.y);
      await holdFrame(page);
      await touch('touchMove', p.x, h.y);
      await expectUndrawn(page, h);
      await touch('touchEnd');
      await expectQuietEnd(page, '70', ['dom:change 70', 'dom:input 70', 'onChange 70']);
    });
  });
});
