/**
 * #877 browser suite -- Task 12: the slider against containers that are not the plain
 * 600 px block the rest of the suite renders into.
 *
 * Everything the plugin draws is a percentage of the track, measured at init and
 * re-measured by the 300 ms idle tick, so a narrow container, a container that is hidden
 * when the slider is built, a container that changes width afterwards and a flex parent
 * each take a different path through the same maths.
 *
 * The rows check that a drag lands on the value its position names in a narrow and in a
 * flex container, that a slider built hidden reports its value at init and draws it once
 * shown, and that a container that changes width gets a fresh layout. readme Settings,
 * onChange: "Fires on each value change made by the user. Not fired by update(), reset()
 * or a container resize." The reveal row and the resize row check that the new layout is
 * not reported as a change; the drags in the other rows are changes made by the user and
 * are not judged on their callbacks here.
 *
 * What a hidden container measures depends on the jQuery build. Before 3.3 jQuery parses
 * the unresolved "100%" width of a hidden track as 100 px, and the slider is laid out at
 * init as if it were visible; from 3.3 on it measures 0, and the slider draws nothing
 * until it is shown. The hidden rows read which kind of build the run is on with
 * readEnv() from ../lib/env.mjs.
 *
 * The width fix for flex parents itself (#776) is covered by
 * test/browser/flex-container.spec.mjs; what this file adds there is that a drag inside a
 * flex parent lands where it does in a block one.
 *
 * These are characterization tests of shipped behaviour, so each row names in a comment
 * the one-line change to js/ion.rangeSlider.js that reds it; the hidden rows name it for
 * both sides of the jQuery 3.3 split where the two differ. Each was applied
 * live, run, watched red and reverted. The no-change assertions of the reveal and resize
 * rows are guarded twice in the plugin, and their comments say which change reds them.
 */
import { test, expect } from '@playwright/test';
import { open, events, LABEL } from '../helpers.mjs';
import { readState } from '../lib/state.mjs';
import { dragHandleTo, xForFraction } from '../lib/interact.mjs';
import { readEnv } from '../lib/env.mjs';

/** Page x of the handle's centre, and the x the same value fraction should put it at. */
async function handleCentre(page) {
    const state = await readState(page);
    const box = state.handles.single.box;
    return { centre: box.x + box.width / 2, line: state.line, width: box.width };
}

test.describe(`layout (${LABEL})`, () => {
    // The pointer is turned into a percentage of the measured track, so the same gesture
    // has to mean the same value whatever the container is wide. 300 px is half the
    // suite's default, which doubles any error that came from a width taken once and kept.
    // Mutation caught: calcPointerPercent() -> `this.coords.x_pointer / this.coords.w_rs *
    // 100` becomes `this.coords.x_pointer / 600 * 100`, a width that is right for the rest
    // of the suite and wrong here, and the three drags land on 18, 30 and 43.
    for (const [fraction, value] of [[0.25, '25'], [0.5, '50'], [0.75, '75']]) {
        test(`a drag to ${fraction} of a 300 px track lands on ${value}`, async ({ page }) => {
            await open(page, { min: 0, max: 100, from: 10 }, { width: '300' });

            await dragHandleTo(page, 'single', fraction);
            await expect(page.locator('#slider')).toHaveValue(value);
        });
    }

    // Inside a display:none container, jQuery 3.3 and later measure the track as 0, so
    // nothing is positioned at init: the input holds the value, the label still holds the
    // template text "0". Before 3.3 jQuery measures the same track as 100 px, so the slider
    // is laid out at init as if it were visible, and the label already reads the value.
    // Either way the idle tick keeps measuring, and the first tick after the container is
    // revealed lays the slider out for its real width. readme Settings, onInit: "for a
    // slider that starts hidden, edit its DOM only after it first becomes visible."
    // Mutation caught: updateScene() -> the idle re-schedule
    // `setTimeout(this.updateScene.bind(this), 300)` becomes `setTimeout(..., 300000)`.
    // From 3.3 on the revealed slider then never draws its labels; before 3.3 its handle
    // keeps the place it was given on the 100 px track.
    // The no-change assertion at the end is guarded twice. From 3.3 on the reveal is the
    // slider's first render, so both `!this.is_resize` and `!this.is_start` keep onChange
    // from firing, and dropping either one alone leaves this row green; it goes red when
    // drawHandles()'s onChange condition loses both, e.g. `if (changed && !this.is_update
    // && !this.is_finish)`. Before 3.3 the reveal changes no value, so `changed` and
    // `!this.is_resize` are the two guards there, and the row goes red when both go:
    // `if (!this.is_update && !this.is_start && !this.is_finish)`.
    test('a slider built in a hidden container lays itself out once it is shown', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 40 }, { hidden: '1' });
        const env = await readEnv(page);

        const hidden = await readState(page);
        expect(hidden.input.value).toBe('40');
        expect(hidden.labels.single.text).toBe(env.hiddenTrackMeasuresZero ? '0' : '40');

        await page.evaluate(() => { document.getElementById('wrap').style.display = 'block'; });

        await expect(page.locator('#wrap .irs-single')).toHaveText('40');
        await expect(page.locator('#wrap .irs-min')).toHaveText('0');
        await expect(page.locator('#wrap .irs-max')).toHaveText('100');
        await expect.poll(async () => {
            const { centre, line, width } = await handleCentre(page);
            return Math.abs(centre - xForFraction(line, width, 0.4)) <= 1;
        }).toBe(true);

        // Being laid out for the first time is not a change made by the user.
        expect((await events(page)).filter((e) => e.type === 'onChange')).toEqual([]);
    });

    // readme "Callback data": from_pretty is "FROM formatted", the text the label is built
    // from, and from_percent is where the handle stands on the track. onStart fires before
    // the first render. On jQuery 3.3 and later a slider built inside a hidden container has
    // measured no track by then, and until #897 the two formatted handle fields were missing
    // from the payload and both percents were 0. The value work no longer waits for a width,
    // so the payload is the one a visible slider hands over, on both sides of the 3.3 split.
    // Mutations caught on 3.3 and later: calc() -> the widthless pass's
    // `this.calcResult();` deleted (no from_pretty, percents 0); on every build:
    // calcResult() -> `this.result.from_pretty = this._prettify(this.result.from);` deleted
    // in the single type.
    test('onStart from a hidden container carries the formatted handle values (Callback data: from_pretty)', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 40 }, { hidden: '1', record_init: '1' });

        for (const type of ['onStart', 'onInit']) {
            const payload = (await events(page)).find((e) => e.type === type);
            expect(payload.min_pretty, type).toBe('0');
            expect(payload.from_pretty, type).toBe('40');
            expect(payload.to_pretty, type).toBe('100');
            expect(payload.from_percent, type).toBe(40);
            expect(payload.to_percent, type).toBe(100);
        }
    });

    // readme "Callback data": in values mode from holds the index and from_value "the
    // actual entry at that index"; the input carries the entry the same way. Until #888 a
    // slider built inside a hidden container on jQuery 3.3 and later reported neither
    // until it was revealed: the input was empty and onStart carried from_value null, no
    // formatted text and both percents 0. Before 3.3 it is laid out at init, so these two
    // rows pass on both sides of the split.
    // Mutations caught: on 3.3 and later, calc() -> the widthless pass's
    // `this.calcResult();` deleted, and the input is empty again; on every build,
    // writeToInput() -> in the single type's values branch
    // `this.$cache.input.prop("value", this.result.from_value)` writes `this.result.from`,
    // and the input reads the index 1.
    test('a values-mode slider built in a hidden container reports its entry (note "values")', async ({ page }) => {
        await open(page, { values: ['a', 'b', 'c'], from: 1 }, { hidden: '1' });

        const state = await readState(page);
        expect(state.input.value).toBe('b');
        const onStart = state.events.find((e) => e.type === 'onStart');
        expect(onStart.from_value).toBe('b');
        expect(onStart.from_pretty).toBe('b');
        expect(onStart.to_pretty).toBe('c');
        expect(onStart.from_percent).toBe(50);
        expect(onStart.to_percent).toBe(100);
    });

    // The double type writes both entries into the input, joined by
    // input_values_separator (";" by default); before #888 a double slider built hidden on
    // jQuery 3.3 and later wrote the text "null;null" there.
    // Mutations caught on 3.3 and later: calc() -> the widthless pass's
    // `this.calcResult();` deleted, and the input reads "null;null"; calcResult() -> the
    // double type's `this.result.to_value = this.options.values[this.result.to];` deleted,
    // and it reads "b;null". On every build: writeToInput() -> the double type's values
    // branch joins `this.result.from` and `this.result.to` instead of the entries, and the
    // input reads "1;3".
    test('a double values-mode slider built in a hidden container reports both entries (note "values")', async ({ page }) => {
        await open(page, { type: 'double', values: ['a', 'b', 'c', 'd', 'e'], from: 1, to: 3 }, { hidden: '1', record_init: '1' });

        const state = await readState(page);
        expect(state.input.value).toBe('b;d');
        for (const type of ['onStart', 'onInit']) {
            const payload = state.events.find((e) => e.type === type);
            expect(payload.from_value, type).toBe('b');
            expect(payload.to_value, type).toBe('d');
            expect(payload.from_pretty, type).toBe('b');
            expect(payload.to_pretty, type).toBe('d');
            expect(payload.from_percent, type).toBe(25);
            expect(payload.to_percent, type).toBe(75);
        }
    });

    // A slider that was drawn, then hidden, moved while hidden and shown again at the same
    // width has to draw its handle where its value now is. The update() or reset() runs with
    // no width, and the first tick after the reveal draws it; the width has not changed, so
    // nothing but the pending update itself tells that tick to place the handle again (#888
    // review: with the widthless pass ending on no target, the handle stayed where it was).
    // Mutation caught: calc() -> the widthless pass's `this.target = "base_geometry";`
    // becomes `this.target = null;`, and the handle keeps its old place.
    for (const [how, fraction] of [['update()', 0.8], ['reset()', 0.1]]) {
        test(`a slider hidden, moved by ${how} and shown again draws its handle at the new value`, async ({ page }) => {
            await open(page, { min: 0, max: 100, from: 10 });
            if (how === 'reset()') {
                // reset() goes back to the configured from (10), so the handle has to stand
                // elsewhere first.
                await dragHandleTo(page, 'single', 0.8);
                await expect(page.locator('#slider')).toHaveValue('80');
            }

            await page.evaluate(() => { document.getElementById('wrap').style.display = 'none'; });
            await page.evaluate((h) => {
                if (h === 'update()') window.__irs.slider.update({ from: 80 });
                else window.__irs.slider.reset();
            }, how);
            await page.evaluate(() => { document.getElementById('wrap').style.display = ''; });

            await expect(page.locator('#slider')).toHaveValue(String(Math.round(fraction * 100)));
            await expect.poll(async () => {
                const { centre, line, width } = await handleCentre(page);
                return Math.abs(centre - xForFraction(line, width, fraction)) <= 1;
            }).toBe(true);
        });
    }

    // A slider built hidden and moved by update() or reset() before it is first shown has to
    // draw what the same slider never hidden draws after the same call. The pair is settled
    // once, without a width, by the call; the first draw must place it, not settle it again:
    // a value off the step scale moves by a second settling, so a pass too many shows in the
    // handle's place. The shapes are the ones the review of #888 found: reset() back to -77.69
    // on a 2.5 step from -100.25, and update() to 0.18 on a 0.5 step from -0.75 (update() to
    // -12.31 on the first shape settles to the same place twice, so it would not show it).
    // Mutation caught: drawHandles() -> `if (this.target !== "base_geometry" ||
    // this.coords.w_rs_old) {` becomes `if (true) {`, the first draw settles the pair again
    // and the handle stands a little left of the twin's.
    const SHAPES = {
        'update()': [{ min: -0.75, max: 0.25, step: 0.5 }, { from: 0.18 }],
        'reset()': [{ min: -100.25, max: 100.75, step: 2.5, from: -77.69 }, null]
    };
    for (const how of Object.keys(SHAPES)) {
        test(`a slider built hidden and moved by ${how} before it is shown draws what the same slider never hidden draws`, async ({ page }) => {
            // Before jQuery 3.3 a slider built hidden is drawn at 100 px at once, and showing it
            // is a resize, which settles the pair again for any slider: that is not this case.
            await open(page, {});
            const env = await readEnv(page);
            test.skip(!env.hiddenTrackMeasuresZero, 'before jQuery 3.3 a slider built hidden is drawn at once; showing it is a resize');

            const [config, changes] = SHAPES[how];
            const call = (c) => {
                if (c) window.__irs.slider.update(c);
                else window.__irs.slider.reset();
            };
            const handleLeft = () => page.evaluate(() => document.querySelector('.irs-handle.single').style.left);
            const lastUpdate = async () => (await events(page)).filter((e) => e.type === 'onUpdate').at(-1);

            // The twin, never hidden.
            await open(page, config);
            await page.evaluate(call, changes);
            await page.waitForTimeout(400);
            const twin = { left: await handleLeft(), update: await lastUpdate(), input: await page.locator('#slider').inputValue() };

            // Built hidden, moved while hidden, then shown.
            await open(page, config, { hidden: '1' });
            await page.evaluate(call, changes);
            await page.evaluate(() => { document.getElementById('wrap').style.display = ''; });
            await page.waitForTimeout(400);

            expect(await page.locator('#slider').inputValue()).toBe(twin.input);
            expect((await lastUpdate()).from_percent).toBe(twin.update.from_percent);
            expect(await handleLeft()).toBe(twin.left);
        });
    }

    // The idle tick compares the measured track against the one it last drew for, and a
    // container that changed width gets a full relayout. The handle's left is a
    // percentage of the track, so it moves with the container on its own; what the
    // relayout fixes is the share of the track the handle itself takes up, which is why
    // the assertion is on the handle's centre against the value it carries rather than on
    // the bare fact that it moved.
    // Mutation caught: drawHandles() -> `if (this.coords.w_rs !== this.coords.w_rs_old)`
    // becomes `if (false)`, so the width change no longer forces a relayout and the handle
    // keeps the percentage it was given at 600 px.
    // The no-change assertion at the end is guarded twice: a resize changes no value, so
    // `changed` keeps onChange from firing, and so does `!this.is_resize`. Dropping either
    // one alone leaves this row green; it goes red when drawHandles()'s onChange condition
    // loses both, e.g. `if (!this.is_update && !this.is_start && !this.is_finish)`.
    test('a container that changes width relays the slider out without reporting a change', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 40 });

        const before = await handleCentre(page);
        expect(Math.abs(before.centre - xForFraction(before.line, before.width, 0.4))).toBeLessThanOrEqual(1);

        await page.evaluate(() => { document.getElementById('wrap').style.width = '400px'; });

        await expect.poll(async () => {
            const { centre, line, width } = await handleCentre(page);
            return Math.abs(centre - xForFraction(line, width, 0.4)) <= 1;
        }).toBe(true);
        await expect(page.locator('#slider')).toHaveValue('40');

        // A resize is not a change made by the user.
        expect((await events(page)).filter((e) => e.type === 'onChange')).toEqual([]);
    });

    // #776 gave .irs a width of its own so a flex parent cannot collapse it. A track that
    // is the right width still has to convert a pointer the same way, which is what this
    // adds to the width coverage in test/browser/flex-container.spec.mjs.
    // Mutation caught: convertToRealPercent() -> `var full = 100 -
    // this.coords.p_handle;` becomes `var full = 100;`, and the drag lands on 49.
    test('a drag inside a flex parent lands where it does in a block one (#776)', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 10 }, { wrap: 'flex' });

        await dragHandleTo(page, 'single', 0.5);
        await expect(page.locator('#slider')).toHaveValue('50');
    });
});
