/**
 * #877 browser suite -- every way a user moves a handle, one interaction path at a
 * time: a mouse drag of a handle, a drag started on a value label, a press that does not
 * move, a click on the track, the keyboard, and a touch drag.
 *
 * The oracle is readme.md where it speaks: the settings rows for type, from_fixed, the four
 * per-handle limits, drag_interval, drag_over_limit and keyboard ("Left: ←, ↓, A, S.
 * Right: →, ↑, W, D"). The readme names no rule for which handle a track click moves, for
 * where a track click puts a drag_interval pair, for a drag that starts on a value label or
 * for what a key press on a fixed handle reports, so those rows are characterization of
 * shipped behaviour and say so. What the key handler ignores (a press with Shift held) comes
 * from the plugin's own key(), which the readme's keyboard row does not qualify. One
 * track-click rows take chooseHandle()'s own JSDoc, "Find closest handle to pointer click",
 * as their oracle: a click moves the handle nearer to it, and one exactly halfway moves the
 * to handle (#910). The #898 rows take the readme's hide_from_to row as their oracle: with
 * it off a double slider shows its values, so a track click under drag_interval on a pair on
 * one value keeps one value label on show, and so does a key press after it. The #891 row
 * takes the readme's onFinish row as its oracle: a key press fires onFinish, so with
 * drag_interval and a fixed handle a press after a click on the bar fires one and moves
 * nothing. The #893 rows take the readme's step note as their oracle: min 0.5 with step 1 gives
 * 0.5, 2, 3, 4, and a key press moves to the next or the previous of those values. The #881
 * rows take the same note with the min_interval row ("Smallest interval between the
 * handles"): a dragged handle stops on one of those values, at least min_interval away. The
 * #896 rows take the readme's onFinish row as their oracle: a slider whose min equals max has
 * nowhere to move, and a press, a track click or a key press on it still fires one onFinish.
 *
 * Assertions stay on page-observable surfaces: the input's value, the rendered labels and
 * the recorded callbacks. Rows the older specs already hold are not repeated here; each
 * section says which spec holds its neighbours.
 *
 * These are characterization tests of shipped behaviour, so each names in its title or a
 * comment the one-line change to js/ion.rangeSlider.js that reds it. Each was applied live,
 * run, watched red and reverted.
 */
import { test, expect } from '@playwright/test';
import { open, events, touchDrag, LABEL } from '../helpers.mjs';
import { dragHandleTo, clickTrackAt, trackPointAt, classesAt, focusTrack, touchDragTo } from '../lib/interact.mjs';
import { readState } from '../lib/state.mjs';

/** The double slider most rows start from: 0..100, step 1, from 20, to 80. */
const DOUBLE = { type: 'double', min: 0, max: 100, from: 20, to: 80, step: 1 };

/**
 * Slider handlers on the window and the body, counted per event type: those in an `.irs_N`
 * namespace, read through jQuery's event store, so any other jQuery listener on the page is
 * left out.
 */
async function ownPageHandlers(page) {
    return page.evaluate(() => {
        const own = (el) => {
            const all = window.jQuery._data(el, 'events') || {};
            const counts = {};
            Object.keys(all).forEach((type) => {
                const n = all[type].filter((h) => /^irs_\d+$/.test(h.namespace)).length;
                if (n) counts[type] = n;
            });
            return counts;
        };
        return { window: own(window), body: own(document.body) };
    });
}

/** Presses and releases the mouse on the centre of a handle, with no movement in between. */
async function pressHandle(page, which) {
    const h = await page.locator(`#wrap .irs-handle.${which}`).boundingBox();
    await page.mouse.click(h.x + h.width / 2, h.y + h.height / 2);
}

/**
 * Presses the mouse on the centre of a value label, moves it right by `f` of the track's
 * usable travel (the track less one handle, the distance a handle centre can cover) and
 * releases it there.
 */
async function dragLabelBy(page, selector, f) {
    const label = await page.locator(`#wrap ${selector}`).boundingBox();
    const line = await page.locator('#wrap .irs-line').boundingBox();
    const handle = await page.locator('#wrap .irs-handle').first().boundingBox();
    const x = label.x + label.width / 2, y = label.y + label.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + f * (line.width - handle.width), y, { steps: 12 });
    await page.mouse.up();
}

/** The text of every value label on show: the merged label, then the from and to labels. */
async function shownLabels(page) {
    const { labels } = await readState(page);
    return ['single', 'from', 'to'].filter((k) => labels[k].visible).map((k) => labels[k].text);
}

/** Callback types recorded after the first `n` events. */
const typesAfter = async (page, n) => (await events(page)).slice(n).map((e) => e.type);

/** The from and to of every recorded onFinish, in order. */
const finishedPairs = async (page) => (await events(page)).filter((e) => e.type === 'onFinish').map((e) => [e.from, e.to]);

/**
 * Resolves after the slider's idle render loop has run twice since the call. updateScene()
 * re-arms through `this.updateScene.bind(this)`, so a counter on the instance's updateScene
 * sees each later tick. The tick already armed at the call runs the original and re-arms
 * through the counter, so the second counted tick finishes a full idle pass. The counter
 * only counts and calls through. A poll timeout here means that re-arm path changed.
 */
async function afterTwoIdleTicks(page) {
    await page.evaluate(() => {
        const slider = jQuery.data(document.getElementById('slider'), 'ionRangeSlider');
        const tick = slider.updateScene;
        window.__idle_ticks = 0;
        slider.updateScene = function () {
            window.__idle_ticks += 1;
            return tick.apply(this, arguments);
        };
    });
    await expect.poll(() => page.evaluate(() => window.__idle_ticks)).toBeGreaterThanOrEqual(2);
}

test.describe(`interactions (${LABEL})`, () => {
    // ---- Mouse drags of a handle ---------------------------------------------------------
    // Neighbours: smoke.spec.mjs (a single drag, onChange then onFinish), drag-interval*.spec
    // (bar drags), drag-over-limit.spec.mjs (drag_over_limit on), and the option-routes rows
    // for from_fixed/to_fixed and the per-handle limits.

    // readme Settings, min: "Minimum value"; from: "Start value of the from handle". A handle
    // dragged to the left end of the track holds the minimum.
    // Mutation caught: changeLevel() -> `case "from"`: `this.coords.p_gap = ...` becomes
    // `this.coords.p_gap = 0`, so the press no longer remembers where on the handle it
    // grabbed, the handle's left edge follows the pointer, and the drag lands on 1.
    test('a from handle dragged to the left end lands on min (Settings: min, from)', async ({ page }) => {
        await open(page, DOUBLE);
        await dragHandleTo(page, 'from', 0);
        await expect(page.locator('#slider')).toHaveValue('0;80');
    });

    // readme Settings, max: "Maximum value". A handle dragged to the right end holds the
    // maximum even though its left edge stops one handle width short of the track's end.
    // Mutation caught: convertToRealPercent() -> `var full = 100 - this.coords.p_handle;`
    // becomes `var full = 100;`, and the right end of the travel reads 97 instead of 100.
    test('a to handle dragged to the right end lands on max (Settings: max, to)', async ({ page }) => {
        await open(page, DOUBLE);
        await dragHandleTo(page, 'to', 1);
        await expect(page.locator('#slider')).toHaveValue('20;100');
    });

    // A from handle dragged past the to handle: drag-over-limit.spec.mjs, its "default false" row.

    // readme Settings, drag_over_limit: "Let a dragged handle push the other handle instead
    // of stopping at it", default false: with it off, the dragged handle stops at the other
    // one. This row is the to handle's side of that stop.
    // Mutation caught: calc() -> `case "to"`, `if (this.coords.p_to_real <
    // this.coords.p_from_real) {` becomes `if (false) {`, and the input reads "20;10".
    test('a to handle dragged below the from handle stops on it (Settings: drag_over_limit, default false)', async ({ page }) => {
        await open(page, DOUBLE);
        await dragHandleTo(page, 'to', 0.1);
        await expect(page.locator('#slider')).toHaveValue('20;20');
    });

    // readme Settings, from_min: "Minimum limit for the from handle". The limit sits on the
    // step scale (step 1), so the stop is exact and #882 (a limit off the step scale is
    // crossed by up to half a step) cannot apply. The option-routes spec holds from_min on a
    // single slider; this row is the from handle of a double slider, which calc() clamps in
    // its own branch.
    // Mutation caught: calc() -> `case "from"`, the else branch's `this.coords.p_from_real =
    // this.checkDiapason(this.coords.p_from_real, this.options.from_min,
    // this.options.from_max);` is dropped, and the drag reaches 0.
    test('a from handle dragged below from_min stops at from_min (Settings: from_min)', async ({ page }) => {
        await open(page, { ...DOUBLE, from_min: 10 });
        await dragHandleTo(page, 'from', 0);
        await expect(page.locator('#slider')).toHaveValue('10;80');
    });

    // A to handle dragged past to_max: options-routes.spec.mjs, "to_min and to_max bound the to handle".

    // ---- A drag that starts on a value label ---------------------------------------------
    // Characterization: the readme says nothing about the value labels taking a drag, but
    // the plugin binds a press on the value label of a handle to that handle, so a user can
    // grab the number above a handle and move the handle with it. Moving the pointer by a
    // tenth of the travel moves the value by a tenth of the range, 20 to 30.

    // Mutation caught: bindEvents() -> the single type's `this.$cache.single.on("mousedown.irs_"
    // + this.plugin_count, this.pointerDown.bind(this, "single"));` is dropped, and the press
    // on the label moves nothing.
    test('a drag started on the single value label moves the handle (characterization)', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 20, step: 1 });
        await dragLabelBy(page, '.irs-single', 0.1);
        await expect(page.locator('#slider')).toHaveValue('30');
        await expect(page.locator('#wrap .irs-single')).toHaveText('30');
    });

    // Mutation caught: bindEvents() -> the double type's `this.$cache.from.on("mousedown.irs_"
    // + this.plugin_count, this.pointerDown.bind(this, "from"));` is dropped, and the press
    // on the from label moves nothing.
    test('a drag started on the from value label moves the from handle (characterization)', async ({ page }) => {
        await open(page, DOUBLE);
        await dragLabelBy(page, '.irs-from', 0.1);
        await expect(page.locator('#slider')).toHaveValue('30;80');
    });

    // ---- A press that does not move ------------------------------------------------------
    // readme Settings, onFinish: "Fires when an interaction ends: a handle is released (even
    // without moving)"; onChange: "Fires on each value change made by the user." A press and
    // release on the handle with no movement in between is an interaction that ends and a
    // change that never happened. (smoke.spec.mjs holds the release of a drag that has
    // already rendered, #851; this row never moves at all.)
    // Mutation caught: pointerUp() -> `if ($.contains(this.$cache.cont[0], e.target) ||
    // this.dragging) {` becomes `if (false) {`, and the release fires no onFinish.
    test('a press and release on a handle fires one onFinish and no onChange (Settings: onFinish)', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 30, step: 1 });
        const before = (await events(page)).length;

        await pressHandle(page, 'single');
        await expect.poll(() => typesAfter(page, before)).toEqual(['onFinish']);
        await page.waitForTimeout(400);   // outlast the idle render tick before reading an unchanged value

        expect(await typesAfter(page, before)).toEqual(['onFinish']);
        await expect(page.locator('#slider')).toHaveValue('30');
    });

    // ---- A click on the track ------------------------------------------------------------
    // The fourth point is min + 3 steps. Interpolating its percent instead rounds down to 3.
    test('a click three steps above 0.5 reports 4 (Settings: step, #937)', async ({ page }) => {
        await open(page, { min: 0.5, max: 13.5, step: 1 });
        await clickTrackAt(page, 3 / 13);
        await expect(page.locator('#slider')).toHaveValue('4');
        await expect(page.locator('.irs-single')).toHaveText('4');
    });

    // readme Settings, onFinish, counts a click on the track as an interaction, and
    // smoke.spec.mjs holds a click on a single slider moving the handle to the clicked value.
    // In double type the readme does not say which handle moves; chooseHandle()'s own JSDoc
    // does ("Find closest handle to pointer click"), and the plugin compares the click with the
    // point halfway between the two handles: at or beyond it the to handle moves, before it the
    // from handle. The two rows below are clear of that point; the rows after them sit on it.
    // Mutation caught (these two rows, and the rows on the halfway point after them):
    // chooseHandle() -> `if (real_x >= m_point) {` becomes `if (real_x < m_point) {`, and each
    // click moves the other handle, which then stops on the first: "20;20" and "80;80" here,
    // "50;80" on the tie.
    const CLICKS = [
        { at: 0.1, value: '10;80', title: 'a track click left of the midpoint moves the from handle (characterization)' },
        { at: 0.9, value: '20;90', title: 'a track click right of the midpoint moves the to handle (characterization)' }
    ];
    for (const row of CLICKS) {
        test(row.title, async ({ page }) => {
            await open(page, DOUBLE);
            await clickTrackAt(page, row.at);
            await expect(page.locator('#slider')).toHaveValue(row.value);
        });
    }

    // A click exactly halfway between 20 and 80 moves the to handle: the comparison is `>=`,
    // so the halfway point itself belongs to to. calc() hands chooseHandle() the click as the
    // position of a handle's left edge, on the scale that edge travels (0 to 97.33 on this
    // 600 px track with a 16 px handle, where the value 50 sits at 48.67), and chooseHandle()
    // converts it to the full 0 to 100 scale of the midpoint before it compares (#910). Until
    // that fix the two scales disagreed and this click moved the from handle ("50;80"), as did
    // a click up to about 1.4 values beyond the middle.
    // Mutation caught: chooseHandle() -> `if (real_x >= m_point) {` becomes `if (real_x >
    // m_point) {`, and the click on exactly 50 moves the from handle: "50;80". The dropped
    // conversion (`var real_x = handle_x;`) reds this row and the two after it.
    test('a track click exactly between the handles moves the to handle (chooseHandle(): closest handle)', async ({ page }) => {
        await open(page, DOUBLE);
        await clickTrackAt(page, 0.5);
        await expect(page.locator('#slider')).toHaveValue('20;50');
    });

    // The issue's first example: on this 600 px track a click on 51 is 29 from the to handle
    // and 31 from the from handle, and the to handle moves. Before the fix the click reached
    // the comparison as 49.6 against a midpoint of 50, and the from handle moved: "51;80".
    // The readme names no rule for which handle a click moves; chooseHandle()'s own JSDoc does:
    // "Find closest handle to pointer click".
    // Mutation caught: chooseHandle() -> `var real_x = handle_x;` (the conversion dropped),
    // and the input reads "51;80".
    test('a track click just past the midpoint moves the to handle, the nearer one (chooseHandle(): closest handle, #910)', async ({ page }) => {
        await open(page, DOUBLE);
        await clickTrackAt(page, 0.51);
        await expect(page.locator('#slider')).toHaveValue('20;51');
    });

    // The same scale mix where it grows with the handle's share of the track and with the
    // distance of the midpoint from min. On a 300 px track the 16 px handle takes 5.33 of 100,
    // so a click on 93 used to reach the comparison as about 88 (93 x 0.9467), below the
    // midpoint of 80 and 100, 90. The click is 7 from to and 13 from from, and to moves: the
    // input reads "80;93" (it read "93;100" until #910 was fixed).
    // Mutation caught: chooseHandle() -> `var real_x = handle_x;` and the input reads "93;100".
    test('a track click nearer the to handle moves the to handle (chooseHandle(): closest handle)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 80, to: 100, step: 1 }, { width: '300' });
        await clickTrackAt(page, 0.93);
        await expect(page.locator('#slider')).toHaveValue('80;93');
    });

    // readme Settings, drag_interval: "Let the user drag the whole interval by its bar." With
    // it on, a click on the track moves the whole interval rather than one handle; the readme
    // does not say where it lands. Characterization: the interval keeps its width and is
    // centred on the clicked value, and at either end of the range it stops against that end
    // with its width intact. These rows keep the two handles apart; the #898 rows after them
    // put them on one value first, and interval-click-limits.spec.mjs has the limits (#963).
    // Mutation caught: calc() -> `case "both_one"`, `half = full / 2` becomes `half = full`,
    // and the 20-wide interval comes out 40 wide, "60;100" (the redraw that follows the
    // click runs the same centring once more on the widened pair, which then meets max).
    test('a track click with drag_interval centres the interval on the clicked value (characterization)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 20, to: 40, step: 1, drag_interval: true });
        await clickTrackAt(page, 0.7);
        await expect(page.locator('#slider')).toHaveValue('60;80');
    });

    // Mutation caught: calc() -> `case "both_one"`, the `new_to > 100` branch drops
    // `new_from = new_to - full;`, and the interval lands on "87;100", narrowed by the end.
    test('a track click with drag_interval near max keeps the interval width against the end (characterization)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 20, to: 40, step: 1, drag_interval: true });
        await clickTrackAt(page, 0.95);
        await expect(page.locator('#slider')).toHaveValue('80;100');
    });

    // The mirror at min. calc()'s `both_one` case centres the 20-wide interval on the click
    // at 5, which would put it on -5 to 15, and its `new_from < 0` branch moves the pair up
    // to start on 0 with the width kept: "0;20".
    // Mutation caught: calc() -> `case "both_one"`, the `new_from < 0` branch drops
    // `new_to = new_from + full;`, and the interval lands on "0;12", narrowed by the end.
    test('a track click with drag_interval near min keeps the interval width against the end (characterization)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 60, to: 80, step: 1, drag_interval: true });
        await clickTrackAt(page, 0.05);
        await expect(page.locator('#slider')).toHaveValue('0;20');
    });

    // readme Settings, hide_from_to: "Hide the from and to value labels", off by default, so a
    // double slider shows its values; with both handles on one value it shows one value label
    // for the pair (rendering.spec.mjs pins that for a slider built that way). A user puts the
    // handles on one value by dragging one onto the other, which the slider allows when no
    // min_interval is set. A click on the track then moves the pair (drag_interval), and one
    // value label stays on show, reading the value the pair moved to; the click focused the
    // track, and a right-arrow press that follows carries the pair one step with the label
    // following it. Until #898 was fixed every value label came out hidden after that click,
    // the merged one and both single ones, and stayed hidden through every press after it.
    // Mutations caught: drawLabels() -> in the branch for a pair on one value, the final
    // `else` back to `else if (!this.target)`, and no value label shows after the click; or
    // the line there that hides the merged label dropped, and the merged label shows next to
    // the from label.
    test('a track click with drag_interval on a pair dragged onto one value keeps a value label on show (#898)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 40, to: 60, step: 1, drag_interval: true });
        await dragHandleTo(page, 'from', 0.8);   // past the to handle: the from handle stops on it
        await expect(page.locator('#slider')).toHaveValue('60;60');
        await expect.poll(() => shownLabels(page)).toEqual(['60']);   // before the click: one label, 60
        await clickTrackAt(page, 0.3);
        await expect(page.locator('#slider')).toHaveValue('30;30');
        await expect.poll(() => shownLabels(page)).toEqual(['30']);
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#slider')).toHaveValue('31;31');
        await expect.poll(() => shownLabels(page)).toEqual(['31']);
    });

    // The example of #898 itself: a slider built with both handles on 50 shows one value
    // label, 50 (rendering.spec.mjs pins that), and a click on the track with drag_interval
    // carries the pair to the clicked value with one value label on show, reading it.
    // Mutations caught: the same two as the row above.
    test('a track click with drag_interval on a pair built on one value keeps a value label on show (#898)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 50, to: 50, step: 1, drag_interval: true });
        await expect.poll(() => shownLabels(page)).toEqual(['50']);   // before the click: one label, 50
        await clickTrackAt(page, 0.3);
        await expect(page.locator('#slider')).toHaveValue('30;30');
        await expect.poll(() => shownLabels(page)).toEqual(['30']);
    });

    // ---- The keyboard --------------------------------------------------------------------
    // readme Settings, keyboard: "Keyboard controls. Left: ←, ↓, A, S. Right: →, ↑, W, D".
    // Each of the eight keys moves the handle by one step. smoke.spec.mjs holds the arrows'
    // step size and callbacks, the double-type default handle and the arrows after a click on
    // `to` (#759); the drag_interval keyboard rows (#825) live there too. What is new here is
    // every key, on each of the three handles a press can drive.
    // Mutation caught: key() -> drop one `case` label, e.g. `case 83: // S`, and that key's
    // three rows go red (the press moves nothing).
    const KEYS = [
        { key: 's', name: 'S', delta: -1 },
        { key: 'a', name: 'A', delta: -1 },
        { key: 'ArrowDown', name: 'Down', delta: -1 },
        { key: 'ArrowLeft', name: 'Left', delta: -1 },
        { key: 'w', name: 'W', delta: 1 },
        { key: 'd', name: 'D', delta: 1 },
        { key: 'ArrowUp', name: 'Up', delta: 1 },
        { key: 'ArrowRight', name: 'Right', delta: 1 }
    ];
    for (const { key, name, delta } of KEYS) {
        const verb = delta < 0 ? 'decreases' : 'increases';

        test(`${name} ${verb} a single slider by one step (Settings: keyboard)`, async ({ page }) => {
            await open(page, { min: 0, max: 100, from: 50, step: 1 });
            await focusTrack(page);
            await page.keyboard.press(key);
            await expect(page.locator('#slider')).toHaveValue(String(50 + delta));
        });

        test(`${name} ${verb} the to handle after a click on it (Settings: keyboard)`, async ({ page }) => {
            await open(page, { type: 'double', min: 0, max: 100, from: 40, to: 60, step: 1 });
            await pressHandle(page, 'to');
            await page.keyboard.press(key);
            await expect(page.locator('#slider')).toHaveValue(`40;${60 + delta}`);
        });

        test(`${name} ${verb} the from handle after a click on it (Settings: keyboard)`, async ({ page }) => {
            await open(page, { type: 'double', min: 0, max: 100, from: 40, to: 60, step: 1 });
            await pressHandle(page, 'from');
            await page.keyboard.press(key);
            await expect(page.locator('#slider')).toHaveValue(`${40 + delta};60`);
        });
    }

    // The plugin's key() returns early when Alt, Ctrl, Shift or Meta is held, so a shortcut
    // such as Shift+Right is left to the page. The readme's keyboard row does not qualify
    // its keys; this pins the Shift half of that guard.
    // Mutation caught: key() -> drop `|| e.shiftKey` from the early-return guard, and the
    // press moves the handle to 51.
    test('a press with Shift held moves nothing and fires nothing (key() modifier guard)', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 50, step: 1 });
        await focusTrack(page);
        await page.keyboard.press('Shift+ArrowRight');
        await page.waitForTimeout(400);   // outlast the idle render tick before reading an unchanged value

        await expect(page.locator('#slider')).toHaveValue('50');
        expect(await typesAfter(page, 0)).toEqual(['onStart']);
    });

    // readme Settings, from_fixed: "Fix the position of the from handle." A key press aimed
    // at a fixed handle moves nothing. Characterization of what it reports: the press still
    // ends as an interaction, so each one fires onFinish (and no onChange), exactly as the
    // click on the handle before it did.
    // Mutation caught: calc() -> `case "from"`, `if (this.options.from_fixed) {` becomes
    // `if (false) {`, and the first press moves the handle: the log gains an onChange
    // before that press's onFinish.
    test('keys on a fixed from handle move nothing and each fires onFinish (Settings: from_fixed, characterization)', async ({ page }) => {
        await open(page, { ...DOUBLE, from_fixed: true });
        await pressHandle(page, 'from');
        await expect.poll(() => typesAfter(page, 0)).toEqual(['onStart', 'onFinish']);

        await page.keyboard.press('ArrowRight');
        await expect.poll(() => typesAfter(page, 0)).toEqual(['onStart', 'onFinish', 'onFinish']);
        await page.keyboard.press('ArrowLeft');
        await expect.poll(() => typesAfter(page, 0)).toEqual(['onStart', 'onFinish', 'onFinish', 'onFinish']);
        await page.waitForTimeout(400);   // outlast the idle render tick before reading an unchanged value

        await expect(page.locator('#slider')).toHaveValue('20;80');
        expect(await typesAfter(page, 0)).toEqual(['onStart', 'onFinish', 'onFinish', 'onFinish']);
    });

    // The example of #891. readme Settings, onFinish: "Fires when an interaction ends: [...] or
    // a key is pressed"; from_fixed: "Fix the position of the from handle." With drag_interval
    // a click at the middle of 30..70 lands on the bar, and the key press after it is handed to
    // the whole interval, which a fixed handle keeps where it is. The press still ends as an
    // interaction: one onFinish, no onChange, the input unchanged. Until #891 was fixed the
    // press fired nothing, and neither did any press after it.
    // The click has to land on the bar: a click on the bare track leaves the keyboard on a
    // handle, where the press always fired its onFinish, so the row would pass with the bug back.
    // The element under the click point is checked before the click.
    // Mutations caught: moveIntervalByKey() -> its fixed-handle guard back to a bare `return;`,
    // and the press adds nothing to the log; the pair set off the middle of the track (`from:
    // 10, to: 30` in the open() call), so the click lands on the bare track and the check on the
    // element under it fails.
    test('a key press after a click on the bar with drag_interval and a fixed from handle fires one onFinish and moves nothing (#891)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 30, to: 70, step: 1, from_fixed: true, drag_interval: true });
        expect(await classesAt(page, await trackPointAt(page, 0.5)), 'the click lands on the bar').toContain('irs-bar');
        await clickTrackAt(page, 0.5);
        await expect.poll(() => typesAfter(page, 0)).toEqual(['onStart', 'onFinish']);   // the click's own onFinish
        await focusTrack(page);

        await page.keyboard.press('ArrowRight');
        await expect.poll(() => typesAfter(page, 0)).toEqual(['onStart', 'onFinish', 'onFinish']);
        await page.waitForTimeout(400);   // outlast the idle render tick before reading an unchanged value

        await expect(page.locator('#slider')).toHaveValue('30;70');
        expect(await typesAfter(page, 0)).toEqual(['onStart', 'onFinish', 'onFinish']);
    });

    // readme Settings, from_min and to_max: a handle already on its limit stays there when a
    // key presses it further. The limits sit on the step scale (#882 cannot apply).
    // Mutation caught: calc() -> `case "from"`, the else branch's checkDiapason() call is
    // dropped (the same line the from_min drag row names), and the press reaches 9.
    test('a key press past from_min leaves the from handle on the limit (Settings: from_min, keyboard)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 10, to: 90, step: 1, from_min: 10, to_max: 90 });
        await pressHandle(page, 'from');
        await page.keyboard.press('ArrowLeft');
        await page.waitForTimeout(400);   // outlast the idle render tick before reading an unchanged value
        await expect(page.locator('#slider')).toHaveValue('10;90');
    });

    // Mutation caught: calc() -> `case "to"`, the else branch's `this.coords.p_to_real =
    // this.checkDiapason(this.coords.p_to_real, this.options.to_min, this.options.to_max);`
    // is dropped, and the press reaches 91.
    test('a key press past to_max leaves the to handle on the limit (Settings: to_max, keyboard)', async ({ page }) => {
        await open(page, { type: 'double', min: 0, max: 100, from: 10, to: 90, step: 1, from_min: 10, to_max: 90 });
        await pressHandle(page, 'to');
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(400);   // outlast the idle render tick before reading an unchanged value
        await expect(page.locator('#slider')).toHaveValue('10;90');
    });

    // The example of #893. readme note "step": "min: 0.5, step: 1 gives 0.5, 2, 3, 4", and a key
    // press moves to the next or the previous of those values. In 2.5.0 the press started from
    // the value's own position, half a step away from the point the slider moves on, so the
    // snap back onto that point used up part of the press: from 7 the right arrow reached 9, and
    // from 9 the left arrow moved nothing.
    // Mutation caught: moveByKey() -> the "single" case back to `p_real =
    // this.coords.p_single_real + step;`, and the first row reads 9, the second stays on 9.
    test('on min 0.5, step 1 the right arrow moves from 7 to 8 (Settings: step, keyboard, #893)', async ({ page }) => {
        await open(page, { min: 0.5, max: 10.5, step: 1, from: 7 });
        await focusTrack(page);
        await expect(page.locator('#slider')).toHaveValue('7');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#slider')).toHaveValue('8');
    });

    test('on min 0.5, step 1 the left arrow moves from 9 to 8 (Settings: step, keyboard, #893)', async ({ page }) => {
        await open(page, { min: 0.5, max: 10.5, step: 1, from: 9 });
        await focusTrack(page);
        await expect(page.locator('#slider')).toHaveValue('9');
        await page.keyboard.press('ArrowLeft');
        await expect(page.locator('#slider')).toHaveValue('8');
    });

    // The same press on the to handle of a double slider, which a press on it hands the
    // keyboard. On this scale a press on a handle can itself move it one value on (a press on
    // the to handle at 5 moves it to 6), and float noise in the handle's position decides at
    // which values, so the press is made at max, where the handle cannot move. Two left arrows
    // bring it to 9, read before the press under test.
    // Mutation caught: moveByKey() -> the "to" case back to `p_real = this.coords.p_to_real +
    // step;`, and the press from 9 stays on 9.
    test('on min 0.5, step 1 the left arrow moves the to handle from 9 to 8 (Settings: step, keyboard, #893)', async ({ page }) => {
        await open(page, { type: 'double', min: 0.5, max: 10.5, step: 1, from: 3, to: 10.5 });
        await pressHandle(page, 'to');
        await expect(page.locator('#slider')).toHaveValue('3;10.5');
        await page.keyboard.press('ArrowLeft');
        await expect(page.locator('#slider')).toHaveValue('3;10');
        await page.keyboard.press('ArrowLeft');
        await expect(page.locator('#slider')).toHaveValue('3;9');
        await page.keyboard.press('ArrowLeft');
        await expect(page.locator('#slider')).toHaveValue('3;8');
    });

    // drag_interval: a click on the bare track left of the pair centres the pair on the click and
    // hands the keyboard to the whole interval, and the right arrow moves it one value on. The
    // element under the click point is checked first: a click on the bar takes another key path.
    // Mutation caught: moveByKey() -> the "both_one" case takes the middle of the pair from
    // `this.result.from_percent` and `this.result.to_percent` again, and the press lands on 5;7.
    test('on min 0.5, step 1 with drag_interval the right arrow after a track click moves the interval from 3;5 to 4;6 (Settings: step, drag_interval, keyboard, #893)', async ({ page }) => {
        await open(page, { type: 'double', min: 0.5, max: 10.5, step: 1, from: 7, to: 9, drag_interval: true });
        expect(await classesAt(page, await trackPointAt(page, 0.3)), 'the click lands on the bare track').toContain('irs-line');
        await clickTrackAt(page, 0.3);
        await expect(page.locator('#slider')).toHaveValue('3;5');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#slider')).toHaveValue('4;6');
    });

    // The slider of #881. readme Settings, min_interval: "Smallest interval between the
    // handles"; drag_over_limit: "Let a dragged handle push the other handle instead of
    // stopping at it. [...] it still respects `min_interval`"; note "step": "min: 0.5, step: 1
    // gives 0.5, 2, 3, 4". The to handle rests on max, 10.5, where it cannot be pushed any
    // further, and the from handle dragged to the right end stops on 9, the largest of those
    // values at least 1 below 10.5. Before the fix it stopped on 10, half the interval away.
    // Each row reads the starting pair first, so a row whose drag never took hold cannot pass,
    // and reads the onFinish the drag fires (readme Settings, onFinish), which reports 9;10.5,
    // and it reads the list again once two idle render ticks have run (afterTwoIdleTicks()), so a
    // second, late onFinish fails the row too (mutation: `this.is_key = true;` added at the end
    // of pointerUp(), which makes the next idle tick fire another onFinish).
    // Mutation caught: pushHandle() -> the clamped-back handle returned as
    // `current: this.convertToPercent(current),` without fitEndInterval(), and the drag ends
    // on 10;10.5.
    test('on min 0.5, step 1 with min_interval 1 and drag_over_limit, from dragged to the end stops on 9 below a to on 10.5 (Settings: min_interval, drag_over_limit, #881)', async ({ page }) => {
        await open(page, { type: 'double', min: 0.5, max: 10.5, step: 1, from: 8, to: 10.5, min_interval: 1, drag_over_limit: true });
        await expect(page.locator('#slider')).toHaveValue('8;10.5');
        await dragHandleTo(page, 'from', 1);
        await expect(page.locator('#slider')).toHaveValue('9;10.5');
        await expect.poll(() => finishedPairs(page)).toEqual([[9, 10.5]]);
        await afterTwoIdleTicks(page);
        expect(await finishedPairs(page)).toEqual([[9, 10.5]]);
    });

    // The same drag without drag_over_limit, where the from handle stops at the to handle's
    // interval instead of pushing it. Mutation caught: checkMinInterval() -> the from case
    // returning `this.convertToPercent(next - o.min_interval)` without fitEndInterval(), and
    // the drag ends on 10;10.5.
    test('on min 0.5, step 1 with min_interval 1, from dragged to the end stops on 9 below a to on 10.5 (Settings: min_interval, #881)', async ({ page }) => {
        await open(page, { type: 'double', min: 0.5, max: 10.5, step: 1, from: 8, to: 10.5, min_interval: 1 });
        await expect(page.locator('#slider')).toHaveValue('8;10.5');
        await dragHandleTo(page, 'from', 1);
        await expect(page.locator('#slider')).toHaveValue('9;10.5');
        await expect.poll(() => finishedPairs(page)).toEqual([[9, 10.5]]);
        await afterTwoIdleTicks(page);
        expect(await finishedPairs(page)).toEqual([[9, 10.5]]);
    });

    // The mirror at min: on min 0.4, max 10.4, step 1 the values are 0.4, 1, 2 ... 10, 10.4
    // (readme note "step"). The from handle rests on min, 0.4, and the to handle dragged to the
    // left end stops on 2, the smallest of those values at least 1 above 0.4. Before the fix it
    // stopped on 1, 0.6 away. Mutation caught: checkMinInterval() -> the to case returning
    // `this.convertToPercent(next + o.min_interval)` without fitEndInterval(), and the drag
    // ends on 0.4;1.
    test('on min 0.4, step 1 with min_interval 1, to dragged to the start stops on 2 above a from on 0.4 (Settings: min_interval, #881)', async ({ page }) => {
        await open(page, { type: 'double', min: 0.4, max: 10.4, step: 1, min_interval: 1, from: 0.4, to: 5 });
        await expect(page.locator('#slider')).toHaveValue('0.4;5');
        await dragHandleTo(page, 'to', 0);
        await expect(page.locator('#slider')).toHaveValue('0.4;2');
        await expect.poll(() => finishedPairs(page)).toEqual([[0.4, 2]]);
        await afterTwoIdleTicks(page);
        expect(await finishedPairs(page)).toEqual([[0.4, 2]]);
    });

    // ---- Touch drags ---------------------------------------------------------------------
    // readme feature list: the slider supports touch. Real touch events go through CDP,
    // which only chromium offers (see helpers.mjs, touchDrag). features.spec.mjs holds the
    // touch row for a coincident pair (#507); these are the plain drags of each handle and
    // of the drag_interval bar.

    // Mutation caught: bindEvents() -> drop `this.$cache.s_single.on("touchstart.irs_" +
    // this.plugin_count, this.pointerDown.bind(this, "single"));`, and the touch moves nothing.
    test('a touch drag moves the single handle (Settings: type)', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
        await open(page, { min: 0, max: 100, from: 20, step: 1 });
        await touchDragTo(page, 'single', 0.6);
        await expect(page.locator('#slider')).toHaveValue('60');
    });

    // Mutation caught: bindEvents() -> drop `this.$cache.s_from.on("touchstart.irs_" +
    // this.plugin_count, this.pointerDown.bind(this, "from"));`, and the touch moves nothing.
    test('a touch drag moves the from handle (Settings: type)', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
        await open(page, DOUBLE);
        await touchDragTo(page, 'from', 0.4);
        await expect(page.locator('#slider')).toHaveValue('40;80');
    });

    // Mutation caught: bindEvents() -> drop `this.$cache.s_to.on("touchstart.irs_" +
    // this.plugin_count, this.pointerDown.bind(this, "to"));`, and the touch moves nothing.
    test('a touch drag moves the to handle (Settings: type)', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
        await open(page, DOUBLE);
        await touchDragTo(page, 'to', 0.6);
        await expect(page.locator('#slider')).toHaveValue('20;60');
    });

    // readme Settings, drag_interval: the whole interval moves by its bar, and it keeps its
    // width. A touch moved a tenth of the travel carries 20..40 to 30..50.
    // Mutation caught: bindEvents() -> drop `this.$cache.bar.on("touchstart.irs_" +
    // this.plugin_count, this.pointerDown.bind(this, "both"));`, and the touch moves nothing.
    test('a touch drag of the bar moves the whole interval and keeps its width (Settings: drag_interval)', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
        await open(page, { type: 'double', min: 0, max: 100, from: 20, to: 40, step: 1, drag_interval: true });
        const line = await page.locator('#wrap .irs-line').boundingBox();
        const handle = await page.locator('#wrap .irs-handle').first().boundingBox();
        // touchDrag() moves by a fraction of the whole line; a tenth of the travel is this.
        await touchDrag(page, '#wrap .irs-bar', 0.1 * (line.width - handle.width) / line.width);
        await expect(page.locator('#slider')).toHaveValue('30;50');
    });

    // ---- A slider whose min equals max (#896) --------------------------------------------
    // readme Settings, onFinish: "Fires when an interaction ends: a handle is released (even
    // without moving), the track (the line the handles move on) is clicked, or a key is
    // pressed." A slider with a zero value range (min equal to max) has one value and nowhere
    // to move, and each of those is still an interaction that ends: one onFinish, no onChange,
    // no change or input event, the value where it was. Up to 2.6.0 such a slider bound no
    // handler at all and fired nothing. The unit file test/unit/zero-range-interactions.test.mjs holds every
    // gesture of both types; these rows are the real mouse and keyboard on a rendered slider.
    // Mutation caught (each row below that expects an onFinish): bindEvents() -> the 2.6.0
    // early return `if (this.no_diapason) { return; }` put back, and nothing fires.

    /** Callback and field events recorded after the first `n`. */
    const recordedAfter = async (page, n) => (await events(page)).slice(n);

    /** The onFinish payload fields that must equal the onStart payload of the same slider. */
    const PAYLOAD = ['from', 'to', 'min', 'max', 'from_percent', 'to_percent', 'from_value', 'to_value', 'from_pretty', 'to_pretty'];
    const payloadOf = (e) => Object.fromEntries(PAYLOAD.map((k) => [k, e[k]]));

    test('min equals max: a drag of the handle fires one onFinish carrying the onStart payload (Settings: onFinish, #896)', async ({ page }) => {
        await open(page, { min: 5, max: 5 }, { dom_events: '1' });
        const start = (await events(page)).find((e) => e.type === 'onStart');
        // The literal values first, so the comparison below cannot pass on two equally wrong payloads.
        expect(payloadOf(start)).toEqual({
            from: 5, to: 5, min: 5, max: 5, from_percent: 0, to_percent: 0,
            from_value: null, to_value: null, from_pretty: '5', to_pretty: '5'
        });
        const n = (await events(page)).length;

        await dragHandleTo(page, 'single', 0.6);
        await expect.poll(async () => (await recordedAfter(page, n)).map((e) => e.type)).toEqual(['onFinish']);
        await afterTwoIdleTicks(page);

        const after = await recordedAfter(page, n);
        expect(after.map((e) => e.type)).toEqual(['onFinish']);
        expect(payloadOf(after[0])).toEqual(payloadOf(start));
        await expect(page.locator('#slider')).toHaveValue('5');
        await expect(page.locator('#wrap .irs-single')).toHaveText('5');
    });

    test('min equals max: each arrow key on the focused track fires one onFinish (Settings: onFinish, keyboard, #896)', async ({ page }) => {
        await open(page, { min: 5, max: 5 }, { dom_events: '1' });
        const n = (await events(page)).length;

        await focusTrack(page);
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await recordedAfter(page, n)).map((e) => e.type)).toEqual(['onFinish']);
        await afterTwoIdleTicks(page);
        await page.keyboard.press('ArrowLeft');
        await expect.poll(async () => (await recordedAfter(page, n)).map((e) => e.type)).toEqual(['onFinish', 'onFinish']);
        await afterTwoIdleTicks(page);

        expect((await recordedAfter(page, n)).map((e) => e.type)).toEqual(['onFinish', 'onFinish']);
        await expect(page.locator('#slider')).toHaveValue('5');
    });

    test('min equals max, double type: a click on the track fires one onFinish (Settings: onFinish, #896)', async ({ page }) => {
        await open(page, { type: 'double', min: 5, max: 5 }, { dom_events: '1' });
        const n = (await events(page)).length;

        await clickTrackAt(page, 0.7);
        await expect.poll(async () => (await recordedAfter(page, n)).map((e) => e.type)).toEqual(['onFinish']);
        await afterTwoIdleTicks(page);

        expect((await recordedAfter(page, n)).map((e) => e.type)).toEqual(['onFinish']);
        await expect(page.locator('#slider')).toHaveValue('5;5');
    });

    // readme Settings, values: a list of entries the slider moves over; one entry is the same
    // slider as min equal to max, reached the other way.
    test('a values array with one entry: a press and release on the handle fires one onFinish (Settings: onFinish, values, #896)', async ({ page }) => {
        await open(page, { values: ['only'] }, { dom_events: '1' });
        const n = (await events(page)).length;

        await pressHandle(page, 'single');
        await expect.poll(async () => (await recordedAfter(page, n)).map((e) => e.type)).toEqual(['onFinish']);
        await afterTwoIdleTicks(page);

        const after = await recordedAfter(page, n);
        expect(after.map((e) => e.type)).toEqual(['onFinish']);
        expect(after[0]).toMatchObject({ from: 0, from_value: 'only', from_pretty: 'only' });
        await expect(page.locator('#slider')).toHaveValue('only');
    });

    // Characterization (green before and after the fix: 2.6.0 binds nothing on a zero value
    // range). readme Settings, block: "Block the slider but keep the input enabled". The mask
    // block lays over the slider spans the track from -1% to 101%, but a value label wider than
    // the handle is not kept inside the container without force_edges, and on a zero value range
    // the handle sits at the left end, so a long label sticks out past the mask's left edge. A
    // press there lands on the label itself, not on the mask, and a blocked slider must still
    // answer nothing; so must a press on the handle and an arrow key on the focused track.
    // Since #921 pointerDown() drops a press on any blocked slider, so the press checks below no
    // longer depend on the gate in bindEvents() (the key check never did: key() has dropped it
    // since #890). The row also asserts that the slider
    // binds nothing on the body and the window (its own `.irs_N` handlers, read through jQuery's
    // event store), which is what the gate pins. Mutation caught: `this.options.block ||` dropped
    // from the gate in bindEvents(): the slider binds its move and release handlers on the body
    // and the window, and that assertion goes red.
    test('a blocked one-entry values slider: a press on a long value label outside the mask, a press on the handle and a key fire nothing (Settings: block, #896)', async ({ page }) => {
        await open(page, { values: ['Not available'], block: true }, { dom_events: '1' });
        const label = await page.locator('#wrap .irs-single').boundingBox();
        const mask = await page.locator('#wrap .irs-disable-mask').boundingBox();
        const point = { x: label.x + 3, y: label.y + label.height / 2 };
        // Setup: the point is left of the mask and on the label, so the press reaches the label.
        expect(point.x).toBeLessThan(mask.x);
        expect(await classesAt(page, point)).toContain('irs-single');
        const n = (await events(page)).length;
        // A slider on a zero value range that is blocked binds nothing on the page.
        expect(await ownPageHandlers(page)).toEqual({ window: {}, body: {} });

        await page.mouse.click(point.x, point.y);
        await pressHandle(page, 'single');
        await focusTrack(page);
        await page.keyboard.press('ArrowRight');
        await afterTwoIdleTicks(page);

        expect(await recordedAfter(page, n)).toEqual([]);
        await expect(page.locator('#slider')).toHaveValue('Not available');
    });

    // Characterization (green before and after the fix). A slider with a value range is
    // unchanged: the still press on its handle fires one onFinish and nothing else (the row "a
    // press and release on a handle fires one onFinish and no onChange" above), and a drag
    // moves it and reports the move.
    // Mutation caught: calcWithStep() -> the zero-range test `if (this.options.min ===
    // this.options.max) {` becomes `if (this.options.min <= this.options.max) {`: every snap
    // answers 0, the drag takes the handle to min, the input reads "0" instead of "60" (onChange
    // and change still fire for that move).
    test('a slider with a value range still moves and reports the move next to the zero-range fix (#896 pin)', async ({ page }) => {
        await open(page, { min: 0, max: 100, from: 20, step: 1 }, { dom_events: '1' });
        const n = (await events(page)).length;

        await dragHandleTo(page, 'single', 0.6);
        await expect(page.locator('#slider')).toHaveValue('60');
        await expect.poll(async () => (await recordedAfter(page, n)).map((e) => e.type).filter((t) => t === 'onFinish')).toEqual(['onFinish']);
        const types = (await recordedAfter(page, n)).map((e) => e.type);
        expect(types).toContain('onChange');
        expect(types).toContain('dom:change');
    });
});
