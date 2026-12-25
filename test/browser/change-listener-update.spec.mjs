import { test, expect } from '@playwright/test';
import { open, events, input, LABEL } from './helpers.mjs';

// #985: a page listener for the input's change event calls update(). On 2.6.4 the slider stored the
// value it had just reported only after the event, so the redraw inside update() reported the same
// value again, and that ran the listener again: the page froze for about a second and got a
// RangeError. Two sliders that copied their value to each other did the same.
//
// Every row uses the real mouse or keyboard, or the page's own update(), and a persistent listener.
// The listener stops calling the slider after CAP calls, so a loop shows up as a wrong list of events
// and not as a frozen page. Errors are collected twice, by a window error listener in the page and by
// Playwright's pageerror.
//
// Bug caught by every row but the one that goes back to 30: the comparison with sent_from and sent_to
// removed from drawHandles() (the same change is reported again, up to the cap). The row of the page's
// own update() also catches `!this.is_update` read after the events (onChange fires). The row that goes
// back to 30 was right on 2.6.4 as well; it catches old_from and old_to stored before the events (the
// listener runs again for the 30).

const CAP = 10;
const CONFIG = { min: 0, max: 100, step: 10, from: 30 };
const HANDLE = '#wrap .irs-handle.single';

/** The errors the page reported, per page object. */
const reported = new WeakMap();

test.beforeEach(async ({ page }) => {
  const list = [];
  reported.set(page, list);
  page.on('pageerror', (e) => list.push(e.message));
  await page.addInitScript(() => {
    window.__errors = [];
    window.addEventListener('error', (e) => window.__errors.push(e.message));
  });
});

/** Opens the page and calls update(`options`) from every `where`: 'change' (a DOM listener) or 'onChange'. */
async function openWith(page, where, options = {}) {
  await open(page, CONFIG, { dom_events: '1' });
  await expect(input(page)).toHaveValue('30');
  await page.evaluate(([name, cap, changes]) => {
    const slider = window.__irs.slider;
    let calls = 0;
    window.__irs.events.length = 0;
    const update = () => {
      calls += 1;
      if (calls <= cap) slider.update(changes);
    };
    if (name === 'change') {
      window.jQuery('#slider').on('change', update);
    } else {
      const recorded = slider.options.onChange;
      slider.options.onChange = function (r) { recorded.call(this, r); update(); };
    }
  }, [where, CAP, options]);
}

/** The callbacks and DOM events so far: 'onChange 70', 'dom:change 70'; the second slider's start with '2 '. */
const log = async (page) => (await events(page)).map((e) => `${e.which === 2 ? '2 ' : ''}${e.type} `
  + `${e.type.startsWith('dom:') ? e.value : e.from}`);

/** The point on the first slider's track at `fraction` of its width. */
const onTrack = async (page, fraction) => {
  const b = await page.locator('#wrap .irs-line').boundingBox();
  return { x: b.x + b.width * fraction, y: b.y + b.height / 2 };
};

const expectNoErrors = async (page) => {
  expect(await page.evaluate(() => window.__errors), 'no uncaught error in the page').toEqual([]);
  expect(reported.get(page), 'no pageerror').toEqual([]);
};

/** Two animation frames: a move of a held handle is drawn on the next one. */
const frames = (page) => page.evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => done()));
}));

/** A press on the handle, a move to 50, 70 and 90 of the scale, each one drawn, and the release. */
async function dragInMoves(page) {
  const h = await page.locator(HANDLE).boundingBox();
  const x = h.x + h.width / 2;
  const y = h.y + h.height / 2;
  const travel = (await page.locator('#wrap .irs-line').boundingBox()).width - h.width;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const by of [0.2, 0.4, 0.6]) {
    await page.mouse.move(x + travel * by, y);
    await frames(page);
  }
  await page.mouse.up();
}

test.describe(`update() from a change listener (#985, ${LABEL})`, () => {
  // The first page a WebKit worker opens can take most of the default 20 s on a loaded machine.
  test.describe.configure({ timeout: 60_000 });

  // The whole log of a gesture is written inside one redraw, the one that changes the input. The
  // redraw inside the listener's update() finds the click or the key waiting for its onFinish, so
  // onFinish comes before onChange here.
  test('a click on the track, update({}) from the change event: one change, one input, one onChange', async ({ page }) => {
    await openWith(page, 'change');
    const p = await onTrack(page, 0.7);
    await page.mouse.click(p.x, p.y);
    await expect(input(page)).toHaveValue('70', { timeout: 15_000 });
    expect(await log(page)).toEqual(['dom:change 70', 'onUpdate 70', 'onFinish 70', 'dom:input 70', 'onChange 70']);
    await expect(page.locator('#wrap .irs-single')).toHaveText('70');
    await expectNoErrors(page);
  });

  test('an arrow key, update({}) from the change event: one change, one input, one onChange', async ({ page }) => {
    await openWith(page, 'change');
    await page.locator('#wrap .irs-line').focus();
    await page.keyboard.press('ArrowRight');
    await expect(input(page)).toHaveValue('40', { timeout: 15_000 });
    expect(await log(page)).toEqual(['dom:change 40', 'onUpdate 40', 'onFinish 40', 'dom:input 40', 'onChange 40']);
    await expectNoErrors(page);
  });

  test('update({from: 70}) from the page, update({}) from the change event: one change, one input, no onChange', async ({ page }) => {
    await openWith(page, 'change');
    await page.evaluate(() => window.__irs.slider.update({ from: 70 }));
    await expect(input(page)).toHaveValue('70');
    expect(await log(page)).toEqual(['onUpdate 70', 'dom:change 70', 'onUpdate 70', 'dom:input 70']);
    await expectNoErrors(page);
  });

  test('a click, a change listener that puts the slider back to 30: it runs once and the slider shows 30', async ({ page }) => {
    await openWith(page, 'change', { from: 30 });
    const p = await onTrack(page, 0.7);
    await page.mouse.click(p.x, p.y);
    await expect.poll(async () => (await log(page)).length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await log(page)).toEqual(['dom:change 70', 'onUpdate 30', 'onFinish 30', 'dom:input 30', 'onChange 30']);
    await expect(input(page)).toHaveValue('30');
    await expect(page.locator('#wrap .irs-single')).toHaveText('30');
    await expectNoErrors(page);
  });

  // The reference is the same drag with the same update({}) called from onChange, which works on 2.6.4.
  // On both routes the rebuild replaces the handle that is held, so the drag stops at its first drawn
  // move and the later moves change nothing; the release still fires one onFinish.
  test('a drag of three moves, update({}) from the change event: its drawn value is reported once, as with update({}) from onChange', async ({ page }) => {
    await openWith(page, 'onChange');
    await dragInMoves(page);
    expect(await log(page), 'setup: update({}) from onChange').toEqual([
      'dom:change 50', 'dom:input 50', 'onChange 50', 'onUpdate 50', 'onFinish 50'
    ]);
    await expect(input(page)).toHaveValue('50');

    await openWith(page, 'change');
    await dragInMoves(page);
    expect(await log(page)).toEqual(['dom:change 50', 'onUpdate 50', 'dom:input 50', 'onChange 50', 'onFinish 50']);
    await expect(input(page)).toHaveValue('50');
    await expectNoErrors(page);
  });

  test('two sliders copy from to each other on change, a click on the first: both end on 70, each reports it once', async ({ page }) => {
    await open(page, CONFIG, { dom_events: '1' });
    await page.evaluate(([config, cap]) => {
      const $ = window.jQuery;
      const log = window.__irs.events;
      const wrap = document.createElement('div');
      wrap.id = 'wrap2';
      wrap.style.width = '600px';
      wrap.innerHTML = '<input type="text" id="slider2">';
      document.body.appendChild(wrap);
      const record = (type) => (r) => { log.push({ type, which: 2, from: r.from }); };
      const $second = $('#slider2').ionRangeSlider(Object.assign({}, config, {
        onChange: record('onChange'), onFinish: record('onFinish'), onUpdate: record('onUpdate')
      }));
      $second.on('change input', function (e) { log.push({ type: `dom:${e.type}`, which: 2, value: this.value }); });
      const link = ($from, to) => {
        let calls = 0;
        $from.on('change', function () {
          calls += 1;
          if (calls <= cap) to.update({ from: Number(this.value) });
        });
      };
      link($('#slider'), $second.data('ionRangeSlider'));
      link($second, window.__irs.slider);
      log.length = 0;
    }, [CONFIG, CAP]);

    const p = await onTrack(page, 0.7);
    await page.mouse.click(p.x, p.y);
    await expect(input(page)).toHaveValue('70', { timeout: 15_000 });
    await expect(page.locator('#slider2')).toHaveValue('70');
    await expect(page.locator('#wrap .irs-single')).toHaveText('70');
    await expect(page.locator('#wrap2 .irs-single')).toHaveText('70');
    expect(await log(page)).toEqual([
      'dom:change 70', '2 onUpdate 70', '2 dom:change 70', 'onUpdate 70', 'onFinish 70',
      '2 dom:input 70', 'dom:input 70', 'onChange 70'
    ]);
    await expectNoErrors(page);
  });
});
