import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';

// #928: a per-handle limit could leave the from handle above the to handle. validate()
// applied from_min, from_max, to_min and to_max after it had ordered the pair, so
// {from: 10, to: 30, from_min: 50} built 50;30: the input a form submits, onStart and the
// drawn handles all carried the crossed pair, and so did update({from_min: 50}) and its
// onUpdate. The handle that was raised (lowered) now brings the other handle to meet it (50;50, and
// 40;40 for to_max 40 on 60;80).
//
// Each row reads what the page shows after the first render: the input's value, the
// payload of onStart (or onUpdate), and where the handles, the bar and the value labels
// stand, compared with a slider built directly on the corrected pair. The jsdom suite
// (test/unit/limit-order.test.mjs) pins the rules case by case.
//
// Mutation for every row: drop the re-order block from validate() -- the input and the
// payload read the crossed pair again (50;30 and 60;40), and the handles and labels
// follow it.

/** Where the render put the handles and the bar, and what the value labels say. */
const look = (page) => page.evaluate(() => {
    const left = (selector) => {
        const el = document.querySelector(selector);
        return el ? el.style.left : null;
    };
    const text = (selector) => {
        const el = document.querySelector(selector);
        return el ? el.textContent : null;
    };
    const bar = document.querySelector('.irs-bar');
    return {
        from: left('.irs-handle.from'),
        to: left('.irs-handle.to'),
        bar: bar ? { left: bar.style.left, width: bar.style.width } : null,
        single: text('.irs-single'),
        fromLabel: text('.irs-from'),
        toLabel: text('.irs-to')
    };
});

/** The look of a slider built directly on the pair the test expects. */
async function lookOf(page, config) {
    await open(page, config);
    await expect(input(page)).toHaveValue(`${config.from};${config.to}`);
    return look(page);
}

const ROWS = [
    {
        title: 'from_min 50 on from 10, to 30 opens on 50 and 50',
        config: { type: 'double', min: 0, max: 100, from: 10, to: 30, from_min: 50 },
        value: '50;50',
        pair: { from: 50, to: 50 },
        reference: { type: 'double', min: 0, max: 100, from: 50, to: 50 }
    },
    {
        title: 'to_max 40 on from 60, to 80 opens on 40 and 40',
        config: { type: 'double', min: 0, max: 100, from: 60, to: 80, to_max: 40 },
        value: '40;40',
        pair: { from: 40, to: 40 },
        reference: { type: 'double', min: 0, max: 100, from: 40, to: 40 }
    }
];

test.describe(`a per-handle limit keeps from at or below to (${LABEL})`, () => {
    for (const row of ROWS) {
        test(`#928 ${row.title}`, async ({ page }) => {
            const expected = await lookOf(page, row.reference);

            await open(page, row.config);
            await expect(input(page)).toHaveValue(row.value);
            const started = (await events(page)).find((e) => e.type === 'onStart');
            expect(started, 'onStart must have fired').toBeTruthy();
            expect({ from: started.from, to: started.to }).toEqual(row.pair);
            expect(await look(page)).toEqual(expected);
        });
    }

    // Issue #928, third example. Bug: the re-order block missing -- update({from_min: 50})
    // on a slider at 10;30 hands 50;30 to onUpdate and writes it to the input.
    test('#928 update({from_min: 50}) on 10;30 gives 50;50 in the input, in onUpdate and on screen', async ({ page }) => {
        const expected = await lookOf(page, { type: 'double', min: 0, max: 100, from: 50, to: 50 });

        await open(page, { type: 'double', min: 0, max: 100, from: 10, to: 30 });
        await expect(input(page)).toHaveValue('10;30');
        await page.evaluate(() => window.__irs.slider.update({ from_min: 50 }));

        await expect(input(page)).toHaveValue('50;50');
        const updated = (await events(page)).filter((e) => e.type === 'onUpdate');
        expect(updated.map((e) => ({ from: e.from, to: e.to }))).toEqual([{ from: 50, to: 50 }]);
        // update() rebuilds the slider and draws it on the next render tick.
        await expect.poll(() => look(page)).toEqual(expected);
    });
});
