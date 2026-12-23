import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';
import { readEnv } from './lib/env.mjs';

// #973: the slider notices a new container width on its next redraw (the idle timer, up to 300 ms
// later). A press in that gap could not drag: {min: 0, max: 100, from: 30} on a track that had just
// gone from 600 to 400 px stayed 30 for the whole drag. The same for a slider built in a hidden
// container and pressed right after it is shown, and, on jQuery 3.3 and later, for a slider that was
// drawn, hidden, given an update() and shown again at its old width: there a press in place changed
// the value too (60 became 31). Hidden for one redraw and shown again with no update(), the same
// builds jumped at the first move (30 became 62).
//
// The timer's phase is not under the test's control, so the rows hold the idle redraw back (as
// press-before-click-drawn.spec.mjs does), change the page, and prove on the page right before the
// press that the change is not drawn yet; the test fails if it is, it never skips. Each row compares
// the early press with the same gesture on a fresh load where the redraw came first, and states the
// value: 20 % of the handle's travel is 20 % of the range.
//
// The press itself draws the slider, and the handle takes its place on the new track: a few pixels
// from the pointer after a resize, far from it on a slider that was never drawn. From there it
// follows the pointer, so its distance is measured from where it stands right after the press. On a
// slider that was never drawn this holds to the right only: the handle stood at the left end of the
// track and jumps to its value, and the pointer has no room to its left.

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

/** The redraw the idle timer would make, sent by hand `times` times. */
const redrawNow = (page, times = 1) => page.evaluate((n) => {
  for (let i = 0; i < n; i++) window.__irs.slider.updateScene();
}, times);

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
const SCENES = {
  'after the container went from 600 to 400 px': {
    query: { width: '600' }, change: (page) => show(page, 400), real: 400,
    gap: { measured: 600, drawn: 600, target: null }
  },
  'after the container went from 400 to 600 px': {
    query: { width: '400' }, change: (page) => show(page, 600), real: 600,
    gap: { measured: 400, drawn: 400, target: null }
  },
  'on a slider built hidden and just shown': {
    query: { hidden: '1' }, change: (page) => show(page, 600), real: 600,
    gap: { measured: 0, drawn: 0, target: 'base_geometry' }, gapDrawnHidden: DRAWN_HIDDEN
  },
  'on a slider hidden, updated and shown at its old width': {
    query: { width: '600' }, real: 600,
    change: async (page, update) => {
      await hide(page);
      await page.evaluate((options) => window.__irs.slider.update(options), update);
      await show(page, 600);
    },
    gap: { measured: 0, drawn: 600, target: 'base_geometry' }, gapDrawnHidden: DRAWN_HIDDEN
  },
  'on a slider hidden for a redraw and shown at its old width': {
    query: { width: '600' }, real: 600,
    change: async (page) => {
      await hide(page);
      await redrawNow(page);
      await show(page, 600);
    },
    gap: { measured: 0, drawn: 600, target: null }, gapDrawnHidden: DRAWN_HIDDEN
  }
};

/** The width of the track on the page, and what the slider knows of it. */
const widths = (page) => page.evaluate(() => {
  const { coords, target } = window.__irs.slider;
  return {
    real: document.querySelector('.irs').getBoundingClientRect().width,
    measured: coords.w_rs, drawn: coords.w_rs_old, target
  };
});

/** One finger or the mouse: aim(x, y) where the press goes, down(x, y), move(x, y), up(). */
async function pointer(page, touch) {
  if (!touch) {
    return {
      aim: (x, y) => page.mouse.move(x, y),
      down: () => page.mouse.down(),
      move: (x, y) => page.mouse.move(x, y, { steps: 6 }),
      up: () => page.mouse.up()
    };
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    aim: async () => {},
    down: (x, y) => send('touchStart', [{ x, y, id: 1 }]),
    move: (x, y) => send('touchMove', [{ x, y, id: 1 }]),
    up: () => send('touchEnd', [])
  };
}

/**
 * One gesture on a fresh load: the scene, a press on the middle of `selector` as it is drawn, the
 * release, with a move by a fifth of the handle's travel between them unless `inPlace`. `late` lets
 * the redraw go first. Returns the input, the callbacks, and how far the pressed element is from
 * where a pointer that carries it from the press would have it, in steps.
 */
async function gesture(page, config, selector, { query, change, real, gap, gapDrawnHidden }, { late = false, inPlace = false, touch = false, update } = {}) {
  await open(page, config, query);
  const { hiddenTrackMeasuresZero } = await readEnv(page);
  await holdRedraw(page);
  await change(page, update);
  if (late) await redrawNow(page);

  const element = page.locator(selector);
  const middle = async () => { const b = await element.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const travel = await page.evaluate(() => document.querySelector('.irs').getBoundingClientRect().width -
    document.querySelector('.irs-handle').getBoundingClientRect().width);
  const at = await middle();
  const x = Math.round(at.x), y = Math.round(at.y);
  const dx = Math.round(travel / 5);
  const hit = await page.evaluate(([px, py, sel]) => {
    const el = document.elementFromPoint(px, py);
    return !!el && !!el.closest(sel);
  }, [x, y, selector]);
  expect(hit, `the point (${x}, ${y}) is on ${selector}`).toBe(true);

  const count = (await events(page)).length;
  const p = await pointer(page, touch);
  await p.aim(x, y);
  // The last thing before the press: the slider is in the gap, or, for the late press, out of it.
  expect(await widths(page), late ? 'setup: the redraw came first' : 'setup: the change is not drawn yet').toEqual(late
    ? { real, measured: real, drawn: real, target: null }
    : { real, ...(hiddenTrackMeasuresZero || !gapDrawnHidden ? gap : gapDrawnHidden) });
  await p.down(x, y);
  const pressed = await middle();
  if (!inPlace) {
    // The first pixel: a handle that jumps to the pointer changes the value here.
    await p.move(x + 1, y);
    await redrawNow(page);
    const start = (await events(page)).length;
    expect(start, 'the first pixel of the drag changes nothing').toBe(count);
    await p.move(x + dx, y);
  }
  await p.up();
  await redrawNow(page, 3);
  const end = await middle();
  const log = (await events(page)).slice(count).map((e) => `${e.type} ${e.from};${e.to}`);
  return {
    value: await input(page).inputValue(),
    // The onChange calls between depend on how many frames were drawn during the move.
    last: log.slice(-2),
    finishes: log.filter((e) => e.startsWith('onFinish')).length,
    offSteps: Math.abs(end.x - pressed.x - (inPlace ? 0 : dx)) / (travel / 100)
  };
}

/** The early gesture against the late one, and against the literal value. */
async function expectAsAfterRedraw(page, config, selector, scene, options, value) {
  const late = await gesture(page, config, selector, scene, { ...options, late: true });
  expect(late.value, 'setup: the press after the redraw').toBe(value);
  const early = await gesture(page, config, selector, scene, options);
  expect(early.value).toBe(value);
  const pair = value.includes(';') ? value : `${value};100`;
  expect(early.last).toEqual(options.inPlace ? [`onFinish ${pair}`] : [`onChange ${pair}`, `onFinish ${pair}`]);
  expect(early.last).toEqual(late.last);
  expect(early.finishes, 'one onFinish').toBe(1);
  expect(early.offSteps, 'the pressed part moved as far as the pointer, within one step').toBeLessThanOrEqual(1);
}

const HANDLE = '.irs-handle.single';
const [NARROWER, WIDER, HIDDEN, UPDATED, SHOWN_AGAIN] = Object.keys(SCENES);

test.describe(`a press right after a resize (#973, ${LABEL})`, () => {
  // Each row loads the page twice; the first page a WebKit worker opens can take most of the
  // default 20 s on a loaded machine.
  test.describe.configure({ timeout: 60_000 });

  // Bugs caught, drag rows: the condition in pointerDown() narrowed to a pending click again: the
  // value does not move. For the two sliders shown at their old width, on jQuery 3.3 and later: the
  // comparison with coords.w_rs removed: the first pixel moves the value.
  for (const [scene, config, selector, name, value, update] of [
    [NARROWER, SINGLE, HANDLE, 'the handle', '50'],
    [NARROWER, INTERVAL, '.irs-bar', 'the interval', '40;70'],
    [WIDER, SINGLE, HANDLE, 'the handle', '50'],
    [WIDER, INTERVAL, '.irs-bar', 'the interval', '40;70'],
    // Never drawn on jQuery 3.3 and later: the handles lie on each other at the left end, "to" on
    // top, and the interval has no width, so these two are what a user can press.
    [HIDDEN, SINGLE, HANDLE, 'the handle', '50'],
    [HIDDEN, DOUBLE, '.irs-handle.to', 'the to handle', '20;70'],
    [UPDATED, SINGLE, HANDLE, 'the handle', '80', { from: 60 }],
    // On older builds a hidden slider is drawn at 100 px, and this is one more resize.
    [SHOWN_AGAIN, SINGLE, HANDLE, 'the handle', '50']
  ]) {
    test(`${scene}, a press on ${name} drags it as it does after the redraw`, async ({ page }) => {
      await expectAsAfterRedraw(page, config, selector, SCENES[scene], { update }, value);
    });
  }

  // Bug caught, updated slider on jQuery 3.3 and later: the comparison with coords.w_rs removed (60
  // becomes 31). The other three were right before the fix: the press dropped once it has drawn the resize
  // (no onFinish).
  for (const [scene, value, update] of [
    [NARROWER, '30'], [WIDER, '30'], [HIDDEN, '30'], [UPDATED, '60', { from: 60 }]
  ]) {
    test(`${scene}, a press and release in place changes nothing`, async ({ page }) => {
      await expectAsAfterRedraw(page, SINGLE, HANDLE, SCENES[scene], { inPlace: true, update }, value);
    });
  }

  test.describe('touch', () => {
    test.use({ hasTouch: true });

    // Bug caught: the condition read for a mouse press only.
    for (const [scene, config, selector, name, value] of [
      [NARROWER, SINGLE, HANDLE, 'the handle', '50'],
      [WIDER, INTERVAL, '.irs-bar', 'the interval', '40;70'],
      [HIDDEN, SINGLE, HANDLE, 'the handle', '50']
    ]) {
      test(`${scene}, a touch on ${name} drags it as it does after the redraw`, async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
        await expectAsAfterRedraw(page, config, selector, SCENES[scene], { touch: true }, value);
      });
    }
  });
});
