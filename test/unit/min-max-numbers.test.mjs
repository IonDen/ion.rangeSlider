import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSlider } from './helpers.mjs';

// min and max are documented as numbers. validate() converted only strings, so an array went
// into the arithmetic and into the labels as it was. jQuery's .data() turns attribute text that
// is JSON into an array, so data-min="[50]" is enough to get there.
const minLabel = ($input) => $input.prev().find('.irs-min');
const maxLabel = ($input) => $input.prev().find('.irs-max');

// Bug caught: converting only strings, or converting after max is compared with min. As text
// "150" is below "50", so max drops to 50 and from (60) with it.
test('an array with one number is used as that number', (t) => {
    const { $input, slider } = createSlider(t, '<input data-min="[50]" data-max="[150]" data-from="60">');
    assert.strictEqual(slider.options.min, 50);
    assert.strictEqual(slider.options.max, 150);
    assert.equal(minLabel($input).text(), '50');
    assert.equal(maxLabel($input).text(), '150');
    assert.equal($input.val(), '60');
});

// Bug caught: converting only strings; the pair was 50;50.
test('an array works for the double type', (t) => {
    const { $input } = createSlider(t, '<input>', { type: 'double', min: [50], max: ['150'], from: 60, to: 90 });
    assert.equal($input.val(), '60;90');
});

// Bug caught: converting only strings; this threw "num.toFixed is not a function".
test('an array works with step_from_min', (t) => {
    const { $input } = createSlider(t, '<input>', { min: [50], max: [80], from: 60, step_from_min: true });
    assert.equal($input.val(), '60');
});

// Bug caught: taking the first element, which makes [10, 20] the number 10.
test('an array with two numbers is not a number, an empty one is 0 like an empty string', (t) => {
    const two = createSlider(t, '<input>', { min: [10, 20], max: 100 });
    assert.ok(Number.isNaN(two.slider.options.min));

    const empty = createSlider(t, '<input>', { min: [], max: 100, from: 60 });
    assert.strictEqual(empty.slider.options.min, 0);
    assert.equal(empty.$input.val(), '60');
});

// Bug caught: leaving an array alone. The labels then show its text, and the browser reads tags
// in it as page elements. A min like this also reached the value and grid labels, so hiding the
// min and max labels did not keep it out.
const TAG = ['<b>x</b>'];
for (const [name, html, options] of [
    ['data-min', `<input data-min='["<b>x</b>"]'>`, {}],
    ['data-max', `<input data-max='["<b>x</b>"]'>`, {}],
    ['min in JavaScript', '<input>', { min: TAG }],
    ['max in JavaScript', '<input>', { max: TAG }],
    ['an array in an array', '<input>', { min: [TAG], max: [TAG] }],
    ['both, min and max labels hidden', '<input>', { min: TAG, max: TAG, hide_min_max: true }],
]) {
    test(`text in an array never reaches the labels: ${name}`, (t) => {
        const { $input, slider } = createSlider(t, html, { ...options, grid: true });
        assert.equal($input.prev().find('b').length, 0);
        // not a number, as for a string such as "abc"
        assert.ok(Number.isNaN(slider.options.max - slider.options.min));
    });
}

// Bug caught: converting only when the slider is built and not in update().
test('update() converts min and max as well', (t) => {
    const { $input, slider } = createSlider(t, '<input>', { min: 0, max: 100, from: 60 });
    slider.update({ min: TAG, max: TAG });
    assert.equal($input.prev().find('b').length, 0);

    slider.update({ min: [50], max: [150], from: 60 });
    assert.strictEqual(slider.options.min, 50);
    assert.strictEqual(slider.options.max, 150);
    assert.equal($input.val(), '60');
});

// Bug caught: converting every type. A page may pass a date library's object, whose valueOf()
// is a number, and call its methods in prettify_min_max.
test('a date library object stays the object the page passed', (t) => {
    const day = (ms) => ({ valueOf: () => ms, format: () => `day ${ms}` });
    const { $input } = createSlider(t, '<input>', {
        min: day(1000), max: day(5000), from: 3000, prettify_min_max: (d) => d.format()
    });
    assert.equal(minLabel($input).text(), 'day 1000');
    assert.equal(maxLabel($input).text(), 'day 5000');
    assert.equal($input.val(), '3000');
});

// Bug caught: converting only strings. The callback data then carries the arrays.
test('callbacks get min and max as numbers', (t) => {
    let start;
    createSlider(t, '<input>', { min: ['0'], max: ['100'], from: 60, onStart: (data) => { start = data; } });
    assert.strictEqual(start.min, 0);
    assert.strictEqual(start.max, 100);
    assert.equal(start.min_pretty, '0');
    assert.equal(start.max_pretty, '100');
});
