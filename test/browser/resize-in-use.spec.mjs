import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';
import { readEnv } from './lib/env.mjs';

// #988: a resize while the slider is in use. The redraw that found a new container width forgot which
// handle a drag held and which one the arrow keys moved: {min: 0, max: 100, from: 30} whose container
// went from 600 to 400 px stood still for the rest of a drag, and took no arrow key until the next
// focus. A key pressed before that redraw (up to 300 ms) was calculated on the old width and fired no
// onChange. A slider that was shown and focused at once took no key.
//
// The keys that come before the redraw hold the idle timer back, as press-before-resize-drawn.spec.mjs
// does, and prove on the page that the new width is not drawn yet. A held drag redraws on every
// animation frame, so its rows wait until the new width is drawn; a move that comes before that is
// covered in the unit tests.
//
// The place of a value on the page is measured, not read from the slider: the centre of the handle
// travels from half a handle after the start of the track to half a handle before its end.

const SINGLE = { min: 0, max: 100, from: 30 };
const DOUBLE = { type: 'double', min: 0, max: 100, from: 20, to: 50 };
const INTERVAL = { ...DOUBLE, drag_interval: true };
const HANDLE = '.irs-handle.single';

/** Parks the idle redraw: the pending timer is cleared and the 300 ms re-arm is held back. */
async function holdRedraw(page) {
  await page.evaluate(() => {
    const real = window.setTimeout;
    window.setTimeout = function (fn, ms) {
      if (ms === 300) return 0;
      return real.apply(window, arguments);
    };
    window.__irs.slider.updateScene();
  });
}

/** The redraw the idle timer would make, sent by hand. */
const redrawNow = (page) => page.evaluate(() => { window.__irs.slider.updateScene(); });

/** The container is `width` px wide, visible, and `left` px further right from now on. */
const resize = (page, width, left = 0) => page.evaluate(([w, l]) => {
  const style = document.getElementById('wrap').style;
  style.width = `${w}px`;
  style.marginLeft = `${l}px`;
  style.display = 'block';
}, [width, left]);

const hide = (page) => page.evaluate(() => { document.getElementById('wrap').style.display = 'none'; });

/** The width of the track on the page, and the widths the slider last measured and last drew. */
const widths = (page) => page.evaluate(() => {
  const { coords } = window.__irs.slider;
  return {
    real: document.querySelector('.irs').getBoundingClientRect().width, measured: coords.w_rs, drawn: coords.w_rs_old
  };
});

/** Waits for the slider's own redraw of a new width. */
const drawn = (page, width) => expect.poll(() => widths(page), 'the slider draws its new width')
  .toEqual({ real: width, measured: width, drawn: width });

/** The callbacks since `count`, as "onChange 31;100". */
const since = async (page, count) => (await events(page)).slice(count).map((e) => `${e.type} ${e.from};${e.to}`);
const pair = (value) => (value.includes(';') ? value : `${value};100`);

const middle = async (page, selector) => {
  const b = await page.locator(selector).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Where the centre of a handle at `value` (0 to 100) stands on the page, and the pixels of one step. */
const placeOf = (page, value) => page.evaluate((v) => {
  const track = document.querySelector('.irs').getBoundingClientRect();
  const handle = document.querySelector('.irs-handle').getBoundingClientRect().width;
  return { x: track.left + handle / 2 + (track.width - handle) * v / 100, step: (track.width - handle) / 100 };
}, value);

/** One finger or the mouse. */
async function pointer(page, touch) {
  if (!touch) {
    return {
      down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); },
      move: (x, y) => page.mouse.move(x, y, { steps: 6 }),
      up: () => page.mouse.up()
    };
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    down: (x, y) => send('touchStart', [{ x, y, id: 1 }]),
    move: (x, y) => send('touchMove', [{ x, y, id: 1 }]),
    up: () => send('touchEnd', [])
  };
}

/** One arrow key to the right, and the value it gives. */
async function right(page, value) {
  await page.keyboard.press('ArrowRight');
  await expect(input(page)).toHaveValue(value);
}

test.describe(`a resize while the slider is in use (#988, ${LABEL})`, () => {
  // ---- the arrow keys --------------------------------------------------------------------------

  // Bug caught: the handle forgotten when the resize is drawn (the value stays).
  for (const [name, from, to] of [['narrower', 600, 400], ['wider', 400, 600]]) {
    test(`focused, then the container becomes ${name}: three arrow keys move the handle three steps`, async ({ page }) => {
      await open(page, SINGLE, { width: String(from) });
      await page.locator('.irs-line').focus();
      await resize(page, to);
      await drawn(page, to);
      await expect(input(page)).toHaveValue('30');
      const count = (await events(page)).length;
      for (const value of ['31', '32', '33']) await right(page, value);
      await expect.poll(() => since(page, count)).toEqual(['31', '32', '33'].flatMap((v) => [`onChange ${v};100`, `onFinish ${v};100`]));
      const handle = await middle(page, HANDLE);
      const place = await placeOf(page, 33);
      expect(Math.abs(handle.x - place.x), 'the handle stands at 33').toBeLessThanOrEqual(place.step);
    });
  }

  // Bug caught: the first handle taken after a resize instead of the one that was used (21;50).
  for (const [name, config, selector, values] of [
    ['the to handle', DOUBLE, '.irs-handle.to', ['20;51', '20;52']],
    ['the interval', INTERVAL, '.irs-bar', ['21;51', '22;52']]
  ]) {
    test(`after a press on ${name} and a resize the arrow keys go on with it`, async ({ page }) => {
      await open(page, config, { width: '600' });
      const { x, y } = await middle(page, selector);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.up();
      await expect(input(page)).toHaveValue('20;50');
      await resize(page, 400);
      await drawn(page, 400);
      for (const value of values) await right(page, value);
    });
  }

  // Bug caught: the draw at the top of moveByKey() removed (the keys are calculated on the old width, and
  // onChange does not fire).
  for (const [name, from, to] of [['narrower', 600, 400], ['wider', 400, 600]]) {
    test(`focused, the container just became ${name}: 14 arrow keys before the redraw move the handle 14 steps and fire onChange`, async ({ page }) => {
      await open(page, SINGLE, { width: String(from) });
      await holdRedraw(page);
      await page.locator('.irs-line').focus();
      await resize(page, to);
      expect(await widths(page), 'setup: the resize is not drawn yet').toEqual({ real: to, measured: from, drawn: from });
      const count = (await events(page)).length;
      for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowRight');
      await redrawNow(page);
      await expect(input(page)).toHaveValue('44');
      expect(await since(page, count)).toEqual(['onChange 44;100', 'onFinish 44;100']);
    });
  }

  // jQuery 3.3 and later measure a hidden track as 0 and draw nothing; older builds measure 100 px and
  // draw on that.
  // Bugs caught, on jQuery 3.3 and later: the draw at the top of pointerFocus() removed (built hidden: 31
  // is missing); the comparison with coords.w_rs removed (shown again).
  for (const [name, query, keys, value] of [
    ['built hidden, then shown', { hidden: '1' }, 1, '31'],
    ['hidden for a redraw, then shown at its old width', { width: '600' }, 10, '40']
  ]) {
    test(`a slider ${name} and focused at once takes the arrow keys`, async ({ page }) => {
      await open(page, SINGLE, query);
      const { hiddenTrackMeasuresZero } = await readEnv(page);
      await holdRedraw(page);
      if (!query.hidden) { await hide(page); await redrawNow(page); }
      await resize(page, 600);
      expect(await widths(page), 'setup: the slider is not drawn yet').toEqual(hiddenTrackMeasuresZero
        ? { real: 600, measured: 0, drawn: query.hidden ? 0 : 600 }
        : { real: 600, measured: 100, drawn: 100 });
      await page.locator('.irs-line').focus();
      const count = (await events(page)).length;
      for (let i = 0; i < keys; i++) await page.keyboard.press('ArrowRight');
      await redrawNow(page);
      await expect(input(page)).toHaveValue(value);
      expect(await since(page, count)).toEqual([`onChange ${value};100`, `onFinish ${value};100`]);
    });
  }

  // ---- a held drag -----------------------------------------------------------------------------

  /**
   * The part is pressed `off` px from its middle and moved to its first value, the container changes its
   * width and its left edge, and the pointer goes on to the next value.
   */
  async function dragThroughResize(page, { config, selector, at, first, next, from, to, touch, off = 3 }) {
    await open(page, config, { width: String(from) });
    const start = await middle(page, selector);
    const p = await pointer(page, touch);
    // How far the pointer goes for `steps` of the scale on the track as it is now.
    const travel = async (steps) => steps * (await placeOf(page, 0)).step;
    // An interval is held at a share of the scale, counted from the start of the track.
    const edge = () => page.evaluate(() => document.querySelector('.irs').getBoundingClientRect().left);
    const share = (start.x - await edge()) / await travel(1);
    await p.down(start.x + off, start.y);
    await p.move(start.x + off + await travel(10), start.y);
    await expect(input(page)).toHaveValue(first);
    await expect.poll(async () => (await since(page, 0)).pop()).toBe(`onChange ${pair(first)}`);
    const count = (await events(page)).length;

    await resize(page, to, 40);
    await drawn(page, to);
    await expect(input(page), 'the resize keeps the value').toHaveValue(first);
    expect(await since(page, count), 'the resize fires nothing').toEqual([]);

    // The handle goes where the pointer is, and so does an interval, 20 steps from where it was pressed.
    const target = selector === '.irs-bar' ? await edge() + await travel(share + 20) : (await placeOf(page, at)).x + off;
    await p.move(target, start.y);
    await expect(input(page)).toHaveValue(next);
    const place = await middle(page, selector);
    expect(Math.abs(place.x + off - target), 'the held part is under the pointer, within one step')
      .toBeLessThanOrEqual(await travel(1));
    await p.up();
    await expect.poll(async () => (await since(page, count)).slice(-2)).toEqual([`onChange ${pair(next)}`, `onFinish ${pair(next)}`]);
    expect((await since(page, count)).filter((e) => e.startsWith('onFinish')).length, 'one onFinish').toBe(1);
  }

  // Bugs caught: the handle forgotten when the resize is drawn (the value stays at the first one); the
  // left edge of the track not read again (40 px, some 10 steps off).
  const DRAGS = [
    ['the handle', { config: SINGLE, selector: HANDLE, at: 70, first: '40', next: '70' }],
    ['the to handle', { config: DOUBLE, selector: '.irs-handle.to', at: 80, first: '20;60', next: '20;80' }],
    ['the interval', { config: INTERVAL, selector: '.irs-bar', first: '30;60', next: '40;70', off: 0 }]
  ];
  for (const [width, from, to] of [['narrower', 600, 400], ['wider', 400, 600]]) {
    for (const [name, row] of DRAGS) {
      test(`${name} is held while the container becomes ${width}: it goes on under the pointer`, async ({ page }) => {
        await dragThroughResize(page, { ...row, from, to });
      });
    }
  }

  test.describe('touch', () => {
    test.use({ hasTouch: true });
    for (const [name, row] of DRAGS) {
      test(`${name} is held by a finger while the container becomes narrower: it goes on under the finger`, async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'real touch dispatch via CDP is chromium-only');
        await dragThroughResize(page, { ...row, from: 600, to: 400, touch: true });
      });
    }
  });

  // Two handles on one value: the first move picks the one that goes, by its direction (#507).
  // Bugs caught: the offset still counted from the place of the press on the old track (44;50 instead of
  // 50;70); the direction still counted from there (wider, to the left: 50;50 instead of 30;50).
  for (const [width, from, to, side, at, value] of [
    ['narrower', 600, 400, 'right', 70, '50;70'], ['narrower', 600, 400, 'left', 30, '30;50'],
    ['wider', 400, 600, 'right', 70, '50;70'], ['wider', 400, 600, 'left', 30, '30;50']
  ]) {
    test(`two handles on one value are held while the container becomes ${width}: a move to the ${side} takes the handle of that side`, async ({ page }) => {
      await open(page, { type: 'double', min: 0, max: 100, from: 50, to: 50 }, { width: String(from) });
      const { x, y } = await middle(page, '.irs-handle.to');
      await page.mouse.move(x + 3, y);
      await page.mouse.down();
      await resize(page, to, 40);
      await drawn(page, to);
      await expect(input(page), 'the resize keeps the value').toHaveValue('50;50');
      await page.mouse.move((await placeOf(page, at)).x + 3, y);
      await expect(input(page)).toHaveValue(value);
      await page.mouse.up();
      await expect.poll(async () => (await since(page, 0)).slice(-2)).toEqual([`onChange ${value}`, `onFinish ${value}`]);
    });
  }

  // Bug caught: the press not "in place" again after the resize (the event at the pointer's last place
  // counts as a move, and 40 changes).
  test('the handle is held while the container is resized and released without a move: the value stays, one onFinish, and an arrow key goes on', async ({ page }) => {
    await open(page, SINGLE, { width: '600' });
    const { x, y } = await middle(page, HANDLE);
    const { step } = await placeOf(page, 0);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10 * step, y, { steps: 6 });
    await expect(input(page)).toHaveValue('40');
    await expect.poll(async () => (await since(page, 0)).pop()).toBe('onChange 40;100');
    const count = (await events(page)).length;
    await resize(page, 400);
    await drawn(page, 400);
    // A browser sends such an event by itself when the layout under the pointer changes.
    await page.mouse.move(x + 10 * step, y);
    await page.mouse.up();
    // Longer than the idle redraw, which must change nothing either.
    await page.waitForTimeout(400);
    await expect(input(page)).toHaveValue('40');
    expect(await since(page, count)).toEqual(['onFinish 40;100']);
    await right(page, '41');
  });

  // A page that shows a panel beside the slider from 40 on.
  // Bug caught: the handle forgotten when the resize is drawn (the value stays 40 or a little more).
  test('a drag whose onChange changes the width of the slider goes on, there and back', async ({ page }) => {
    await open(page, `{ min: 0, max: 100, from: 30, onChange: function (d) {
      document.getElementById('wrap').style.width = d.from >= 40 ? '400px' : '600px';
    } }`, { width: '600' });
    const { x, y } = await middle(page, HANDLE);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move((await placeOf(page, 42)).x, y);
    await drawn(page, 400);
    await expect(input(page), 'the page made the slider narrower').toHaveValue('42');
    await page.mouse.move((await placeOf(page, 70)).x, y);
    await expect(input(page)).toHaveValue('70');
    await page.mouse.move((await placeOf(page, 20)).x, y);
    await drawn(page, 600);
    await expect(input(page), 'the page made the slider wider').toHaveValue('20');
    await page.mouse.move((await placeOf(page, 35)).x, y);
    await expect(input(page)).toHaveValue('35');
    await page.mouse.up();
    await expect.poll(async () => (await since(page, 0)).slice(-2)).toEqual(['onChange 35;100', 'onFinish 35;100']);
  });

  // Bugs caught: the handle forgotten at the first frame of the transition (no value after it);
  // onChange held back by every resize (DOM change events with no onChange).
  test('a drag during a CSS transition of the width: the handle follows, and every change of the value fires onChange', async ({ page }) => {
    await open(page, `{ min: 0, max: 100, from: 30, onChange: function (d) {
      (window.__widths = window.__widths || []).push(document.querySelector('.irs').getBoundingClientRect().width);
    } }`, { width: '600', dom_events: '1' });
    const { x, y } = await middle(page, HANDLE);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.evaluate(() => {
      const wrap = document.getElementById('wrap');
      wrap.style.transition = 'width 2500ms linear';
      wrap.getBoundingClientRect();
      wrap.style.width = '400px';
    });
    // To the right and back by a few pixels at a time, until the transition is over.
    for (let i = 1; (await widths(page)).real > 400 && i < 400; i++) {
      await page.mouse.move(x + 20 + (i % 10) * 6, y);
    }
    await drawn(page, 400);
    const during = (await page.evaluate(() => window.__widths || [])).filter((w) => w > 400 && w < 600);
    expect(during.length, 'onChange fires while the width is changing').toBeGreaterThan(2);
    await page.mouse.move((await placeOf(page, 75)).x, y);
    await expect(input(page)).toHaveValue('75');
    await page.mouse.up();
    await expect.poll(async () => (await since(page, 0)).filter((e) => e.startsWith('onFinish'))).toEqual(['onFinish 75;100']);
    const log = (await events(page)).map((e) => e.type);
    expect(log.filter((type) => type === 'onChange').length, 'one onChange for every DOM change event')
      .toBe(log.filter((type) => type === 'dom:change').length);
  });
});
