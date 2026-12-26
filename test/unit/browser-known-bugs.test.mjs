import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KNOWN_BUGS, judgeStage, matchKnownBug } from '../browser/lib/known-bugs.mjs';
import { INVARIANTS } from '../browser/lib/invariants.mjs';
import { BAR_DRAG_FRACTION, S1_TARGET, S2_TARGET } from '../browser/matrix/script.mjs';

// #877: the known-bug register. Every entry below is fed the minimal configuration from
// its issue -- the one the matrix reproduces the bug with -- and a neighbouring
// configuration that differs in exactly the option the bug needs. An entry that matched
// the neighbour would annotate a healthy cell away; an entry that missed its own
// configuration would leave the matrix red on a bug that is already filed. Both halves
// are what these tests pin.
//
// The register never reads the outcome state (ctx.state): a predicate that watched the
// value it is excusing would stop matching the day the bug is fixed, and the matrix's
// "no longer reproduces" check -- the thing that forces a fix to retire its register
// line -- would never fire. Config, stage, the stage's own promise, the state the stage
// STARTED from (ctx.prev) and the environment the run is in (ctx.env) are all a predicate
// may read, which is exactly what the contexts below carry.

const INVARIANT_IDS = INVARIANTS.map((inv) => inv.id);

/**
 * The two environments test/browser/lib/env.mjs can report. jQuery 3.3 and later measure a
 * slider built inside a display:none container as zero wide; the builds before 3.3 measure
 * it as 100 px, and the slider renders at init as a visible one does.
 */
const BLIND = { jquery: '3.7.1', hiddenTrackMeasuresZero: true };
const SIGHTED = { jquery: '1.8.3', hiddenTrackMeasuresZero: false };

/**
 * A matrix context in the shape matrix.spec.mjs builds, minus the outcome state.
 *
 * `env` defaults to BLIND, the environment of the jQuery 3.7.1 matrix cell. No entry reads it
 * since #888/#897; the hidden-container rows pass both environments to show the answer is the
 * same on each. A test that needs a context with no env at all passes `env: undefined`.
 */
const ctxOf = (cfg, stage, over = {}) => ({
    cfg,
    stage,
    prev: over.prev || null,
    expectations: over.expectations || {},
    env: 'env' in over ? over.env : BLIND,
    state: { values: { from: null, to: null }, container: { exists: true, classes: [] }, events: [] }
});

/** The state a stage started from, as far as the register is allowed to read it. */
const prevOf = (from, to = null) => ({ values: { from, to } });

/** The issue number the register matches with, or null. */
const hit = (cfg, stage, id, over) => {
    const found = matchKnownBug(ctxOf(cfg, stage, over), id);
    return found ? found.issue : null;
};

/**
 * The issue number the register answers ONE failure message with, or null: two entries can
 * match the same configuration and rule, and the message is what tells them apart.
 */
const answers = (cfg, stage, id, message, over) => {
    const found = matchKnownBug(ctxOf(cfg, stage, over), id, message);
    return found ? found.issue : null;
};

/**
 * One payload-text failure of the callbacks rule, spelled the way lib/invariants.mjs
 * reports it (its report() writes "<id>: <what> (expected <x>, got <y>) after <stage>", and
 * a string expectation is quoted while a number is not).
 *
 * @param {string} type    the callback the payload came from
 * @param {string} field   from_pretty, to_pretty, min_pretty or max_pretty
 * @param {string} expected the text the readme promises
 * @param {string} got     the value the payload carried, as the report prints it
 * @param {string} [stage]
 * @returns {string}
 */
const prettyFailure = (type, field, expected, got, stage = 'S0') =>
    `callbacks: ${type} payload: ${field} must be the formatted ${field.slice(0, field.indexOf('_'))} value `
    + `(expected ${JSON.stringify(expected)}, got ${got}) after ${stage}`;

/** Every (stage, invariant) pair the register matches for a config. */
const allHits = (cfg, over) => {
    // Every stage of the matrix script, S9 -- the build that follows destroy() -- included.
    const stages = ['S0', 'S1', 'S2', 'S3', 'S4a', 'S4b', 'S4c', 'S4d', 'S5', 'S6', 'S7', 'S8', 'S9'];
    const found = [];
    for (const stage of stages) {
        for (const id of INVARIANT_IDS) {
            const issue = hit(cfg, stage, id, over);
            if (issue) found.push(`${stage}/${id}=#${issue}`);
        }
    }
    return found;
};

// ------------------------------------------------------------------- structure

// Bug caught: an entry filed without its issue number or its one-line title, which would
// annotate a matrix cell with nothing a reader could look up.
test('every register entry carries an issue number, a title, a predicate and a message pattern', () => {
    assert.equal(KNOWN_BUGS.length, 3);   // #888 and #897 retired (fixed)
    const issues = KNOWN_BUGS.map((bug) => bug.issue);
    assert.deepEqual(issues, [...new Set(issues)], 'an issue must have one entry');
    for (const bug of KNOWN_BUGS) {
        assert.equal(typeof bug.issue, 'number', 'issue number');
        assert.ok(bug.title && bug.title.length > 15, `#${bug.issue} needs a one-line title`);
        assert.equal(typeof bug.matches, 'function', `#${bug.issue} needs a predicate`);
        // Bug caught: an entry without its `what` pattern, which would annotate away every
        // failure of an invariant it was filed against instead of the one it describes.
        assert.ok(bug.what instanceof RegExp, `#${bug.issue} needs a what pattern`);
    }
});

// The register exists to excuse filed bugs, not to blanket a matrix cell.
// Bug caught: a predicate that forgot to check its own option (e.g. `id === 'limits'`
// alone), which would annotate away every failure of a healthy slider.
//
// No entry matches a plain slider at any stage, single, double or in values mode. Until
// #883 was fixed, every slider without a values array matched its S6 and S7 callbacks
// lines.
test('a plain healthy slider matches no entry at any stage', () => {
    assert.deepEqual(allHits({ min: 0, max: 100, from: 30, step: 1, grid: true }), []);
    assert.deepEqual(allHits({ type: 'double', min: 0, max: 100, from: 20, to: 60, step: 1 }), []);
    assert.deepEqual(allHits({ values: [10, 20, 30], from: 1 }), []);
});

// ------------------------------------------------------------------ the script

// Half of what a predicate knows comes from the script matrix.spec.mjs drives the slider
// with: #882 asks whether a drag stage drove a handle INTO its own limit, #879 how far the
// bar drag carries the handles. Those numbers live in
// test/browser/matrix/script.mjs, which the spec and the known-bug list both read, and the
// fractions below are taken from there rather than typed out -- so this test moves with the
// script and fails when the list stops moving with it.
// Bug caught: the list keeping drag targets of its own (the STAGE_DRAG_TARGETS /
// S3_CLICK_FRACTION pair it used to carry), which goes on excusing cells at the old target
// the day the script aims somewhere else.
test('the register predicates aim where the script aims', () => {
    const track = { type: 'double', min: 0, max: 1000, step: 10, from: 300, to: 700 };
    const at = (fraction) => track.min + fraction * (track.max - track.min);

    // S1 drives the from handle to its fraction of the track. With a whole-number step the
    // plugin rounds a limit to a whole number, so 200.4 lands on 200 and 199.4 on 199: both
    // are limits a handle ends up below (#882). Only the first one stands in the way of the
    // drag; the second is never reached, and nothing is excused.
    const s1 = { prev: prevOf(300, 700), expectations: { changed: true, handle: 'from' } };
    assert.equal(hit({ ...track, from_min: at(S1_TARGET) + 0.4 }, 'S1', 'limits', s1), 882);
    assert.equal(hit({ ...track, from_min: at(S1_TARGET) - 0.6 }, 'S1', 'limits', s1), null);

    // S2 drives the to handle the other way, so its mirror is a to_max that rounds up.
    const s2 = { prev: prevOf(300, 700), expectations: { changed: true, handle: 'to' } };
    assert.equal(hit({ ...track, to_max: at(S2_TARGET) - 0.4 }, 'S2', 'limits', s2), 882);
    assert.equal(hit({ ...track, to_max: at(S2_TARGET) + 0.6 }, 'S2', 'limits', s2), null);

    // S5 carries the pair one bar drag to the right, so a from_max inside that travel is
    // reached (#879) and one beyond it is not.
    const travel = BAR_DRAG_FRACTION * (track.max - track.min);
    const barDrag = { prev: prevOf(300, 500), expectations: { bar: true, changed: true } };
    assert.equal(hit({ ...track, drag_interval: true, from_max: 300 + travel - 10 }, 'S5', 'intervals', barDrag), 879);
    assert.equal(hit({ ...track, drag_interval: true, from_max: 300 + travel + 10 }, 'S5', 'intervals', barDrag), null);
});

// ------------------------------------------------------------ #882 limits off scale

// The handle is clamped to the limit and then rounded onto the scale. A limit that is not a
// point of the scale can so end up on the wrong side of the handle, by up to half a step.
test('#882 matches a limit off the step scale, not one on it', () => {
    const off = { min: 0.5, max: 10.5, step: 1, from: 1.5, from_min: 2.4 };
    assert.equal(hit(off, 'S0', 'limits'), 882);

    // 3 is a point of the 0.5 / step 1 scale (0.5, 2, 3, 4 ...), so nothing is rounded away.
    const on = { min: 0.5, max: 10.5, step: 1, from: 1.5, from_min: 3 };
    assert.equal(hit(on, 'S0', 'limits'), null);

    // The same off-scale limit is no excuse for a different invariant.
    assert.equal(hit(off, 'S0', 'bounds'), null);
    assert.equal(hit(off, 'S0', 'scale'), null);
});

// The handle need not START inside the limit: S1 drives the from handle to the low end of the
// track and S2 the to handle to the high end (matrix.spec.mjs's shared fractions), and a drag
// that runs into an off-scale limit is clamped onto the wrong side of it just the same (m063).
// Bug caught: a predicate that only looks at the pair the stage started from, which leaves the
// matrix red on the very stage that drives the handle into the limit.
test('#882 matches the drag stage that drives a handle into an off-scale limit', () => {
    const cfg = { type: 'double', min: 0, max: 1, step: 0.1, from: 0.3, to: 0.7, from_min: 0.24 };
    const s1 = { prev: prevOf(0.3, 0.7), expectations: { changed: true, handle: 'from' } };
    assert.equal(hit(cfg, 'S1', 'limits', s1), 882);

    // A limit the drag stops short of is no excuse: S1 aims at 20 % of the range.
    const reachable = { ...cfg, from_min: 0.14 };
    assert.equal(hit(reachable, 'S1', 'limits', s1), null);

    // Only the stages that drive a handle themselves: a key press from a pair well above the
    // limit is left to the keys and limits rules.
    assert.equal(hit(cfg, 'S4a', 'limits', { prev: prevOf(0.3, 0.7), expectations: { key: '+', changed: true } }), null);

    // The to handle is driven the other way, to the high end of the track. A maximum limit is
    // crossed when the clamp rounds UP off it (0.76 lands on 0.8).
    const toLimit = { type: 'double', min: 0, max: 1, step: 0.1, from: 0.3, to: 0.7, to_max: 0.76 };
    const s2 = { prev: prevOf(0.3, 0.7), expectations: { changed: true, handle: 'to' } };
    assert.equal(hit(toLimit, 'S2', 'limits', s2), 882);
    assert.equal(hit({ ...toLimit, to_max: 0.86 }, 'S2', 'limits', s2), null, 'a limit above the drag target is never reached');

    // A drag the slider never feels leaves the handle where it was: the mask swallows it on a
    // blocked or disabled slider (m059, m081), and a fixed handle ignores it (m081).
    assert.equal(hit({ ...cfg, block: true }, 'S1', 'limits', s1), null);
    assert.equal(hit({ ...cfg, disable: true }, 'S1', 'limits', s1), null);
    assert.equal(hit({ ...cfg, from_fixed: true }, 'S1', 'limits', s1), null);
});

// An off-scale limit is only crossed when the clamp ROUNDS THE WRONG WAY: from_min 2.4 on the
// 0.5 / step 1 scale lands on 2, below the limit, while from_min 2.9 lands on 3, above it and
// perfectly legal (m061).
// Bug caught: a predicate that reads "off the scale" as "crossed", which annotates away a
// healthy slider whose limit happens to round in its favour.
test('#882 matches a limit the clamp rounds below it, not one it rounds above', () => {
    const roundsDown = { min: 0.5, max: 10.5, step: 1, from: 1.5, from_min: 2.4 };
    assert.equal(hit(roundsDown, 'S0', 'limits'), 882);

    const roundsUp = { min: 0.5, max: 10.5, step: 1, from: 1.5, from_min: 2.9 };
    assert.equal(hit(roundsUp, 'S0', 'limits'), null);
    assert.equal(hit(roundsUp, 'S1', 'limits', { prev: prevOf(4), expectations: { changed: true, handle: 'from' } }), null);

    // The mirror case on a maximum limit: a to_max the clamp rounds ABOVE is the crossing.
    const maxRoundsUp = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 2, to: 6, to_max: 5.6 };
    assert.equal(hit(maxRoundsUp, 'S0', 'limits'), 882);
    const maxRoundsDown = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 2, to: 6, to_max: 5.4 };
    assert.equal(hit(maxRoundsDown, 'S0', 'limits'), null);
});

// #907: on the plain step scale the plugin rounds a limit to the decimals of step, not onto min
// plus whole steps: a from_min of 2400 with min 0 and step 1000 stays 2400. The handle stops
// exactly on it, so a handle that did end up below would be a new bug, not #882. The scale
// and from_min are those of m026, m038, m051 and m080 (first row) and of m028 and m054 (second).
// Bug caught: landing the limit on the nearest whole step (2000, -40) and excusing the crossing.
test('#882 leaves a limit alone that the plugin keeps where it is (#907)', () => {
    const big = { min: 0, max: 1000000, step: 1000, from: 2400, from_min: 2400 };
    assert.equal(hit(big, 'S0', 'limits'), null);

    const negative = { min: -50, max: 50, step: 5, from: -38, from_min: -38 };
    assert.equal(hit(negative, 'S0', 'limits'), null);

    // A maximum limit is the mirror: 2600 would land above itself on a whole step (3000).
    const mirror = { min: 0, max: 1000000, step: 1000, from: 2600, from_max: 2600 };
    assert.equal(hit(mirror, 'S0', 'limits'), null);

    // A fractional step keeps its decimals: 0.26 lands on 0.3, above the limit, not on 0.
    assert.equal(hit({ min: 0, max: 1, step: 0.1, from: 0.2, from_min: 0.26 }, 'S0', 'limits'), null);

    // step_from_min does land a limit on min plus whole steps, so the same 2400 ends on 2000.
    assert.equal(hit({ ...big, step_from_min: true }, 'S0', 'limits'), 882);
});

// With a negative min the plugin measures from min before it rounds: on min -39.9 / step 1 a
// limit of 2.55 is 42.45 away from min, which rounds to 42 and lands on 2.1, below the limit.
// Bug caught: rounding the limit itself (3, above the limit), which leaves the crossing red.
test('#882 measures a limit from a negative min before it rounds (#907)', () => {
    const cfg = { min: -39.9, max: 111, step: 1, from: 2 };
    assert.equal(hit({ ...cfg, from_min: 2.55 }, 'S0', 'limits'), 882);

    // 2.65 is 42.55 away, rounds to 43 and lands on 3.1, above the limit.
    assert.equal(hit({ ...cfg, from_min: 2.65 }, 'S0', 'limits'), null);

    // 3.05 lands on 3.1 too: with a whole-number step the result keeps the decimals of min.
    assert.equal(hit({ ...cfg, from_min: 3.05 }, 'S0', 'limits'), null);

    // A fractional step rounds once more after min is taken off: with min -198.53 / step 0.5 a
    // limit of 36.18 comes back as 36.17 and is reported as 36.2, above the limit.
    const fine = { min: -198.53, max: 200, step: 0.5, from: 30, from_min: 36.18 };
    assert.equal(hit(fine, 'S0', 'limits'), null);
});

// A from_min above max is not a rounding matter: the range stops the handle, on 100 here.
// Bug caught: landing 110.6 on max and calling that a limit rounded down.
test('#882 does not claim a limit outside the range', () => {
    assert.equal(hit({ min: 0, max: 100, step: 1, from: 50, from_min: 110.6 }, 'S0', 'limits'), null);
});

// S5 drags the whole interval a tenth of the range to the right, which carries a handle back
// out of the limit it was sitting in (m063): the clamp does not run there and the rule passes.
// Bug caught: a predicate that reads only where the handle STARTED, which would keep claiming
// every stage after the one that freed the handle.
test('#882 stops claiming once the bar drag carries the handle out of the limit', () => {
    const cfg = { type: 'double', min: 0, max: 1, step: 0.1, from: 0.3, to: 0.7, from_min: 0.24, min_interval: 0.2, drag_interval: true };
    const s5 = (from, to) => ({ prev: prevOf(from, to), expectations: { bar: true, changed: true } });
    assert.equal(hit(cfg, 'S5', 'limits', s5(0.2, 0.5)), null, 'the drag adds a tenth of the range and clears the limit');
    assert.equal(hit(cfg, 'S5', 'limits', s5(0.1, 0.4)), 882, 'a pair far enough left is still inside the limit after the drag');

    // A fixed handle or an inert slider gets no bar drag at all, so the handle stays put.
    assert.equal(hit({ ...cfg, from_fixed: true }, 'S5', 'limits', s5(0.2, 0.5)), 882);
    assert.equal(hit({ ...cfg, block: true }, 'S5', 'limits', s5(0.2, 0.5)), 882);
});

// S9 builds the slider a second time on the destroyed input, and destroy() leaves no from or to
// behind (#911), so the configured from -- the JS config or a data-* attribute -- wins over the
// input's value there: the rebuild is handed the pair S0 was handed, whatever reset() left at S7.
// Only an entry that places its handles through the value attribute, or not at all, is handed
// the input's value, which is that S7 pair.
// Bug caught: judging S9 by the pair the stage started from, which claims a rebuild that reopens
// clear of the limit (and reds the cell as "no longer reproduces") and misses one that reopens
// inside it.
test('#882 judges the second build after destroy() by the pair it is handed', () => {
    const into = { min: 0.5, max: 10.5, step: 1, from: 1.5, from_min: 2.4 };
    const crossed = 'limits: from passed below from_min (expected ">= 2.4", got 2) after S9';
    assert.equal(answers(into, 'S9', 'limits', crossed, { prev: prevOf(6) }), 882, 'handed the configured 1.5, into the limit');

    const clear = { ...into, from: 6 };
    assert.equal(hit(clear, 'S9', 'limits', { prev: prevOf(2) }), null, 'handed the configured 6, though reset() left 2');

    // Through the value attribute the rebuild is handed the input's value instead.
    const viaValue = { ...clear, __value_attr: '6' };
    assert.equal(hit(viaValue, 'S9', 'limits', { prev: prevOf(2) }), 882);
    assert.equal(hit(viaValue, 'S9', 'limits', { prev: prevOf(6) }), null);
});

// ------------------------------------- a slider built hidden: #888 and #897 retired

// Since #888/#897 a slider built inside a display:none container reports at init what the same
// slider built visible reports, on every jQuery build: the value work no longer waits for a
// width, and the combination tests compare the two whole payloads and the input directly. So
// nothing in the register depends on the container any more: the entries for #888 (an empty
// input, from_value null) and #897 (no from_pretty or to_pretty in onStart and onInit) are
// retired, and so are the S0 exemptions that kept #882 and #894 off a slider built hidden on
// jQuery 3.3 and later. A hidden cell is judged exactly as its visible twin.
//
// The two environments are kept to show that the answer is the same on both sides of the
// jQuery 3.3 split (BLIND measures a hidden track as zero, SIGHTED as 100 px).
const BOTH_SIDES = [['3.3 and later', BLIND], ['before 3.3', SIGHTED]];

// Bugs caught: the #888 or the #897 entry left in the register; and any predicate keyed on
// __hidden_at_init (with or without env), which claims these failures of a hidden slider.
test('nothing claims the input, bounds or payload of a slider built hidden at S0 (#888, #897 retired)', () => {
    const values = { values: [10, 20, 30, 40, 50], from: 1, __hidden_at_init: true };
    const numeric = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, __hidden_at_init: true };
    for (const [side, env] of BOTH_SIDES) {
        for (const cfg of [values, numeric]) {
            assert.equal(hit(cfg, 'S0', 'input', { env }), null, `input, ${side}`);
            assert.equal(hit(cfg, 'S0', 'bounds', { env }), null, `bounds, ${side}`);
            assert.equal(hit(cfg, 'S0', 'callbacks', { env }), null, `callbacks, ${side}`);
        }
        const fixedHandle = { ...values, from_fixed: true };
        assert.equal(hit(fixedHandle, 'S1', 'fixed', { env }), null, `the reveal, ${side}`);
        assert.equal(hit(fixedHandle, 'S1', 'callbacks', { env }), null, `the reveal, ${side}`);
        assert.equal(hit({ ...values, block: true }, 'S1', 'inert', { env }), null, `the reveal, ${side}`);
    }
});

// m018's configuration (formatting=no-prettify, container=hidden, route=data). Its payload
// carries its formatted text now; if it ever went missing again, that is a finding, not an
// annotation. Its broken interval at S0 is still #894's, on both sides of the split: to_fixed
// holds 70 and from_max 60 keeps the from handle 10 away, past the max_interval of 4, which
// validate() cannot settle.
// Bugs caught: the #897 entry left in the register (the text failures would be annotated);
// and #894 keyed off a slider built hidden (its interval failure would stay real).
test('m018 built hidden: missing payload text stays real, its broken interval is still #894', () => {
    const m018 = {
        type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70,
        from_min: 25, from_max: 60, min_interval: 4, max_interval: 4,
        to_fixed: true, drag_interval: true, drag_over_limit: true, grid: true, grid_num: 10,
        prettify_enabled: false, decorate_both: false, values_separator: ' to ',
        hide_from_to: true, keyboard: false, skin: 'square', __hidden_at_init: true
    };
    const missingFrom = prettyFailure('onStart', 'from_pretty', '30', 'undefined');
    const interval = 'intervals: the handles opened past max_interval (expected "<= 4", got 10) after S0';
    for (const [side, env] of BOTH_SIDES) {
        const failures = [{ id: 'callbacks', message: missingFrom }, { id: 'intervals', message: interval }];
        const { real, annotations } = judgeStage(failures, ctxOf(m018, 'S0', { env }), []);
        assert.deepEqual(real.map((f) => f.id), ['callbacks'], side);
        assert.deepEqual(annotations.map((a) => a.issue), [894], side);
    }
});

// m025's configuration: a locked interval of 4 entries with the pair built on entries 1 and 3.
// from_fixed holds entry 1 and the to handle cannot reach entry 5, so validate() leaves the
// pair as it is (#894), and the slider reports that broken pair at S0 whether it was built
// visible or hidden, on either side of the jQuery 3.3 split.
// Bug caught: an S0 exemption for hidden sliders in #894 (the valuesUnreadableAtInit() guard
// it had while #888 was open), which leaves m025's S0 intervals failure red as a finding.
test('#894 matches the S0 interval of an m025-like hidden slider on both sides of the jQuery 3.3 split', () => {
    const m025 = {
        type: 'double', values: ['10', '20', '30', '40', '50'], values_raw: true, from: 1, to: 3,
        min_interval: 4, max_interval: 4, from_fixed: true, drag_interval: true, __hidden_at_init: true
    };
    const closed = 'intervals: the handles closed past min_interval (expected ">= 4", got 2) after S0';
    for (const [side, env] of BOTH_SIDES) {
        assert.equal(answers(m025, 'S0', 'intervals', closed, { env }), 894, side);
    }
});

/**
 * m024's effective configuration (configs.json), with the two fields matrix.spec.mjs adds for
 * the register: a values array of numeric-looking strings, a value attribute naming two of
 * them, a from_min of 2.4 that sits off the index scale, blocked, and built hidden.
 */
const M024 = {
    values: ['10', '20', '30', '40', '50'], type: 'double', from: 1, to: 3, from_min: 2.4,
    max_interval: 6, from_fixed: true, drag_interval: true, grid: true, grid_margin: false,
    __prettify_src: 'function (n) { return n + "x"; }', force_edges: true, block: true, skin: 'round',
    __value_attr: '20;40', __hidden_at_init: true
};

// m024's from handle is clamped onto its from_min of 2.4 at S0 and rounded onto the entry below
// it, as it is for the same slider built visible: that is #882. A slider built hidden on jQuery
// 3.3 and later did not settle its pair until it was shown (#888), so #882 kept away from its
// S0 then (through the valuesUnreadableAtInit() guard); the pair is settled at build now, and
// the same numeric shape (a from_min of 12.4 on a step of 1) is #882 at S0 the same way.
// Bug caught: an S0 exemption for sliders built hidden on jQuery 3.3 and later put back in
// #882, which leaves these S0 limits failures red as findings there.
test('#882 matches the S0 limits of a slider built hidden on both sides of the jQuery 3.3 split', () => {
    const numeric = { type: 'double', min: 0, max: 100, step: 1, from: 10, to: 70, from_min: 12.4, __hidden_at_init: true };
    for (const [side, env] of BOTH_SIDES) {
        assert.equal(hit(M024, 'S0', 'limits', { env }), 882, `m024, ${side}`);
        assert.equal(hit(numeric, 'S0', 'limits', { env }), 882, `numeric, ${side}`);
    }
});

// The limits rule is #882's on m024; its input and bounds rules are nobody's. m024's input now
// holds the entries the handles stand on, "30;40", as a visible build's does.
// Bug caught: #882's predicate widened from `id !== 'limits'` to also claim 'input' (or
// 'bounds'), which would annotate a wrong input on a slider with an off-scale limit away.
test('nothing claims the S0 input or bounds of m024 built hidden', () => {
    for (const [side, env] of BOTH_SIDES) {
        assert.equal(hit(M024, 'S0', 'input', { env }), null, side);
        assert.equal(hit(M024, 'S0', 'bounds', { env }), null, side);
    }
});

// No entry reads env any more, so a context without one judges a slider built hidden like any
// other. The configurations are the ones every entry's predicate gets furthest into (m024's
// off-scale limit, interval, fixed handle and value attribute; m025's locked interval; a
// numeric off-scale limit), at every stage, with no failure handed in, so the retirement
// check asks every entry about every rule and each predicate runs to its end.
// Bug caught: an entry that reads ctx.env again (for instance an S0 exemption for sliders
// built hidden, `ctx.env.hiddenTrackMeasuresZero`), which throws a TypeError here.
test('a hidden configuration judged without env is judged like any other', () => {
    const hidden = { values: [10, 20, 30, 40, 50], from: 1, __hidden_at_init: true };
    assert.deepEqual(judgeStage([], ctxOf(hidden, 'S0', { env: undefined }), []), { real: [], annotations: [] });

    const m025 = {
        type: 'double', values: ['10', '20', '30', '40', '50'], values_raw: true, from: 1, to: 3,
        min_interval: 4, max_interval: 4, from_fixed: true, drag_interval: true, __hidden_at_init: true
    };
    const numeric = { type: 'double', min: 0, max: 100, step: 1, from: 10, to: 70, from_min: 12.4, __hidden_at_init: true };
    const stages = ['S0', 'S1', 'S2', 'S3', 'S4a', 'S4b', 'S4c', 'S4d', 'S5', 'S6', 'S7', 'S8', 'S9'];
    for (const cfg of [M024, m025, numeric]) {
        for (const stage of stages) {
            const over = { env: undefined, prev: prevOf(1, 3), expectations: { changed: true, handle: 'from' } };
            assert.doesNotThrow(() => judgeStage([], ctxOf(cfg, stage, over), []), `${stage}`);
        }
    }
});

// ------------------------------------- #879 a whole-interval move against a handle limit

// The interval-drag path clamps each handle on its own, so a bar drag that runs the
// trailing handle into from_max lets the leading one keep going and stretches the pair.
test('#879 matches a bar drag that reaches from_max, not one that stops short', () => {
    const cfg = { type: 'double', min: 0, max: 1000, step: 5, from: 300, to: 800, drag_interval: true, from_max: 400 };
    assert.equal(hit(cfg, 'S5', 'intervals', { prev: prevOf(310, 710) }), 879, 'the 10 % drag adds 100 and passes from_max');
    assert.equal(hit(cfg, 'S5', 'intervals', { prev: prevOf(200, 600) }), null, 'the same drag stops short of from_max');

    const noLimit = { type: 'double', min: 0, max: 1000, step: 5, from: 300, to: 800, drag_interval: true };
    assert.equal(hit(noLimit, 'S5', 'intervals', { prev: prevOf(310, 710) }), null);

    assert.equal(hit(cfg, 'S2', 'intervals', { prev: prevOf(310, 710) }), null, 'a handle drag moves one handle and owes no width');
});

// The track click moves the interval too, and until #963 was fixed a limit stretched it the
// same way, so the entry answered both stages. A click that changes the width is a new bug now.
// Bugs caught: an entry that still claims S3, which would annotate that bug away; and one tied
// to more than the width message, which would excuse the interval-limit failures of the same rule.
test('#879 answers the bar drag that stretches the pair, and no longer the track click', () => {
    // n042's option set, with a pair that a click at 55 % of the range takes past from_max.
    const n042 = { type: 'double', min: 0, max: 1000, step: 5, from: 300, to: 800, drag_interval: true, from_max: 400 };
    const stretch = 'intervals: a track click with drag_interval moves the whole interval, so its width is unchanged (expected 200, got 250) after S3';
    const narrowPair = { prev: prevOf(500, 700), expectations: { click: true, changed: true } };
    assert.equal(answers(n042, 'S3', 'intervals', stretch, narrowPair), null, 'the click stops the whole interval at from_max (#963)');

    const barDrag = 'intervals: a bar drag moves the whole interval, so its width is unchanged (expected 500, got 600) after S5';
    assert.equal(answers(n042, 'S5', 'intervals', barDrag, { prev: prevOf(310, 710) }), 879);
    assert.equal(answers({ ...n042, min_interval: 100 }, 'S5', 'intervals', 'intervals: the handles closed past min_interval (expected ">= 100", got 40) after S5', { prev: prevOf(310, 710) }), null);
});

// ------------------------- #894 a handle limit and an interval that cannot both hold

// readme settings table: from_max "Maximum limit for the from handle", max_interval
// "Largest interval between the handles", to_fixed "Fix the position of the to handle".
// With the to handle pinned there is exactly one place the interval leaves for the from
// handle, and the from limit forbids it. The plugin honours the interval and carries the
// handle past its own limit, where it stays for the rest of the run.
test('#894 matches the handle limit a conflicting interval pushes the handle past', () => {
    // The first configuration of the repro: to is pinned at 70, so from has to be at
    // least 66, while from_max says at most 60.
    const pushedUp = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, to_fixed: true, from_max: 60, max_interval: 4 };
    assert.equal(hit(pushedUp, 'S1', 'limits', { prev: prevOf(30, 70), expectations: { changed: true, handle: 'from' } }), 894);
    // Once out, the handle stays out: a later stage that moves nothing still reports it.
    assert.equal(hit(pushedUp, 'S3', 'limits', { prev: prevOf(66, 70), expectations: { click: true, changed: false } }), 894);
    assert.equal(hit(pushedUp, 'S5', 'limits', { prev: prevOf(66, 70), expectations: { bar: true, changed: false } }), 894);
    // Before the first stage that drives the handle there is nothing to excuse, and on a
    // blocked slider no stage does: the mask swallows the mouse and block drops every key
    // press (#890), so the handle keeps its starting value inside its own limit (m019, m083).
    // Bug caught at the key stage: a predicate that still takes a key press to drive a
    // blocked handle (`|| isKeyStage(ctx)` beside the stage's own promise), which claims
    // the four key stages of m019 and m083 and reds them as "no longer reproduces".
    const blocked = { ...pushedUp, block: true };
    assert.equal(hit(blocked, 'S1', 'limits', { prev: prevOf(30, 70), expectations: { changed: false, handle: 'from' } }), null);
    assert.equal(hit(blocked, 'S4a', 'limits', { prev: prevOf(30, 70), expectations: { key: '+', changed: false } }), null, 'block drops the key press, so the handle is never pushed out');

    // The interval itself holds once the handle has been pushed, so that rule passes and
    // must not be excused here.
    assert.equal(hit(pushedUp, 'S1', 'intervals', { prev: prevOf(30, 70), expectations: { changed: true, handle: 'from' } }), null);
    assert.equal(hit(pushedUp, 'S0', 'limits', { prev: null, expectations: { changed: false } }), null, 'validate() keeps the starting value inside the limit');
    assert.equal(hit(pushedUp, 'S6', 'limits', { prev: prevOf(66, 70), expectations: { update: true } }), null, 'update() re-validates and puts the handle back');

    // Neighbours, each differing in exactly the option the conflict needs.
    const roomEnough = { ...pushedUp, from_max: 70 };
    assert.equal(hit(roomEnough, 'S1', 'limits', { prev: prevOf(30, 70), expectations: { changed: true, handle: 'from' } }), null, 'a limit the interval can live with');
    const noInterval = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, to_fixed: true, from_max: 60 };
    assert.equal(hit(noInterval, 'S1', 'limits', { prev: prevOf(30, 70), expectations: { changed: true, handle: 'from' } }), null, 'no interval limit, no conflict');
    const nothingPinned = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, from_max: 60, max_interval: 4 };
    assert.equal(hit(nothingPinned, 'S1', 'limits', { prev: prevOf(30, 70), expectations: { changed: true, handle: 'from' } }), null, 'a free to handle comes to meet the from handle');
});

// The mirror image, from the repro's second configuration: to is pinned at index 3, so
// from has to be at index -1, which is off the bottom of the range. The handle stops at
// min, outside its own from_min, and the interval stays broken as well -- so the interval
// rule reports it at every interaction stage, and a key press that moved the handle is
// measured against a clamp window that has closed to nothing.
test('#894 matches the interval and the key press when the conflict runs out of range', () => {
    const pushedDown = { type: 'double', values: [10, 20, 30, 40, 50], from: 1, to: 3, to_fixed: true, from_min: 1, min_interval: 4 };
    const firstPress = { prev: prevOf(1, 3), expectations: { key: '+', changed: true } };
    assert.equal(hit(pushedDown, 'S4a', 'limits', firstPress), 894);
    assert.equal(hit(pushedDown, 'S4a', 'intervals', firstPress), 894);
    assert.equal(hit(pushedDown, 'S4a', 'keys', firstPress), 894);

    // A press that moved nothing leaves the keys rule silent (it judges the handle a
    // press actually moved), so there is nothing to excuse.
    assert.equal(hit(pushedDown, 'S4b', 'keys', { prev: prevOf(0, 3), expectations: { key: '+', changed: false } }), null);
    assert.equal(hit(pushedDown, 'S1', 'keys', { prev: prevOf(1, 3), expectations: { changed: true, handle: 'from' } }), null, 'a drag is not a key press');

    // Without a limit of its own the handle stops at min and only the interval is broken:
    // the limits rule has nothing to report there and must not be annotated away.
    const noLimit = { type: 'double', values: [10, 20, 30, 40, 50], from: 1, to: 3, to_fixed: true, min_interval: 4 };
    assert.equal(hit(noLimit, 'S4a', 'intervals', firstPress), 894);
    assert.equal(hit(noLimit, 'S4a', 'limits', firstPress), null);

    // An interval the remaining room can satisfy: from_min 1 and min_interval 2 leave the
    // handle index 1, which is exactly where it starts.
    const satisfiable = { ...pushedDown, min_interval: 2 };
    assert.equal(hit(satisfiable, 'S4a', 'intervals', firstPress), null);
    assert.equal(hit(satisfiable, 'S4a', 'keys', firstPress), null);

    // The same conflict with the from handle pinned instead: the to handle is the one
    // asked for a value the range does not hold.
    const fromPinned = { type: 'double', values: [10, 20, 30, 40, 50], from: 1, to: 3, from_fixed: true, min_interval: 4 };
    assert.equal(hit(fromPinned, 'S2', 'intervals', { prev: prevOf(1, 3), expectations: { changed: true, handle: 'to' } }), 894);

    // A pinned handle is what makes the conflict readable off the configuration; with
    // both handles free the pair can open up and honour the interval.
    const bothFree = { type: 'double', values: [10, 20, 30, 40, 50], from: 1, to: 3, from_min: 1, min_interval: 4 };
    assert.equal(hit(bothFree, 'S4a', 'intervals', firstPress), null);
});

// Since #885, validate() applies the interval limits at a build, on update() and on reset(). The
// handle it moves stays inside its own per-handle limits, and when they stop it short the other
// handle moves the rest of the way inside its own; only where no pair inside the per-handle
// limits (a fixed handle's value included) holds the interval does the limit win and the
// interval stay broken. Those stages are judged by the pair validate() settles on.
// Bug caught: judging them by the configured pair, which breaks the interval on every entry
// the #885 fix repaired (m028, m049, ...) and claims cells that are healthy now; dropping the
// last clamp from the model, which settles m018 on 66 and 70 and misses the cell; or a model
// that stops the moved handle on its own limit without moving the other one, or moves it
// without reading its limits at all, either of which leaves m009 on 30 and 40 and claims a
// cell the plugin settles on 34 and 40.
test('#894 matches the interval validate() leaves broken at a build, not one it can settle', () => {
    // m018: to_fixed holds 70, max_interval 4 wants the from handle at 66, from_max stops it at 60.
    const pinned = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, from_max: 60, max_interval: 4, to_fixed: true };
    const opened = 'intervals: the handles opened past max_interval (expected "<= 4", got 10) after S0';
    assert.equal(answers(pinned, 'S0', 'intervals', opened), 894);
    // Without from_max the from handle settles on 66, and without to_fixed the to handle
    // comes in to 34: nothing to excuse either way.
    const { from_max: _limit, ...noLimit } = pinned;
    assert.equal(hit(noLimit, 'S0', 'intervals'), null);
    assert.equal(hit({ ...pinned, to_fixed: false }, 'S0', 'intervals'), null);

    // m009: to_min stops the to handle, which validate() moves at build time, on 40, 10 from a
    // from of 30 against a max_interval of 6; the from handle then comes up to 34.
    const toMin = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, to_min: 40, max_interval: 6, block: true };
    assert.equal(hit(toMin, 'S0', 'intervals'), null, 'the from handle comes up to 34 and the pair settles');
    // A from_max of 30 as well holds the from handle where it is: no pair inside the two
    // limits is closer than 10, so the interval stays broken.
    const penned = { ...toMin, from_max: 30 };
    assert.equal(hit(penned, 'S0', 'intervals'), 894);

    // m001: a track exactly min_interval wide leaves the from handle one place, min, and an
    // off-scale from_min of 2.4 holds it above that.
    const narrow = { type: 'double', values: ['10', '20', '30', '40', '50'], from: 1, to: 3, from_min: 2.4, min_interval: 4, max_interval: 4, disable: true };
    assert.equal(hit(narrow, 'S0', 'intervals'), 894);
    assert.equal(hit({ ...narrow, from_min: undefined }, 'S0', 'intervals'), null, 'without from_min the pair opens on the first and last entries');

    // The pair is carried on by a stage that moves nothing, and only then.
    assert.equal(hit(penned, 'S1', 'intervals', { prev: prevOf(30, 40), expectations: { changed: false, handle: 'from' } }), 894);
    assert.equal(hit(penned, 'S1', 'intervals', { prev: prevOf(30, 40), expectations: { changed: true, handle: 'from' } }), null);
    // A build that settled carries nothing on.
    assert.equal(hit(toMin, 'S1', 'intervals', { prev: prevOf(34, 40), expectations: { changed: false, handle: 'from' } }), null);
    // A pair an interaction broke is not validate()'s: a healthy build carries nothing.
    const healthy = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, max_interval: 6 };
    assert.equal(hit(healthy, 'S3', 'intervals', { prev: prevOf(30, 50), expectations: { click: true, changed: false } }), null);
});

// #907: a from_min of 2400 with step 1000 keeps the handle on 2400, which is 3600 below the
// pinned to handle, so max_interval holds. Landed on 2000 the pair would be 4000 apart.
// Bug caught: settling the pair on whole steps, which excuses an interval the plugin keeps.
test('#894 leaves an interval alone that holds on a limit the plugin does not move (#907)', () => {
    const cfg = { type: 'double', min: 0, max: 1000000, step: 1000, from: 0, to: 6000, from_min: 2400, to_fixed: true };
    assert.equal(hit({ ...cfg, max_interval: 3600 }, 'S0', 'intervals'), null);

    // With step_from_min the limit does land on 2000, and the interval is broken: 2000;6000.
    assert.equal(hit({ ...cfg, max_interval: 3600, step_from_min: true }, 'S0', 'intervals'), 894);
});

// update({from: mid}) at S6 moves the from handle, which the call set, first; reset() at S7
// re-runs validate() on the pair update() left, moving the to handle first; S9 builds again on
// the pair rebuiltPair() says. Which handle moves first changes where the pair settles, never
// whether it can: the other handle takes up the rest inside its own limits either way.
// Bug caught: an S6 model that stops the from handle on its from_min without moving the to
// handle, which claims the from_min pair below although the plugin settles it on 45 and 65;
// or an S9 branch that judges the pair the stage started from instead of the one the build
// is handed, or the configured pair even when the value attribute placed the handles.
test('#894 judges update(), reset() and the second build by the pair each leaves', () => {
    const pinned = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, from_max: 60, max_interval: 4, to_fixed: true };
    // mid 50 is 20 below the fixed 70; from_max holds the from handle at 60, 10 away.
    assert.equal(hit(pinned, 'S6', 'intervals', { prev: prevOf(60, 70), expectations: { update: true } }), 894);
    assert.equal(hit(pinned, 'S7', 'intervals', { prev: prevOf(60, 70), expectations: { update: true } }), 894);

    // m009 at S6: mid 50 crosses the to handle at 40 and is pulled back onto it; the from
    // handle the call set then stands 0 away, inside max_interval, and reset() keeps that.
    const toMin = { type: 'double', min: 0, max: 100, step: 1, from: 30, to: 70, to_min: 40, max_interval: 6, block: true };
    assert.equal(hit(toMin, 'S6', 'intervals', { prev: prevOf(34, 40), expectations: { update: true } }), null);
    assert.equal(hit(toMin, 'S7', 'intervals', { prev: prevOf(40, 40), expectations: { update: true } }), null);

    // mid 50 is 10 below a to of 60 with min_interval 20: the from handle, which the call set,
    // would have to go back to 40, and from_min 45 stops it there; the to handle then goes out
    // to 65. A to_max of 60 as well stops that too: no pair inside the two limits is 20 wide.
    const fromMin = { type: 'double', min: 0, max: 100, step: 1, from: 45, to: 60, from_min: 45, min_interval: 20 };
    assert.equal(hit(fromMin, 'S6', 'intervals', { prev: prevOf(45, 60), expectations: { update: true } }), null, 'the to handle goes out to 65');
    assert.equal(hit({ ...fromMin, to_max: 60 }, 'S6', 'intervals', { prev: prevOf(45, 60), expectations: { update: true } }), 894);
    const toMax = { type: 'double', min: 0, max: 100, step: 1, from: 20, to: 60, to_max: 60, min_interval: 20 };
    assert.equal(hit(toMax, 'S6', 'intervals', { prev: prevOf(20, 60), expectations: { update: true } }), null);

    // The second build is handed the configured pair again, whatever reset() left: 30 and a
    // fixed 70, which from_max cannot bring within 4.
    assert.equal(hit(pinned, 'S9', 'intervals', { prev: prevOf(60, 62) }), 894);
    // Through the value attribute it is handed the input's value: the to handle is fixed on 62,
    // and the from handle can stand on 60, inside from_max and 2 away.
    assert.equal(hit({ ...pinned, __value_attr: '60;62' }, 'S9', 'intervals', { prev: prevOf(60, 62) }), null);
});

// #881: readme note "step": "min: 0.5, step: 1 gives 0.5, 2, 3, 4", and min_interval: "Smallest
// interval between the handles". On n043's scale (0.5, 2, 3 ... 10, 10.5) a from handle 1 below a
// to handle on max lands between 9 and 10; validate() now puts it on 9, the nearest value that
// keeps the interval, so reset() on 10;10.5 leaves 9;10.5 and a closed interval there is a
// regression, not #894. The mirror at min (0.4, 1, 2 ... 10, 10.4): update({from: mid}) on 0.4;1
// and reset() on 0.4;1 both leave 0.4;2. Bug caught: settledPair() rounding the moved handle onto
// the nearest scale point only (10 and 1), which predicts a broken interval and lets #894 excuse
// a build-path regression of #881.
test('#894 does not excuse a closed interval that validate() settles against a handle on min or max', () => {
    const n043 = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 8, to: 10.5, min_interval: 1, drag_over_limit: true };
    const top = 'intervals: the handles closed past min_interval (expected ">= 1", got 0.5) after S7';
    assert.equal(answers(n043, 'S7', 'intervals', top, { prev: prevOf(10, 10.5), expectations: { update: true } }), null);

    const mirror = { type: 'double', min: 0.4, max: 10.4, step: 1, from: 0.4, to: 5, min_interval: 1 };
    const bottom = (stage) => `intervals: the handles closed past min_interval (expected ">= 1", got 0.6) after ${stage}`;
    assert.equal(answers(mirror, 'S6', 'intervals', bottom('S6'), { prev: prevOf(0.4, 1), expectations: { update: true } }), null);
    assert.equal(answers(mirror, 'S7', 'intervals', bottom('S7'), { prev: prevOf(0.4, 1), expectations: { update: true } }), null);

    // update({from: 5.5}) changes from alone, so validate() moves the from handle first:
    // min_interval 6 pushes it to 4.5, which rounds onto 5, 0.5 short of the interval from
    // the to handle on max; the final clamp then moves it to 4. The pair holds the interval,
    // so a closed one is not a #894 case.
    // Bug caught: settledPair() recording the to handle as the one min_interval moved on the
    // preferred-from branch, which skips the move to 4 and excuses 5;10.5.
    const wide = { type: 'double', min: 0.5, max: 10.5, step: 1, from: 0.5, to: 10.5, min_interval: 6 };
    const wideTop = 'intervals: the handles closed past min_interval (expected ">= 6", got 5.5) after S6';
    assert.equal(answers(wide, 'S6', 'intervals', wideTop, { prev: prevOf(0.5, 10.5), expectations: { update: true } }), null);
});

// A pair that closes under a whole-interval move was filed as #895 and is no bug: on the
// entry it was found on (m080, 6000 of a million) the interval's bar is under four pixels
// wide and lies beneath two sixteen-pixel handles, so the press aimed at it grabs a handle,
// and a handle dragged onto the other one closes the gap with no min_interval to stop it.
// The suite now recognises a bar narrower than a handle and does not judge that stage on its
// width (test/browser/matrix/matrix.spec.mjs), so there is no failure left for a register
// entry to answer for -- which is what the register-size assertion at the top of this file
// and the width tests in browser-invariants.test.mjs pin between them.

// ------------------------------------------------------------------------ judgeStage

// judgeStage is what matrix.spec.mjs calls per stage: it turns a stage's failures into the
// ones that are still real and the annotations for the ones a filed bug covers, and it fails
// when a registered entry stops reproducing.

// The worked example is #882 on the shape of its own rounding row above: from_min 2.4 on the
// 0.5 / step 1 scale, which the clamp at S0 rounds down to 2, below the limit. (Until #897 was
// fixed the example was #897's missing from_pretty on a slider built hidden; that entry is
// retired.) The entry claims the limits rule's "passed below/above" messages at S0, so at S0 it
// is the only entry this configuration carries.
const CROSSED = { min: 0.5, max: 10.5, step: 1, from: 1.5, from_min: 2.4 };
const CROSSING = {
    id: 'limits',
    message: 'limits: from passed below from_min (expected ">= 2.4", got 2) after S0'
};

// Bug caught: judgeStage reporting a failure a filed bug already covers, which would leave the
// matrix red on every known bug and make the suite unrunnable.
test('judgeStage annotates a failure its register entry was filed for', () => {
    const { real, annotations } = judgeStage([CROSSING], ctxOf(CROSSED, 'S0'), []);
    assert.deepEqual(real, []);
    assert.equal(annotations.length, 1);
    assert.equal(annotations[0].issue, 882);
    assert.equal(annotations[0].id, 'limits');
    assert.equal(annotations[0].stage, 'S0');
    assert.equal(annotations[0].message, CROSSING.message);
});

// Bug caught: judgeStage staying silent when a bug is fixed, so the register would keep
// excusing a cell that is healthy again and nobody would retire the entry.
test('judgeStage reports a register entry that no longer reproduces', () => {
    const { real, annotations } = judgeStage([], ctxOf(CROSSED, 'S0'), []);
    assert.deepEqual(annotations, []);
    assert.equal(real.length, 1);
    assert.equal(real[0].id, 'limits');
    assert.match(real[0].message, /#882 no longer reproduces/);

    // A rule the stage did not check at all (no oracle for it) cannot be retired on.
    assert.deepEqual(judgeStage([], ctxOf(CROSSED, 'S0'), ['limits']), { real: [], annotations: [] });
});

// Bug caught: judgeStage matching on the invariant id alone -- a second, unrelated failure of
// the same rule on a configuration that carries a filed bug would be annotated away with it.
test('judgeStage keeps a failure whose message the entry was not filed for', () => {
    const other = {
        id: 'limits',
        // A synthetic message: no invariant reports this wording; it stands for any limits
        // failure #882's `what` does not cover.
        message: 'limits: from_min must hold the from handle (expected ">= 2.4", got 0.5) after S0'
    };
    const { real, annotations } = judgeStage([CROSSING, other], ctxOf(CROSSED, 'S0'), []);
    assert.equal(annotations.length, 1);
    assert.deepEqual(real, [other]);

    // On a configuration no entry covers, every failure stays real.
    const plain = { min: 0, max: 100, from: 30, step: 1 };
    const bounds = { id: 'bounds', message: 'bounds: from rose above max (expected "<= 100", got 101) after S1' };
    const judged = judgeStage([bounds], ctxOf(plain, 'S1'), []);
    assert.deepEqual(judged.real, [bounds]);
    assert.deepEqual(judged.annotations, []);
});
