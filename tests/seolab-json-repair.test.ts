// SEO Lab: the strategy JSON is read even when Claude's reply has a small syntax slip (lib/seolab/strategy/jsonRepair.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://unused@localhost/unused';
const load = async () => await import('../lib/seolab/strategy/jsonRepair');

test('valid JSON is read by production parseJson, unchanged', async () => {
  const { parseLabJson } = await load();
  const r = parseLabJson('notes\n===JSON===\n{"a":["x \\"y\\" z"],"b":1}\n===END===');
  assert.equal(r.repaired, false);
  assert.deepEqual(r.value, { a: ['x "y" z'], b: 1 });
});

test('an unescaped quote inside a text is escaped (the failure seen in the lab build)', async () => {
  const { parseLabJson } = await load();
  const text = '===JSON===\n{"blogPlan":{"calendar":[{"title":"Fill the "Rental income" section of ITR-2","why":"PAA asks "how", and "when""},{"title":"B"}]}}\n===END===';
  assert.throws(() => JSON.parse(text.split('===JSON===')[1].split('===END===')[0]));
  const r = parseLabJson(text);
  assert.equal(r.repaired, true);
  assert.equal(r.value.blogPlan.calendar[0].title, 'Fill the "Rental income" section of ITR-2');
  assert.equal(r.value.blogPlan.calendar[0].why, 'PAA asks "how", and "when"');
  assert.equal(r.value.blogPlan.calendar[1].title, 'B');
});

test('a quoted label followed by a colon inside a text stays text', async () => {
  const { parseLabJson } = await load();
  const r = parseLabJson('{"a":"See "Note": it applies","b":2}');
  assert.deepEqual(r.value, { a: 'See "Note": it applies', b: 2 });
});

test('raw line breaks, trailing commas and a missing comma between lines are fixed', async () => {
  const { parseLabJson } = await load();
  const r = parseLabJson('{"a":"line 1\nline 2","list":[1,2,],"objs":[{"x":1}\n{"y":2}],"s":["p"\n"q"],}');
  assert.deepEqual(r.value, { a: 'line 1\nline 2', list: [1, 2], objs: [{ x: 1 }, { y: 2 }], s: ['p', 'q'] });
});

test('text that is not JSON at all still fails with the original error', async () => {
  const { parseLabJson } = await load();
  assert.throws(() => parseLabJson('Here is my research, no JSON yet.'));
});
