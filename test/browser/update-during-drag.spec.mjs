import { test, expect } from '@playwright/test';
import { open, events, eventTypes, input, drag, LABEL } from './helpers.mjs';

// #969: update() during a drag. Two defects, both measured in a browser on 2.6.1:
//
//   1. update({disable: true}) while the button is down leaves a slider that never sees the release
//      (a disabled slider binds no handler). is_active and dragging stayed true, so after
//      update({disable: false}) the next mouseup anywhere on the page fired the old drag's onFinish.
//   2. A press on the bar of a drag_interval slider raises min_interval to the interval's width and
//      the release put the old setting back, over whatever update() had been given:
//      update({min_interval: 10}) came back as the old 5.
//
// The tests use the real mouse and, in the last one, real touch input through CDP. Each negative
// ("no onFinish at the unrelated release") is read from the whole callback log after a real drag that
// follows it: a stale onFinish fired at the unrelated release shows up as a second onFinish before
// the drag's own, so no timed wait is needed to prove that nothing happened.
//
// The first test catches the release listener missing; the min_interval restore missing is caught
// by the third; "drag ended inside update()" is caught by the second and the fourth (the release's
// onFinish is dropped); a touch drag left to a listener the window never hears is caught by the
// last (onFinish fires at the later tap).

const FINISHES = async (page) => (await events(page)).filter((e) => e.type === 'onFinish');

test.describe(`update() during a drag (#969, ${LABEL})`, () => {
  // Bug caught: the release listener missing (onFinish fires at the unrelated release).
  test('update({disable: true}) while the handle is held, a release, update({disable: false}) and a click elsewhere fire no onFinish; the next drag fires one', async ({ page }) => {
    await open(page, { min: 0, max: 100, from: 30 });
    const h = await page.locator('.irs-handle.single').boundingBox();
    const l = await page.locator('.irs-line').boundingBox();
    const x = h.x + h.width / 2, y = h.y + h.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + l.width * 0.1, y, { steps: 12 });
    await expect(input(page)).not.toHaveValue('30');
    await page.evaluate(() => window.__irs.slider.update({ disable: true }));
    await page.mouse.up();
    await page.evaluate(() => window.__irs.slider.update({ disable: false }));
    // A click on the page body, away from the slider: its mouseup is the "unrelated release".
    await page.mouse.move(5, 5);
    await page.mouse.down();
    await page.mouse.up();

    await drag(page, '.irs-handle.single', 0.2);
    await expect.poll(async () => (await FINISHES(page)).length).toBeGreaterThan(0);

    const log = await eventTypes(page);
    const finishes = await FINISHES(page);
    const last = Number(await input(page).inputValue());
    expect(last, 'the real drag took the handle past the abandoned 40').toBeGreaterThan(45);
    expect(finishes.length, 'exactly one onFinish in the whole log').toBe(1);
    expect(log[log.length - 1], 'it is the last callback: the real drag\'s').toBe('onFinish');
    expect(log.filter((t) => t === 'onUpdate').length, 'the two updates, both before it').toBe(2);
    expect(finishes[0].from, 'it reports where the real drag ended').toBe(last);
  });

  // Unchanged behaviour (7fa0ee4 gives the same): the slider is disabled and enabled again inside
  // one hold, so the release reaches its own handlers and fires the one onFinish.
  // Bug caught: the drag ended inside update(), or at the disabled rebuild for a mouse press (the
  // release's onFinish is dropped).
  test('update({disable: true}) then update({disable: false}) inside one hold: the release fires one onFinish', async ({ page }) => {
    await open(page, { min: 0, max: 100, from: 30 });
    const h = await page.locator('.irs-handle.single').boundingBox();
    const l = await page.locator('.irs-line').boundingBox();
    const x = h.x + h.width / 2, y = h.y + h.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + l.width * 0.1, y, { steps: 12 });
    await expect(input(page)).not.toHaveValue('30');
    await page.evaluate(() => {
      window.__irs.slider.update({ disable: true });
      window.__irs.slider.update({ disable: false });
    });
    await page.mouse.up();

    await expect.poll(async () => (await FINISHES(page)).length).toBe(1);
    const log = await eventTypes(page);
    expect(log[log.length - 1]).toBe('onFinish');
    expect(log.filter((t) => t === 'onUpdate').length).toBe(2);
  });

  // Bug caught: the min_interval restore missing from update() (the to handle stops at 35).
  test('update({min_interval: 10}) while the bar is held: after the release the to handle stops 10 from the from handle', async ({ page }) => {
    await open(page, { type: 'double', min: 0, max: 100, from: 20, to: 40, drag_interval: true, min_interval: 5 });
    const b = await page.locator('.irs-bar').boundingBox();
    const l = await page.locator('.irs-line').boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + l.width * 0.1, y, { steps: 12 });
    await expect(input(page)).toHaveValue('30;50');
    await page.evaluate(() => window.__irs.slider.update({ min_interval: 10 }));
    await page.mouse.up();
    await expect.poll(async () => (await FINISHES(page)).length).toBe(1);
    await expect(input(page)).toHaveValue('30;50');

    await drag(page, '.irs-handle.to', -0.5);
    await expect.poll(async () => (await FINISHES(page)).length).toBe(2);
    await expect(input(page)).toHaveValue('30;40');
  });

  // Unchanged behaviour (green on 2.6.1): onChange calling update({}) still ends in one onFinish.
  // Bug caught: the drag ended inside update() (pointerUp() then returns early and the release
  // fires no onFinish).
  test('update({}) from onChange during a drag: the release still fires one onFinish', async ({ page }) => {
    await open(page, { min: 0, max: 100, from: 30 });
    await page.evaluate(() => {
      const slider = window.__irs.slider;
      const recorded = slider.options.onChange;
      slider.options.onChange = function (r) { recorded.call(this, r); slider.update({}); };
    });

    await drag(page, '.irs-handle.single', 0.1);
    // The release fires its onFinish synchronously, so nothing can arrive after this poll.
    await expect.poll(async () => (await FINISHES(page)).length).toBe(1);

    const log = await eventTypes(page);
    expect(log[0]).toBe('onStart');
    expect(log.filter((t) => t === 'onFinish').length).toBe(1);
    expect(log[log.length - 1]).toBe('onFinish');
    expect(log).toContain('onUpdate');
  });

  // Real touch input: the browser sends a touch's move and end events to the element the touch
  // started on. update() removes that element, so the window never hears the lift (measured in
  // Chromium on 2.6.1), and a touch drag held through a disabled rebuild is ended by the rebuild.
  // On 7fa0ee4 the drag state stayed and the next touch anywhere fired the old drag's onFinish.
  // Bug caught: the touch drag left to a release listener (onFinish fires at the later tap).
  test.describe('touch', () => {
    test.use({ hasTouch: true });

    test('update({disable: true}) while the handle is touched, a lift, update({disable: false}) and a tap elsewhere fire no onFinish', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
      await open(page, { min: 0, max: 100, from: 30 });
      const h = await page.locator('.irs-handle.single').boundingBox();
      const l = await page.locator('.irs-line').boundingBox();
      const x = h.x + h.width / 2, y = h.y + h.height / 2;
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, px, py) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py, id: 1 }]
      });

      await touch('touchStart', x, y);
      for (let i = 1; i <= 6; i++) await touch('touchMove', x + l.width * 0.1 * i / 6, y);
      await expect(input(page)).not.toHaveValue('30');
      await page.evaluate(() => window.__irs.slider.update({ disable: true }));
      await touch('touchEnd');
      await page.evaluate(() => window.__irs.slider.update({ disable: false }));
      await touch('touchStart', 5, 5);
      await touch('touchEnd');

      // A real touch drag next: the log then holds its one onFinish, and a stale one from the tap
      // above would be a second.
      const h2 = await page.locator('.irs-handle.single').boundingBox();
      const x2 = h2.x + h2.width / 2, y2 = h2.y + h2.height / 2;
      await touch('touchStart', x2, y2);
      for (let i = 1; i <= 6; i++) await touch('touchMove', x2 + l.width * 0.2 * i / 6, y2);
      await touch('touchEnd');
      await expect.poll(async () => (await FINISHES(page)).length).toBeGreaterThan(0);

      const log = await eventTypes(page);
      expect((await FINISHES(page)).length, 'exactly one onFinish in the whole log').toBe(1);
      const last = Number(await input(page).inputValue());
      expect(last, 'the real touch drag took the handle past the abandoned value').toBeGreaterThan(45);
      expect((await FINISHES(page))[0].from, 'the one onFinish reports the input\'s value').toBe(last);
      expect(log[log.length - 1]).toBe('onFinish');
      expect(log.filter((t) => t === 'onUpdate').length).toBe(2);
    });
  });
});
