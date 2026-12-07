// Builds one slider in a fresh jsdom page and prints what it settled on as JSON.
// Run as a child process by test/unit/fit-loop.test.mjs: the #958 loop never ends on
// the old code, and a loop that never ends cannot be caught from inside the process
// that runs it, so the test kills the child instead.
//
// argv[2]: JSON {build: <options>, update?: <options>, convert?: [<real percent>, ...]}
// With `convert`, the output carries `converted`: slider.convertToValue(p) for each percent.
// argv[3]: optional path of the plugin source (default: the repo's own)
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const job = JSON.parse(process.argv[2]);
const PLUGIN = readFileSync(process.argv[3] || new URL('../../../js/ion.rangeSlider.js', import.meta.url), 'utf8');

const dom = new JSDOM('<!doctype html><html><body><input></body></html>', {
  runScripts: 'outside-only',
  pretendToBeVisual: true
});
const { window } = dom;
const $ = require('jquery')(window);
window.jQuery = window.$ = $;
window.eval(PLUGIN);
const $input = $('input').first();
$input.ionRangeSlider(job.build);
const slider = $.data($input[0], 'ionRangeSlider');
if (job.update) slider.update(job.update);
const out = { value: $input.val(), from: slider.result.from, to: slider.result.to };
if (job.convert) out.converted = job.convert.map((p) => slider.convertToValue(p));
slider.destroy();
window.close();
// Infinity and NaN would print as null in JSON, so they print as their names.
process.stdout.write(JSON.stringify(out, (k, v) => (typeof v === 'number' && !isFinite(v) ? String(v) : v)) + '\n');
