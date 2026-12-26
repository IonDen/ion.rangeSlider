import { test, expect } from '@playwright/test';
import { open, drag, input, events, eventTypes, LABEL } from './helpers.mjs';

// min and max are numbers. An array (which jQuery also makes of data-min="[50]") used to stay
// an array: the labels showed its text as HTML and the handle's value was wrong. The unit tests
// cover the conversion; these check what is drawn, where the value and grid labels have a width.
test.describe(`min and max that are not numbers (${LABEL})`, () => {
    // Bug caught: converting only strings in validate().
    test('an array with one number works as that number, drag included', async ({ page }) => {
        await open(page, { min: [50], max: [150], from: 60, grid: true });
        await expect(page.locator('.irs-min')).toHaveText('50');
        await expect(page.locator('.irs-max')).toHaveText('150');
        await expect(page.locator('.irs-single')).toHaveText('60');
        await expect(input(page)).toHaveValue('60');
        expect(await page.locator('.irs-grid-text').allTextContents()).toEqual(['50', '75', '100', '125', '150']);

        await drag(page, '.irs-handle.single', 0.2);
        await expect.poll(() => eventTypes(page)).toContain('onFinish');
        const finish = (await events(page)).find((e) => e.type === 'onFinish');
        expect(finish.from).toBeGreaterThan(70);
        expect(finish.from).toBeLessThan(90);
        expect(finish.min).toBe(50);
        expect(finish.max).toBe(150);
    });

    // Bug caught: the same, through the attributes, which each jQuery build reads itself.
    test('data-min="[50]" and data-max="[150]" work as 50 and 150', async ({ page }) => {
        await open(page, { from: 60, grid: true }, { attrs: JSON.stringify({ 'data-min': '[50]', 'data-max': '[150]' }) });
        await expect(page.locator('.irs-min')).toHaveText('50');
        await expect(page.locator('.irs-max')).toHaveText('150');
        await expect(page.locator('.irs-single')).toHaveText('60');
        await expect(input(page)).toHaveValue('60');
    });

    test('tags in data-min and data-max do not become page elements', async ({ page }) => {
        await open(page, { grid: true }, { attrs: JSON.stringify({ 'data-min': '["<b>x</b>"]', 'data-max': '["<b>x</b>"]' }) });
        await expect(page.locator('.irs-min')).toHaveText('NaN');
        await expect(page.locator('.irs-max')).toHaveText('NaN');
        await expect(page.locator('.irs b')).toHaveCount(0);
    });

    // Bug caught: the same, for text. The grid labels are drawn here as well.
    for (const type of ['single', 'double']) {
        test(`tags in an array do not become page elements, ${type}`, async ({ page }) => {
            await open(page, { type, min: ['<b>x</b>'], max: ['<b>x</b>'], grid: true });
            await expect(page.locator('.irs-min')).toHaveText('NaN');
            await expect(page.locator('.irs-max')).toHaveText('NaN');
            await expect(page.locator('.irs-grid-text').first()).toHaveText('NaN');
            await expect(page.locator('.irs b')).toHaveCount(0);
        });
    }
});
