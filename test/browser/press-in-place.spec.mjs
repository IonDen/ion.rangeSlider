import { test, expect } from '@playwright/test';
import { open, events, input, drag, LABEL } from './helpers.mjs';

// #935: a press on a handle, a value label or the bar (drag_interval) that is released without
// the pointer leaving its position changes nothing and fires one onFinish. On {min: 0.5, max:
// 10.5, step: 1, from: 5} 2.6.1 took the handle from 5 to 6 on such a press and fired the
// change, input and onChange callbacks; a handle that stood on a step position (the whole-min
// reference rows) held its value.
//
// The rows press with the real mouse (move, down, up at one whole-pixel point) and read what the
// page shows: the input, the box of the handle, the label text, and the callbacks recorded after
// the press. Each press first proves it hit what it aims at: the element under the point is the
// pressed element (every press), and the rows that pass `hover` also check that the handle shows
// state_hover while the button is down (the half-step and reference handle and label rows and the
// to handle; the bar of a drag_interval pair has no such class, and the two presses of the
// drag-then-press row rely on the element check alone), so a press on the track cannot pass for
// one on a handle. onFinish is fired by the release, after the redraw it
// forces, so waiting for it waits for the very moment the value used to change. The 400 ms wait
// after it outlasts the idle render poll (300 ms), so a recompute that came later would show too.
//
// Bug these catch: the release forcing the redraw on a press that never moved (pointerUp()'s
// `if (this.pointer_moved) {` made unconditional): the value goes to 6 (2;5 to 3;6 on the bar).
// The rows with a move that changes only y (by one pixel, which is what a hand does: the pointer
// drifts and the page sees a mousemove at the same x) catch pointerMove() calculating on a move
// event that reports the press x (its `x === this.press_x` guard disabled with the release guard
// intact). Neither Chromium nor WebKit sends a mousemove of its own after a mousedown (measured),
// so those rows move the mouse themselves and assert that a mousemove reached the document.

const HALF = { min: 0.5, max: 10.5, step: 1 };
const WHOLE = { min: 0, max: 10, step: 1 };

/** Everything the press must leave alone: the input, the handles' boxes and the label texts. */
async function shown(page, handles) {
  const boxes = [];
  for (const selector of handles) boxes.push(await page.locator(selector).boundingBox());
  const labels = await page.locator('.irs-single, .irs-from, .irs-to').allTextContents();
  return { value: await input(page).inputValue(), boxes, labels };
}

/** The callbacks recorded since `from` events were there, by type. */
const since = async (page, from) => (await events(page)).slice(from).map((e) => e.type);

/**
 * Moves to the centre of `selector` (rounded to whole pixels), checks the press will hit it,
 * presses, checks the press reached the plugin (`hover`, a handle that shows state_hover while the
 * button is down), optionally moves the mouse by one pixel in y only (`drift`, same x) and asserts
 * that a mousemove reached the document, and releases.
 */
async function pressInPlace(page, selector, { hover, drift } = {}) {
  const b = await page.locator(selector).boundingBox();
  const x = Math.round(b.x + b.width / 2);
  const y = Math.round(b.y + b.height / 2);
  await page.evaluate(() => {
    window.__moves = 0;
    document.addEventListener('mousemove', () => { window.__moves++; }, true);
  });
  await page.mouse.move(x, y);
  const hit = await page.evaluate(([px, py, sel]) => {
    const el = document.elementFromPoint(px, py);
    return !!el && !!el.closest(sel);
  }, [x, y, selector]);
  expect(hit, `the point (${x}, ${y}) is on ${selector}`).toBe(true);
  await page.mouse.down();
  if (hover) await expect(page.locator(hover)).toHaveClass(/state_hover/);
  if (drift) {
    const before = await page.evaluate(() => window.__moves);
    await page.mouse.move(x, y + 1);
    expect(await page.evaluate(() => window.__moves), 'a mousemove reached the document').toBeGreaterThan(before);
  }
  await page.mouse.up();
}

/**
 * A touch press on `selector` released in place, through real touch dispatch (CDP, Chromium only,
 * the pattern of touchDrag() in helpers.mjs): touchStart, four touchMoves, touchEnd. With
 * `drift` the touchMoves change only y (by one pixel), and a counter asserts that touchmove
 * events reached the document.
 */
async function touchPressInPlace(page, selector, { drift }) {
  const b = await page.locator(selector).boundingBox();
  const x = Math.round(b.x + b.width / 2);
  const y = Math.round(b.y + b.height / 2);
  await page.evaluate(() => {
    window.__touchmoves = 0;
    document.addEventListener('touchmove', () => { window.__touchmoves++; }, { capture: true, passive: true });
  });
  const cdp = await page.context().newCDPSession(page);
  const point = (py) => [{ x, y: py, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(y) });
  for (let i = 0; i < 4; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(drift ? y + 1 : y) });
  }
  if (drift) expect(await page.evaluate(() => window.__touchmoves), 'a touchmove reached the document').toBeGreaterThan(0);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** Waits for the one onFinish the release fires, then for the idle render poll to pass. */
async function released(page, from) {
  await expect.poll(async () => (await since(page, from)).filter((t) => t === 'onFinish').length).toBe(1);
  await page.waitForTimeout(400);
}

test.describe(`a press that does not move the pointer (#935, ${LABEL})`, () => {
  for (const [name, selector] of [['the handle', '.irs-handle.single'], ['the value label', '.irs-single']]) {
    test(`a press on ${name} of a slider with a rounded min leaves 5 and fires one onFinish`, async ({ page }) => {
      await open(page, { type: 'single', from: 5, ...HALF });
      await expect(input(page)).toHaveValue('5');
      const was = await shown(page, ['.irs-handle.single']);
      const count = (await events(page)).length;

      await pressInPlace(page, selector, { hover: '.irs-handle.single' });
      await released(page, count);

      expect(await shown(page, ['.irs-handle.single'])).toEqual(was);
      expect(await since(page, count)).toEqual(['onFinish']);
      expect((await events(page)).pop()).toMatchObject({ type: 'onFinish', from: 5, from_percent: 45 });
    });
  }

  // Bug caught: pointerMove() calculating on a move event at the press x (a hand's drift in y
  // only; the engines send none by themselves), the release guard intact: the value goes to 6
  // before the release.
  for (const [name, selector] of [['the handle', '.irs-handle.single'], ['the value label', '.irs-single']]) {
    test(`a press on ${name}, a move that changes only y, then the release leaves 5 and fires one onFinish`, async ({ page }) => {
      await open(page, { type: 'single', from: 5, ...HALF });
      await expect(input(page)).toHaveValue('5');
      const was = await shown(page, ['.irs-handle.single']);
      const count = (await events(page)).length;

      await pressInPlace(page, selector, { hover: '.irs-handle.single', drift: true });
      await released(page, count);

      expect(await shown(page, ['.irs-handle.single'])).toEqual(was);
      expect(await since(page, count)).toEqual(['onFinish']);
    });
  }

  // Characterization (green on 87015df too): the reference sliders (a whole min) are what the rows
  // above are measured against. Bug caught: a fix that drops the onFinish of a press in place
  // (`callOnFinish()` of pointerUp() skipped when nothing moved).
  for (const [name, selector] of [['the handle', '.irs-handle.single'], ['the value label', '.irs-single']]) {
    test(`the reference slider (a whole min) holds 5 on a press on ${name}, as it did before`, async ({ page }) => {
      await open(page, { type: 'single', from: 5, ...WHOLE });
      const was = await shown(page, ['.irs-handle.single']);
      const count = (await events(page)).length;

      await pressInPlace(page, selector, { hover: '.irs-handle.single' });
      await released(page, count);

      expect(await shown(page, ['.irs-handle.single'])).toEqual(was);
      expect(await since(page, count)).toEqual(['onFinish']);
    });
  }

  test('the reference slider (a whole min) holds 2;5 on a press on the bar of a drag_interval pair, as it did before', async ({ page }) => {
    await open(page, { type: 'double', from: 2, to: 5, drag_interval: true, ...WHOLE });
    const handles = ['.irs-handle.from', '.irs-handle.to'];
    const was = await shown(page, handles);
    const count = (await events(page)).length;

    await pressInPlace(page, '.irs-bar');
    await released(page, count);

    expect(await shown(page, handles)).toEqual(was);
    expect(await since(page, count)).toEqual(['onFinish']);
  });

  // The second row of each pair moves the mouse by one pixel in y between down and up (bug
  // caught: pointerMove() calculating on a move event at the press x, the release guard intact).
  for (const drift of [false, true]) {
    const move = drift ? ', a move that changes only y, then the release' : '';
    test(`a press on the bar of a drag_interval slider${move} leaves 2;5 and fires one onFinish`, async ({ page }) => {
      await open(page, { type: 'double', from: 2, to: 5, drag_interval: true, ...HALF });
      await expect(input(page)).toHaveValue('2;5');
      const handles = ['.irs-handle.from', '.irs-handle.to'];
      const was = await shown(page, handles);
      const count = (await events(page)).length;

      await pressInPlace(page, '.irs-bar', { drift });
      await released(page, count);

      expect(await shown(page, handles)).toEqual(was);
      expect(await since(page, count)).toEqual(['onFinish']);
    });

    test(`a press on the to handle of a double slider${move} leaves 2;5`, async ({ page }) => {
      await open(page, { type: 'double', from: 2, to: 5, ...HALF });
      const handles = ['.irs-handle.from', '.irs-handle.to'];
      const was = await shown(page, handles);
      const count = (await events(page)).length;

      await pressInPlace(page, '.irs-handle.to', { hover: '.irs-handle.to', drift });
      await released(page, count);

      expect(await shown(page, handles)).toEqual(was);
      expect(await since(page, count)).toEqual(['onFinish']);
    });
  }

  // Bug caught: the same release redraw on the touch path (touchstart / touchmove / touchend go
  // through the same pointerDown / pointerMove / pointerUp), and pointerMove() calculating on a
  // touchmove at the press x. Real touch dispatch is CDP, which only Chromium offers (see
  // touchDrag() in helpers.mjs). The second row's touchMoves change only y by one pixel and a
  // counter asserts that they reached the document.
  for (const drift of [false, true]) {
    test(`a touch press that stays on the handle${drift ? ', with touch moves that change only y,' : ''} leaves 5 and fires one onFinish`, async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
      await open(page, { type: 'single', from: 5, ...HALF });
      await expect(input(page)).toHaveValue('5');
      const was = await shown(page, ['.irs-handle.single']);
      const count = (await events(page)).length;

      await touchPressInPlace(page, '.irs-handle.single', { drift });
      await released(page, count);

      expect(await shown(page, ['.irs-handle.single'])).toEqual(was);
      expect(await since(page, count)).toEqual(['onFinish']);
    });
  }

  // Bug caught: a release that skips its redraw after a real drag (`if (false) { this.force_redraw
  // = true; }` in pointerUp()): the drag to a limit that stands between two steps ends with the
  // result at the limit (74 %) and the handle drawn where the last move tick left it (short of
  // it). The handle's box must be where the reported percent puts it.
  test('a drag to a limit between two steps leaves the handle drawn where its percent says', async ({ page }) => {
    await open(page, { type: 'single', min: 0, max: 10, step: 1, from: 7, from_max: 7.4 });
    const count = (await events(page)).length;
    await drag(page, '.irs-handle.single', 0.1);
    await released(page, count);

    const finish = (await events(page)).pop();
    expect(finish).toMatchObject({ type: 'onFinish', from: 7 });
    expect(finish.from_percent).toBeGreaterThan(73);
    const line = await page.locator('.irs-line').boundingBox();
    const handle = await page.locator('.irs-handle.single').boundingBox();
    const expected = line.x + finish.from_percent / 100 * (line.width - handle.width);
    expect(Math.abs(handle.x - expected), `the handle is at ${handle.x}, ${finish.from_percent} % puts it at ${expected}`).toBeLessThan(2);
  });

  // Bug caught: a guard that leaves the press "in place" for good (the moved state never set by
  // a real drag, or a drag that ends the press without moving the value): a real drag after the
  // press, and a second press after the drag, must behave as before.
  test('a real drag after a press in place still moves the handle and snaps to a step', async ({ page }) => {
    await open(page, { type: 'single', from: 5, ...HALF });
    let count = (await events(page)).length;
    await pressInPlace(page, '.irs-handle.single');
    await released(page, count);
    await expect(input(page)).toHaveValue('5');

    count = (await events(page)).length;
    await drag(page, '.irs-handle.single', 0.2);
    await expect.poll(async () => (await since(page, count)).filter((t) => t === 'onFinish').length).toBe(1);
    const dragged = Number(await input(page).inputValue());
    expect(dragged).toBeGreaterThan(5);
    expect(Number.isInteger(dragged)).toBe(true);
    expect((await since(page, count)).includes('onChange')).toBe(true);

    // The press after the drag is in place again.
    const was = await shown(page, ['.irs-handle.single']);
    count = (await events(page)).length;
    await pressInPlace(page, '.irs-handle.single');
    await released(page, count);
    expect(await shown(page, ['.irs-handle.single'])).toEqual(was);
    expect(await since(page, count)).toEqual(['onFinish']);
  });
});
