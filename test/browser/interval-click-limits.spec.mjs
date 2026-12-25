import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';
import { clickTrackAt, focusTrack } from './lib/interact.mjs';

// #963: with drag_interval a click on the track moves the whole interval, but a limit such as from_min
// stopped only the handle it belongs to. {type: "double", min: 0, max: 100, from: 60, to: 80,
// drag_interval: true, from_min: 50}, clicked at 10 %, went to 50;0 with the from handle drawn right of
// the to handle, and from_max 70, clicked at 95 %, stretched the interval to 70;100. The interval now
// stops as a whole at the limit, for the click and for the arrow keys after it.
// test/unit/interval-click-limits.test.mjs has the rest of the settings and the whole list of events.

const PAIR = { type: 'double', min: 0, max: 100, from: 60, to: 80, drag_interval: true };

/** The middles of the from and to handles on the page. */
const middles = (page) => page.evaluate(() => ['.irs-handle.from', '.irs-handle.to'].map((selector) => {
  const box = document.querySelector(selector).getBoundingClientRect();
  return box.left + box.width / 2;
}));

/** The callbacks from entry `start` on, as "onChange 50;70". */
const heardSince = async (page, start) => (await events(page)).slice(start).map((e) => `${e.type} ${e.from};${e.to}`);

/**
 * Runs `gesture` and waits for its onFinish, which every click and key fires, also when the value
 * stays. A gesture is drawn by one of the next redraws, so an unchanged input alone would prove nothing.
 */
async function heardAfter(page, gesture) {
  const start = (await events(page)).length;
  await gesture();
  await expect.poll(async () => (await heardSince(page, start)).filter((e) => e.startsWith('onFinish')).length).toBe(1);
  return heardSince(page, start);
}

/** The input reads `value` and the handles stand in order, as far apart as `width` px. */
async function expectPair(page, value, width) {
  await expect(input(page)).toHaveValue(value);
  const [from, to] = await middles(page);
  expect(from, 'the from handle is drawn left of the to handle').toBeLessThan(to);
  expect(Math.abs(to - from - width), 'the drawn interval keeps its width').toBeLessThan(1);
}

test.describe(`a track click with drag_interval at a limit (#963, ${LABEL})`, () => {
  // Bug caught: the shift not applied in calc()'s "both_one" case, or one limit left out of it.
  for (const [name, limit, at, end, towards, away, next] of [
    ['from_min 50', { from_min: 50 }, 0.1, '50;70', 'ArrowLeft', 'ArrowRight', '51;71'],
    ['to_max 90', { to_max: 90 }, 0.95, '70;90', 'ArrowRight', 'ArrowLeft', '69;89'],
    ['from_max 70', { from_max: 70 }, 0.95, '70;90', 'ArrowRight', 'ArrowLeft', '69;89'],
    ['to_min 70', { to_min: 70 }, 0.1, '50;70', 'ArrowLeft', 'ArrowRight', '51;71']
  ]) {
    test(`${name}: a click past it and the arrow keys after it keep the interval whole`, async ({ page }) => {
      await open(page, { ...PAIR, ...limit });
      const [from, to] = await middles(page);
      const width = to - from;

      expect(await heardAfter(page, () => clickTrackAt(page, at))).toEqual([`onChange ${end}`, `onFinish ${end}`]);
      await expectPair(page, end, width);

      await focusTrack(page);
      for (let i = 0; i < 3; i++) {
        expect(await heardAfter(page, () => page.keyboard.press(towards)), 'a press against the limit').toEqual([`onFinish ${end}`]);
      }
      await expectPair(page, end, width);

      expect(await heardAfter(page, () => page.keyboard.press(away)), 'a press away from it').toEqual([`onChange ${next}`, `onFinish ${next}`]);
      await expectPair(page, next, width);
    });
  }

  // Bug caught: the interval rounded to the step after it was stopped (52;70, and narrower with later clicks).
  test('step 5 and from_min 52: the interval stops at a limit between two steps with its width', async ({ page }) => {
    await open(page, { ...PAIR, step: 5, from_min: 52 });
    const [from, to] = await middles(page);
    expect(await heardAfter(page, () => clickTrackAt(page, 0.1))).toEqual(['onChange 52;72', 'onFinish 52;72']);
    await expectPair(page, '52;72', to - from);
    expect(await heardAfter(page, () => clickTrackAt(page, 0.1)), 'the same click again').toEqual(['onFinish 52;72']);
    await expectPair(page, '52;72', to - from);
  });

  // Characterization (green before the fix): no limit is reached, so the interval is centred on the click.
  // Bug caught: the shift applied without need (`gap > shift` turned round in getLimitShift()).
  test('a click that no limit stops centres the interval on the pointer (characterization)', async ({ page }) => {
    await open(page, { ...PAIR, from_min: 20, to_max: 90 });
    const [from, to] = await middles(page);
    expect(await heardAfter(page, () => clickTrackAt(page, 0.45))).toEqual(['onChange 35;55', 'onFinish 35;55']);
    await expectPair(page, '35;55', to - from);
  });
});
