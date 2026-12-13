import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';

// #968: a click on the track sets the new value at once, but the slider draws it on its next
// redraw (the idle timer, up to 300 ms later) and the click's callbacks wait for that draw. A
// press on the handle that arrives in that gap used to calculate the click's value a second time
// from the pointer position. On {min: 0.5, max: 10.5, step: 1, from: 5.5}, a click at 20 % of the
// track gives 3 and the early press and release took it to 4, with onFinish fired twice for 4.
//
// The gap is a few milliseconds wide against a timer that fires every 300 ms at a phase the test
// does not control, so the rows hold the idle redraw back (a setTimeout wrapper that parks the
// 300 ms re-arm, then a call of updateScene() that clears the timer already pending), send the
// click and the press with the real mouse, and prove on the page that the press lands in the gap:
// right before it, the handle is still drawn where it was and the input still shows the old
// value, or the test fails (it never skips). The redraw is let go afterwards and the rows send three
// redraws by hand (a timer in a page that is not in front can be throttled for seconds, which is
// how a first version that waited for the timer failed on WebKit with several workers) before they
// read the result, so a recomputation that came with the next redraw would show too. Each row
// compares the early press with the same gesture on a fresh load where the click is drawn first
// (the late press), not with literals alone.
//
// Two ways the early press changed the value: a value between two step positions was rounded a
// second time (R1), and on a drag_interval slider whose two value labels are merged into one the
// press on that label undid the click (the merged label row; no rounding involved).

const R1 = { type: 'single', min: 0.5, max: 10.5, step: 1, from: 5.5 };
const INTERVAL = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 3, to: 8, drag_interval: true };
// Values on the step grid, the two value labels merged into one (2 % of the track apart).
const MERGED = { type: 'double', min: 0, max: 100, step: 1, from: 40, to: 42, drag_interval: true };

/** Parks the idle redraw: the pending timer is cleared and the 300 ms re-arm is held back. */
async function holdRedraw(page) {
  await page.evaluate(() => {
    const slider = window.__irs.slider;
    window.__real_setTimeout = window.setTimeout;
    window.setTimeout = function (fn, ms) {
      if (ms === 300) return 0;
      return window.__real_setTimeout.apply(window, arguments);
    };
    // Clears the timer that is pending and re-arms it through the wrapper above, which parks it.
    slider.updateScene();
  });
}

/**
 * The redraw the idle timer would make, sent by hand `times` times (state, not time: a timer in
 * a page that is not in front can be throttled for seconds). Lets a held redraw go first.
 */
async function redrawNow(page, times = 1) {
  await page.evaluate((n) => {
    if (window.__real_setTimeout) window.setTimeout = window.__real_setTimeout;
    for (let i = 0; i < n; i++) window.__irs.slider.updateScene();
  }, times);
}

const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** Moves the mouse to `p`, proves `selector` is under it, presses, optionally moves by `moveBy` px, optionally releases. */
async function pressAt(page, selector, p, { release = true, moveBy = 0 } = {}) {
  await page.mouse.move(p.x, p.y);
  const hit = await page.evaluate(([px, py, sel]) => {
    const el = document.elementFromPoint(px, py);
    return !!el && !!el.closest(sel);
  }, [p.x, p.y, selector]);
  expect(hit, `the point (${p.x}, ${p.y}) is on ${selector}`).toBe(true);
  await page.mouse.down();
  if (moveBy) await page.mouse.move(p.x + moveBy, p.y, { steps: 6 });
  if (release) await page.mouse.up();
}

/**
 * One gesture on a fresh load: a click on the track at `fraction` of its width, a press on
 * `selector`, optionally a move, the release; returns the input and the callbacks since the load.
 *
 * Early (the default): the idle redraw is held back and the press is sent where `selector` is
 * still drawn, and the test FAILS (never skips) unless the page proves the press is in the gap:
 * the element is drawn where it was, the input shows the old value and no callback has fired for
 * the click. Late: the click is drawn first (its callbacks have fired), then `selector` is pressed
 * where it is now. Either way the result is read after three more redraws, sent by hand.
 */
async function gesture(page, config, selector, fraction, { late = false, moveBy = 0 } = {}) {
  await open(page, config);
  const target = page.locator(selector);
  const line = await page.locator('.irs-line').boundingBox();
  const old = await target.boundingBox();
  const start = await input(page).inputValue();
  const clickAt = { x: line.x + line.width * fraction, y: line.y + line.height / 2 };
  let count;
  if (late) {
    count = (await events(page)).length;
    await page.mouse.click(clickAt.x, clickAt.y);
    await redrawNow(page);
    expect((await events(page)).length, 'the click is drawn (its callbacks fired)').toBeGreaterThan(count);
    await pressAt(page, selector, centre(await target.boundingBox()), { moveBy });
    await redrawNow(page, 3);
  } else {
    await holdRedraw(page);
    count = (await events(page)).length;
    await page.mouse.click(clickAt.x, clickAt.y);
    expect(await target.boundingBox(), `${selector} is still drawn where it was when the press is sent`).toEqual(old);
    expect(await input(page).inputValue(), 'the input still shows the value from before the click').toBe(start);
    expect((await events(page)).length, 'no callback has fired for the click yet').toBe(count);
    await pressAt(page, selector, centre(old), { moveBy });
    await redrawNow(page, 3);
  }
  const log = (await events(page)).slice(count).map((e) => `${e.type} ${e.from};${e.to}`);
  return { value: await input(page).inputValue(), log };
}

test.describe(`a press right after a click on the track (#968, ${LABEL})`, () => {
  // Each row loads the page twice (the early press and the late reference), and the first page a
  // WebKit worker opens can take more than half of the default 20 s when five workers start at
  // once (measured with --repeat-each 3).
  test.describe.configure({ timeout: 60_000 });

  // Bug caught: pointerDown() running over a click that is not drawn yet (the fix removed): the
  // press and release take 3 to 4 and onFinish fires twice for 4.
  test('a press and release on the handle before the click is drawn leaves what a press after the redraw leaves: 3, and 3 stays', async ({ page }) => {
    const late = await gesture(page, R1, '.irs-handle.single', 0.2, { late: true });
    expect(late.value, 'setup: the late press leaves 3').toBe('3');
    const early = await gesture(page, R1, '.irs-handle.single', 0.2);
    expect(early.value).toBe('3');
    expect(early.log).toEqual(['onChange 3;10.5', 'onFinish 3;10.5', 'onFinish 3;10.5']);
    expect(early.log).toEqual(late.log);
    // Nothing recalculates it with the next redraw.
    await redrawNow(page);
    await expect(input(page)).toHaveValue('3');
  });

  // Same, on the value label and with a click at 70 % (a click alone leaves 8; the early press
  // took it to 9).
  test('a press and release on the value label before a click at 70 % is drawn leaves what a press after the redraw leaves: 8', async ({ page }) => {
    const late = await gesture(page, R1, '.irs-single', 0.7, { late: true });
    expect(late.value, 'setup: the late press leaves 8').toBe('8');
    const early = await gesture(page, R1, '.irs-single', 0.7);
    expect(early.value).toBe('8');
    expect(early.log).toEqual(late.log);
  });

  // Bug caught: the same on the interval of a drag_interval slider (target "both"): the early
  // press moved the interval by a step on the old path (7;10.5 became 6;10.5).
  test('a press and release on the interval of a drag_interval slider before the click is drawn leaves what a press after the redraw leaves', async ({ page }) => {
    const late = await gesture(page, INTERVAL, '.irs-bar', 0.8, { late: true });
    expect(late.value, 'setup: the late press leaves 7;10.5').toBe('7;10.5');
    const early = await gesture(page, INTERVAL, '.irs-bar', 0.8);
    expect(early.value).toBe('7;10.5');
    expect(early.log).toEqual(late.log);
  });

  // The merged value label of a drag_interval slider: here the press undid the click with no
  // rounding involved (values on the step grid). Bug caught: the fix removed (the press recentres
  // the interval on the press position and the click's 10;12 becomes 40;42 again), or the draw
  // skipped for the shared label's null target.
  test('a press and release on the merged value label of a drag_interval slider before the click is drawn leaves what a press after the redraw leaves', async ({ page }) => {
    await open(page, MERGED);
    await expect(page.locator('.irs-single'), 'setup: the two value labels are shown as one').toBeVisible();
    await expect(page.locator('.irs-from')).toBeHidden();
    await expect(page.locator('.irs-to')).toBeHidden();
    const late = await gesture(page, MERGED, '.irs-single', 0.1, { late: true });
    expect(late.value, 'setup: the click moved the interval and the late press left it').not.toBe('40;42');
    const early = await gesture(page, MERGED, '.irs-single', 0.1);
    expect(early.value).toBe(late.value);
    expect(early.log).toEqual(late.log);
  });

  // Characterization (green before the fix): a press in the gap that then moves is a drag, as it
  // was, and it ends where the same drag after the redraw ends, with the same callbacks. Bug
  // caught: a fix that leaves the drag inert (the press dropped, the click drawn and the drag
  // state cleared): the handle does not follow the mouse and the value stays 3.
  test('a press on the handle before the click is drawn, then a drag to the right, ends where the same drag after the redraw ends', async ({ page }) => {
    const late = await gesture(page, R1, '.irs-handle.single', 0.2, { late: true, moveBy: 150 });
    expect(Number(late.value), 'setup: the late drag moved the handle right of the click').toBeGreaterThan(3);
    const early = await gesture(page, R1, '.irs-handle.single', 0.2, { moveBy: 150 });
    expect(early.value).toBe(late.value);
    // The drag's intermediate onChange calls depend on how many animation frames drew during the
    // move (WebKit drew one more frame in the early run once), so the comparison is the click's
    // callbacks first, the drag's last onChange and the final onFinish, and the count of onFinish.
    const shape = (log) => ({ head: log.slice(0, 2), tail: log.slice(-2), finishes: log.filter((e) => e.startsWith('onFinish')).length });
    expect(shape(early.log)).toEqual(shape(late.log));
    expect(shape(late.log).head).toEqual(['onChange 3;10.5', 'onFinish 3;10.5']);
  });
});
