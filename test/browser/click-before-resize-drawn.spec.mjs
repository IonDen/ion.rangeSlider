import { test, expect } from '@playwright/test';
import { open, input, LABEL } from './helpers.mjs';
import { readEnv } from './lib/env.mjs';

// #982: the slider notices a new container width on its next redraw (the idle timer, up to 300 ms
// later). A click on the track in that gap was calculated with the old width: {min: 0, max: 100,
// from: 30}, clicked at 80 % of the track, went to 53 after 600 to 400 px and to 100 after 400 to
// 600 px, with no onChange. On jQuery 3.3 and later a slider built in a hidden container and clicked
// right after it is shown ignored the click.
//
// The timer's phase is not under the test's control, so the rows hold the idle redraw back (as
// press-before-resize-drawn.spec.mjs does), change the page, and prove on the page right before the
// click that the change is not drawn yet; the test fails if it is, it never skips. Each row compares
// the early click with the same click on a fresh load where the redraw came first, and states the
// value, the callbacks and that the handle ends under the pointer.

const SINGLE = { min: 0, max: 100, from: 30 };
const DOUBLE = { type: 'double', min: 0, max: 100, from: 20, to: 50 };
const INTERVAL = { ...DOUBLE, drag_interval: true };

/** Parks the idle redraw: the pending timer is cleared and the 300 ms re-arm is held back. */
async function holdRedraw(page) {
  await page.evaluate(() => {
    window.__real_setTimeout = window.setTimeout;
    window.setTimeout = function (fn, ms) {
      if (ms === 300) return 0;
      return window.__real_setTimeout.apply(window, arguments);
    };
    window.__irs.slider.updateScene();
  });
}

/** The redraw the idle timer would make, sent by hand. */
const redrawNow = (page) => page.evaluate(() => { window.__irs.slider.updateScene(); });

/** The container is `width` px wide and visible from now on; nothing is drawn. */
const show = (page, width) => page.evaluate((w) => {
  const style = document.getElementById('wrap').style;
  style.width = `${w}px`;
  style.display = 'block';
}, width);

const hide = (page) => page.evaluate(() => { document.getElementById('wrap').style.display = 'none'; });

// How the page gets into the gap: `query` for the fixture, then `change` with the redraw held back.
// `gap` is what the slider knows at that moment: the width it last measured, the width it last drew,
// and the target that waits. Where a slider was hidden it depends on the jQuery build: 3.3 and later
// measure a hidden track as 0 and draw nothing (`gap`); older builds measure 100 px and draw on that
// (`gapDrawnHidden`), so that showing the slider is a resize from 100 px there.
const DRAWN_HIDDEN = { measured: 100, drawn: 100, target: null };
const NARROWER = {
  name: 'after the container went from 600 to 400 px',
  query: { width: '600' }, change: (page) => show(page, 400), real: 400,
  gap: { measured: 600, drawn: 600, target: null }
};
const WIDER = {
  name: 'after the container went from 400 to 600 px',
  query: { width: '400' }, change: (page) => show(page, 600), real: 600,
  gap: { measured: 400, drawn: 400, target: null }
};
const HIDDEN = {
  name: 'on a slider built hidden and just shown',
  query: { hidden: '1' }, change: (page) => show(page, 600), real: 600,
  gap: { measured: 0, drawn: 0, target: 'base_geometry' }, gapDrawnHidden: DRAWN_HIDDEN
};
const SHOWN_AGAIN = {
  name: 'on a slider hidden for a redraw and shown at its old width',
  query: { width: '600' }, real: 600,
  change: async (page) => {
    await hide(page);
    await redrawNow(page);
    await show(page, 600);
  },
  gap: { measured: 0, drawn: 600, target: null }, gapDrawnHidden: DRAWN_HIDDEN
};
/** The new value is drawn, with its DOM events, by the first redraw that has a width. */
const UPDATED = {
  name: 'on a slider hidden, updated and shown at its old width',
  query: { width: '600' }, real: 600,
  change: async (page) => {
    await hide(page);
    await page.evaluate(() => { window.__irs.slider.update({ from: 40, to: 70 }); });
    await show(page, 600);
  },
  gap: { measured: 0, drawn: 600, target: 'base_geometry' }, gapDrawnHidden: DRAWN_HIDDEN,
  settles: true
};

/** The width of the track on the page, and what the slider knows of it. */
const widths = (page) => page.evaluate(() => {
  const { coords, target } = window.__irs.slider;
  return {
    real: document.querySelector('.irs').getBoundingClientRect().width,
    measured: coords.w_rs, drawn: coords.w_rs_old, target
  };
});

/** Adds the input's DOM change and input events to the fixture's log of callbacks, in their order. */
const recordDomEvents = (page) => page.evaluate(() => {
  window.jQuery('#slider').on('change input', (e) => { window.__irs.events.push({ type: `dom ${e.type}` }); });
});

/** The callbacks and DOM events from entry `start` on, as "onChange 81;100" and "dom change". */
const heardSince = (page, start) => page.evaluate((n) => window.__irs.events.slice(n)
  .map((e) => (e.type.startsWith('dom ') ? e.type : `${e.type} ${e.from};${e.to}`)), start);

/** A press and release in place at (x, y), with the mouse or with one finger. */
async function pointer(page, touch) {
  if (!touch) {
    return {
      aim: (x, y) => page.mouse.move(x, y),
      down: () => page.mouse.down(),
      up: () => page.mouse.up()
    };
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    aim: async () => {},
    down: (x, y) => send('touchStart', [{ x, y, id: 1 }]),
    up: () => send('touchEnd', [])
  };
}

/**
 * One click on a fresh load at the fraction `at` of the track, where `selector` lies, in the scene's
 * gap, or after the redraw with `late`. Returns the input, what was heard from the click on, the middle
 * of every handle, and how far the point that a click moves is from the pointer, in steps: the middle
 * between the handles of a drag_interval slider, else the nearest handle.
 */
async function click(page, config, scene, at, selector, { late = false, touch = false } = {}) {
  await open(page, config, scene.query);
  const { hiddenTrackMeasuresZero } = await readEnv(page);
  await recordDomEvents(page);
  await holdRedraw(page);
  await scene.change(page);
  if (late) await redrawNow(page);
  const gap = hiddenTrackMeasuresZero || !scene.gapDrawnHidden ? scene.gap : scene.gapDrawnHidden;

  const line = await page.locator('.irs-line').boundingBox();
  const x = Math.round(line.x + line.width * at), y = Math.round(line.y + line.height / 2);
  // The bar of a slider that was never drawn has no width, so the track is under the pointer there.
  const part = !late && gap.drawn === 0 ? '.irs-line' : selector;
  const hit = await page.evaluate(([px, py, sel]) => {
    const el = document.elementFromPoint(px, py);
    return !!el && !!el.closest(sel);
  }, [x, y, part]);
  expect(hit, `the point (${x}, ${y}) is on ${part}`).toBe(true);

  const p = await pointer(page, touch);
  await p.aim(x, y);
  const start = await page.evaluate(() => window.__irs.events.length);
  // The last thing before the click: the slider is in the gap, or, for the late click, out of it.
  expect(await widths(page), late ? 'setup: the redraw came first' : 'setup: the change is not drawn yet').toEqual(late
    ? { real: scene.real, measured: scene.real, drawn: scene.real, target: null }
    : { real: scene.real, ...gap });
  await p.down(x, y);
  await p.up();
  await redrawNow(page);

  const handles = await page.locator('.irs-handle').evaluateAll((els) => els.map((el) => {
    const box = el.getBoundingClientRect();
    return { middle: box.left + box.width / 2, width: box.width };
  }));
  const middles = handles.map((h) => h.middle);
  const moved = config.drag_interval ? [(middles[0] + middles[1]) / 2] : middles;
  return {
    value: await input(page).inputValue(),
    heard: await heardSince(page, start),
    middles,
    offSteps: Math.min(...moved.map((m) => Math.abs(m - x))) / ((scene.real - handles[0].width) / 100),
    drawnWhileHidden: !hiddenTrackMeasuresZero
  };
}

/** The early click against the late one, and against the literal value and callbacks. */
async function expectAsAfterRedraw(page, config, scene, at, selector, value, touch = false) {
  const late = await click(page, config, scene, at, selector, { late: true, touch });
  expect(late.value, 'setup: the click after the redraw').toBe(value);
  const early = await click(page, config, scene, at, selector, { touch });
  expect(early.value).toBe(value);
  const end = value.includes(';') ? value : `${value};100`;
  // The whole list, so one onChange and one onFinish.
  const clicked = ['dom change', 'dom input', `onChange ${end}`, `onFinish ${end}`];
  expect(late.heard).toEqual(clicked);
  expect(early.heard).toEqual(scene.settles && !early.drawnWhileHidden ? ['dom change', 'dom input', ...clicked] : clicked);
  expect(early.offSteps, 'the handle is under the pointer, within one step').toBeLessThanOrEqual(1);
  expect(early.middles.length).toBe(late.middles.length);
  early.middles.forEach((m, i) => { expect(m, `handle ${i} stands where the late click leaves it`).toBeCloseTo(late.middles[i], 1); });
}

const LINE = '.irs-line', BAR = '.irs-bar';

test.describe(`a click on the track right after a resize (#982, ${LABEL})`, () => {
  // Each row loads the page twice; the first page a WebKit worker opens can take most of the
  // default 20 s on a loaded machine.
  test.describe.configure({ timeout: 60_000 });

  // Bugs caught: the draw at the top of pointerClick() removed, by every row but SHOWN_AGAIN on jQuery
  // 3.3 and later. UPDATED there also catches the comparison with coords.w_rs removed (no onChange, and
  // the from handle stands at 20). SHOWN_AGAIN there was right before the fix and catches a click that
  // ends after its draw.
  // The bar of a single slider starts at the left end of the track, so 20 % is on it.
  for (const [scene, config, name, at, selector, value] of [
    [NARROWER, SINGLE, 'single', 0.8, LINE, '81'],
    [NARROWER, SINGLE, 'single', 0.2, BAR, '19'],
    [NARROWER, DOUBLE, 'double', 0.8, LINE, '20;81'],
    [NARROWER, INTERVAL, 'drag_interval', 0.8, LINE, '66;96'],
    [WIDER, SINGLE, 'single', 0.8, LINE, '81'],
    [WIDER, SINGLE, 'single', 0.2, BAR, '19'],
    [WIDER, DOUBLE, 'double, on the bar', 0.4, BAR, '20;40'],
    [WIDER, INTERVAL, 'drag_interval', 0.8, LINE, '66;96'],
    [HIDDEN, SINGLE, 'single', 0.8, LINE, '81'],
    [HIDDEN, SINGLE, 'single', 0.2, BAR, '19'],
    [HIDDEN, DOUBLE, 'double', 0.8, LINE, '20;81'],
    [SHOWN_AGAIN, SINGLE, 'single', 0.8, LINE, '81'],
    [UPDATED, DOUBLE, 'double', 0.8, LINE, '40;81']
  ]) {
    test(`${scene.name}, a click at ${at * 100} % (${name}) does what it does after the redraw`, async ({ page }) => {
      await expectAsAfterRedraw(page, config, scene, at, selector, value);
    });
  }

  test.describe('touch', () => {
    test.use({ hasTouch: true });

    // Bug caught: the draw made for a mouse press only.
    for (const scene of [NARROWER, HIDDEN]) {
      test(`${scene.name}, a touch at 80 % (single) does what it does after the redraw`, async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
        await expectAsAfterRedraw(page, SINGLE, scene, 0.8, LINE, '81', true);
      });
    }
  });
});
