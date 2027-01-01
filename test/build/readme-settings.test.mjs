// #878: check the public settings against the constructor before defaults are
// resolved or overridden by an input. No browser or running slider is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseExpressionAt } from 'acorn';

const source = readFileSync(new URL('../../js/ion.rangeSlider.js', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../../readme.md', import.meta.url), 'utf8');

/** Read one constructor object literal without executing the plugin. */
function properties(name) {
  const assignment = new RegExp(`^\\s*${name}\\s*=\\s*(?=\\{)`, 'm').exec(source);
  assert.ok(assignment, `missing ${name} object`);
  const object = parseExpressionAt(source, assignment.index + assignment[0].length, { ecmaVersion: 3 });
  return new Map(object.properties.map(({ key, value }) => [key.name ?? key.value, value]));
}

/** The six null bounds resolve to an endpoint. Quotes make whitespace visible in the table. */
function documentedDefault(key, node, type) {
  const bounds = { from: 'min', to: 'max', from_min: 'min', from_max: 'max', to_min: 'min', to_max: 'max' };
  if (node.type === 'ArrayExpression' && !node.elements.length) return '[]';
  assert.equal(node.type, 'Literal', `${key}: unsupported default`);
  if (node.value === null) return bounds[key] ?? 'null';
  assert.equal(typeof node.value, type, `${key}: default type`);
  if (typeof node.value === 'string' && (!node.value || node.value.trim() !== node.value)) {
    return JSON.stringify(node.value);
  }
  return String(node.value);
}

test('the README settings table matches the public options, data attributes and defaults', () => {
  const defaults = properties('config');
  defaults.delete('p_values'); // Internal cache of prettified values.
  const attributes = properties('config_from_data');
  const section = readme.split(/^## Settings[ \t]*\r?$/m)[1];
  assert.ok(section, 'missing README settings section');
  const table = section.trimStart().split(/\r?\n\r?\n/)[0];
  const rows = table.split(/\r?\n/).slice(2); // Skip the header and separator.

  for (const row of rows) {
    const cells = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*([^|]+)\|/.exec(row);
    assert.ok(cells, `unexpected settings row: ${row}`);
    const [, key, attribute, value, type] = cells;
    assert.ok(defaults.has(key), `unknown or duplicate option: ${key}`);
    assert.equal(value, documentedDefault(key, defaults.get(key), type.trim()), `${key}: default`);
    defaults.delete(key);

    // jQuery reads data-step-from-min as $inp.data("stepFromMin").
    const call = attributes.get(key);
    let expected = '-';
    if (call) {
      assert.equal(call.callee.property.name, 'data', `${key}: expected a data lookup`);
      const name = call.arguments[0].value;
      expected = 'data-' + name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
      attributes.delete(key);
    }
    assert.equal(attribute, expected, `${key}: data attribute`);
  }

  assert.deepEqual([...defaults.keys()], [], 'options missing from the README');
  assert.deepEqual([...attributes.keys()], [], 'data attributes without a public option');
});
