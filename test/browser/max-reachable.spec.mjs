import { test, expect } from '@playwright/test';
import { open, events, input, drag, LABEL } from './helpers.mjs';

// #938: max is a value the slider can hold. On {min: 0, max: 3.3, step: 1} the values are 0, 1,
// 2, 3 and 3.3, but in 2.6.1 the handle at the right end of the track reported 3: the position of
// 3.3 is 99.99999999999999 % (3.3 / 0.033 evaluates to that), only a position of exactly 100 %
// reported max, and any other position was rounded to the step. The rows assert only what the
// page shows: the input's value, the label over the handle, the values the callbacks reported
// and, for the resize, where the handle stands against the end of the track.
//
// Where the left arrow goes from max is not part of this (issue #936) and has no row here.
//
// Bug these catch: the #938 return in convertToValue() removed (every row reads 3 where it
// expects 3.3).

const SHAPE = { min: 0, max: 3.3, step: 1 };

/** The `from` values the onFinish callbacks reported, in order. */
const finished = async (page) => (await events(page)).filter((e) => e.type === 'onFinish').map((e) => e.from);

test.describe(`max is always reachable (#938, ${LABEL})`, () => {
  test('a click at the right end of the track gives 3.3', async ({ page }) => {
    await open(page, { type: 'single', ...SHAPE });
    await expect(input(page)).toHaveValue('0');

    const l = await page.locator('.irs-line').boundingBox();
    await page.mouse.click(l.x + l.width - 2, l.y + l.height / 2);

    await expect(input(page)).toHaveValue('3.3');
    await expect(page.locator('.irs-single')).toHaveText('3.3');
    await expect.poll(() => finished(page)).toEqual([3.3]);
  });

  test('a drag of the handle to the right end gives 3.3', async ({ page }) => {
    await open(page, { type: 'single', ...SHAPE });
    await expect(input(page)).toHaveValue('0');

    // 1.2 track widths to the right: past the end, so the handle stops on the end.
    await drag(page, '.irs-handle.single', 1.2);

    await expect(input(page)).toHaveValue('3.3');
    await expect(page.locator('.irs-single')).toHaveText('3.3');
    await expect.poll(() => finished(page)).toEqual([3.3]);
  });

  test('from 2 the right arrow gives 3, then 3.3', async ({ page }) => {
    await open(page, { type: 'single', from: 2, ...SHAPE });
    await expect(input(page)).toHaveValue('2');

    await page.locator('.irs-line').focus();
    await expect(page.locator('.irs-line')).toBeFocused();
    // Outlast the 300 ms idle render poll so a callback pending from the focus cannot
    // coalesce with the first key press.
    await page.waitForTimeout(400);

    await page.keyboard.press('ArrowRight');
    await expect(input(page)).toHaveValue('3');
    await page.keyboard.press('ArrowRight');
    await expect(input(page)).toHaveValue('3.3');
    await expect(page.locator('.irs-single')).toHaveText('3.3');
    await expect.poll(() => finished(page)).toEqual([3, 3.3]);
  });

  test('3.3 stays 3.3 after the container is resized and after update()', async ({ page }) => {
    await open(page, { type: 'single', from: 3.3, ...SHAPE });
    await expect(input(page)).toHaveValue('3.3');
    expect((await events(page)).filter((e) => e.type === 'onStart').map((e) => e.from)).toEqual([3.3]);

    // A container resize: the idle poll notices the new width within 300 ms and lays the
    // slider out again. The value must NOT change, so the assertion waits for a sign of the
    // relayout that the page shows. The handle's `left` is a percent that leaves room for the
    // handle's own width, worked out for the old track: on the narrower track the handle on
    // max sticks out past the right end of the track until the relayout puts it back flush.
    const overhang = () => page.evaluate(() => {
      const handle = document.querySelector('.irs-handle.single').getBoundingClientRect();
      const line = document.querySelector('.irs-line').getBoundingClientRect();
      return handle.right - line.right;
    });
    expect(Math.abs(await overhang())).toBeLessThan(1);
    // Read in the same task as the width change, so no relayout can have run yet.
    const stale = await page.evaluate(() => {
      document.getElementById('wrap').style.width = '450px';
      const handle = document.querySelector('.irs-handle.single').getBoundingClientRect();
      const line = document.querySelector('.irs-line').getBoundingClientRect();
      return handle.right - line.right;
    });
    expect(stale).toBeGreaterThan(2);
    await expect.poll(async () => Math.abs(await overhang())).toBeLessThan(1);
    await expect(input(page)).toHaveValue('3.3');
    await expect(page.locator('.irs-single')).toHaveText('3.3');

    // update() with nothing changed: onUpdate is its own signal.
    await page.evaluate(() => window.__irs.slider.update({}));
    await expect.poll(async () => (await events(page)).filter((e) => e.type === 'onUpdate').map((e) => e.from)).toEqual([3.3]);
    await expect(input(page)).toHaveValue('3.3');
  });

  test('double type: the to handle dragged to the right end gives 0;3.3, and update() puts both handles on 3.3', async ({ page }) => {
    await open(page, { type: 'double', from: 0, to: 1, ...SHAPE });
    await expect(input(page)).toHaveValue('0;1');

    await drag(page, '.irs-handle.to', 1.2);

    await expect(input(page)).toHaveValue('0;3.3');
    await expect(page.locator('.irs-to')).toHaveText('3.3');
    await expect.poll(async () => (await events(page)).filter((e) => e.type === 'onFinish').map((e) => [e.from, e.to])).toEqual([[0, 3.3]]);

    await page.evaluate(() => window.__irs.slider.update({ from: 3.3, to: 3.3 }));
    await expect.poll(async () => (await events(page)).filter((e) => e.type === 'onUpdate').map((e) => [e.from, e.to])).toEqual([[3.3, 3.3]]);
    await expect(input(page)).toHaveValue('3.3;3.3');
  });
});

test(`left from max stops at the previous value (#936, ${LABEL})`, async ({ page }) => {
  await open(page, { type: 'single', from: 3.3, ...SHAPE });
  await expect(input(page)).toHaveValue('3.3');
  await page.locator('.irs-line').focus();
  await page.keyboard.press('ArrowLeft');

  await expect(input(page)).toHaveValue('3');
  await expect(page.locator('.irs-single')).toHaveText('3');
  await expect.poll(() => finished(page)).toEqual([3]);
});
