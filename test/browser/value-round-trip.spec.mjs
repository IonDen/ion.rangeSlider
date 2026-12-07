import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';

// #958: a value chosen with the keyboard must survive the next recalculation. On
// {min: -0.395, max: 0.312, step: 0.25} the handle positions report -0.395, -0.15, 0.1 and
// 0.312. In 2.6.0 two right-arrow presses from min gave -0.16 and 0.09, and the next container
// resize (or update() with nothing changed) turned 0.09 into 0.07 with nobody touching the
// slider. The row asserts only what the page shows: the input's value and the values the
// callbacks reported.
//
// Bug this catches: the #958 correction in convertToValue() removed (the presses read -0.16 and
// 0.09, and after the resize the input reads 0.07).

test.describe(`a value keeps its position through a recalculation (#958, ${LABEL})`, () => {
  test('two right arrows give -0.15 and 0.1, and a resize and update() keep 0.1', async ({ page }) => {
    await open(page, { type: 'single', min: -0.395, max: 0.312, step: 0.25 });
    await expect(input(page)).toHaveValue('-0.395');

    await page.locator('.irs-line').focus();
    await expect(page.locator('.irs-line')).toBeFocused();
    // Outlast the 300 ms idle render poll so a callback pending from the focus cannot
    // coalesce with the first key press.
    await page.waitForTimeout(400);

    await page.keyboard.press('ArrowRight');
    await expect(input(page)).toHaveValue('-0.15');
    await page.keyboard.press('ArrowRight');
    await expect(input(page)).toHaveValue('0.1');
    await expect.poll(async () => (await events(page)).filter((e) => e.type === 'onFinish').map((e) => e.from)).toEqual([-0.15, 0.1]);

    // A container resize: the idle poll notices the new width within 300 ms and lays the
    // slider out again. The value must NOT change, so the assertion has to wait for the sign
    // that the relayout ran, the measured track width (`coords.w_rs`) leaving its old value;
    // asserting at once would pass before the relayout.
    const width = () => page.evaluate(() => window.__irs.slider.coords.w_rs);
    const before = await width();
    await page.evaluate(() => { document.getElementById('wrap').style.width = '450px'; });
    await expect.poll(width).not.toBe(before);
    await expect(input(page)).toHaveValue('0.1');
    await expect(page.locator('.irs-single')).toHaveText('0.1');

    // update() with nothing changed: onUpdate is its own signal.
    await page.evaluate(() => window.__irs.slider.update({}));
    await expect.poll(async () => (await events(page)).filter((e) => e.type === 'onUpdate').length).toBe(1);
    await expect(input(page)).toHaveValue('0.1');
    const last = (await events(page)).filter((e) => e.type === 'onUpdate').pop();
    expect(last.from).toBe(0.1);
  });
});

// #958: a per-handle limit far outside the value range froze the page while the slider was built.
// fitStepValue() counted j from m0 - 1 to m0 + 1 with j++, and once the step index m0 is
// +-Infinity or about 2^53 or more in size that loop never ends (a `to` far outside the range in
// single type and a value range of more than 2^53 steps get there too; those two are pinned in
// test/unit/fit-loop.test.mjs). The same two settings built in 2.6.0 in a browser give these values.
//
// A timeout in these rows means the build never returned (the page is stuck in the loop, so
// `open()`, page.goto and then the wait for the fixture, cannot finish) or the machine is
// overloaded (other tests time out in `page.goto` under load too).
//
// Bug this catches: the loop in fitStepValue() counting with `j++` from m0 - 1 again.

test.describe(`a limit far outside the value range builds (#958, ${LABEL})`, () => {
  test('from_min 1e17 (finite, past 2^53 steps): the slider builds and from stands on max', async ({ page }) => {
    await open(page, { type: 'single', min: -0.05, max: 0.25, step: 0.1, from: 0, from_min: 1e17 });
    await expect(input(page)).toHaveValue('0.25');
    await expect(page.locator('.irs-single')).toHaveText('0.25');
  });

  test('from_max "-1e400" (-Infinity): the slider builds and from stands on min', async ({ page }) => {
    await open(page, { min: -83.85, max: -79.85, step: 0.2, from: -83, from_max: '-1e400' });
    await expect(input(page)).toHaveValue('-83.85');
    await expect(page.locator('.irs-single')).toHaveText('-83.85');
  });
});
