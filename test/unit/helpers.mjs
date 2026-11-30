import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PLUGIN = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');

/**
 * Boot jsdom + real jQuery, evaluate the unbuilt plugin inside the window's own
 * realm, initialise the first <input> and return the instance. Teardown is
 * registered on the node:test context so a throwing test never leaves the
 * plugin's 300 ms idle timer alive.
 *
 * jsdom has no layout: every width is 0. Since #888/#897 calc()'s "base" pass
 * (build, update(), reset()) still settles the pair and writes result
 * (from/to, *_percent, *_pretty, *_value) and the input without a width, as for
 * a slider built in a hidden container; drawHandles() returns early, so labels,
 * grid, handle positions, onChange and resize are never computed here unless a
 * test stubs the geometry (outerWidth/offset on $cache) the way the drag tests
 * do. Real geometry belongs to Playwright.
 */
export function createSlider(t, html, options, setup) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    runScripts: 'outside-only',   // without this window.eval is Node's eval and `jQuery` is undefined inside the plugin
    pretendToBeVisual: true,      // provides requestAnimationFrame
  });
  const { window } = dom;
  const $ = require('jquery')(window);
  window.jQuery = window.$ = $;
  window.eval(PLUGIN);
  const $input = $('input').first();
  let slider;
  t.after(() => { if (slider && slider.input) slider.destroy(); window.close(); });
  // Runs before the plugin initialises, e.g. to define a real global function
  // on the jsdom window for a string-name `prettify` option (#535) to resolve.
  if (setup) setup(window, $);
  $input.ionRangeSlider(options);
  slider = $.data($input[0], 'ionRangeSlider');
  return { window, $, $input, slider };
}

/** Arrays created inside the jsdom realm are not `Array` in ours; compare by value. */
export const plain = (x) => JSON.parse(JSON.stringify(x));
