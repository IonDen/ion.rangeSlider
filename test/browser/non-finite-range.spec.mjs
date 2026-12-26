import { test, expect } from '@playwright/test';
import { open, events, eventTypes, input, drag, LABEL } from './helpers.mjs';

// #950: a min or max of Infinity or -Infinity is invalid input. The slider must not
// bind handlers, must keep result and the input free of NaN, and a real mouse drag
// or key press must change nothing. The raw config string keeps Infinity literal
// (JSON.stringify would turn it into null).
const NON_FINITE_RANGES = [
  ['{min: 0, max: Infinity}', '{ min: 0, max: Infinity }'],
  ['{min: -Infinity, max: Infinity}', '{ min: -Infinity, max: Infinity }'],
  ['{min: -Infinity, max: 0}', '{ min: -Infinity, max: 0 }']
];

test.describe(`non-finite range stays inert (#950) (${LABEL})`, () => {
  for (const [label, range] of NON_FINITE_RANGES) {
    for (const type of ['single', 'double']) {
      test(`${label} (${type}): result and input hold no NaN, drag and key press change nothing`, async ({ page }) => {
        const config = range.slice(0, -1) + `, type: '${type}' }`;
        await open(page, config);

        const resultHasNaN = await page.evaluate(() => {
          const result = window.__irs.slider.result;
          return Object.keys(result).some((key) => {
            const value = result[key];
            return (typeof value === 'number' && Number.isNaN(value)) ||
              (typeof value === 'string' && value.indexOf('NaN') !== -1);
          });
        });
        expect(resultHasNaN, 'result holds NaN').toBe(false);
        const expected = type === 'single' ? '0' : '0;0';
        await expect(input(page)).toHaveValue(expected);
        expect(await eventTypes(page)).toEqual(['onStart']);

        const before = await events(page);
        await drag(page, type === 'single' ? '.irs-handle.single' : '.irs-handle.from', 0.5);
        await page.locator('.irs-line').focus();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowLeft');
        await page.waitForTimeout(400);

        expect(await events(page)).toEqual(before);
        await expect(input(page)).toHaveValue(expected);
      });
    }
  }
});