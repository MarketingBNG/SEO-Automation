import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiCheckFor } from '../lib/aiWrittenCheck';

test('pasted answer is likely AI-written', () => {
  assert.equal(aiCheckFor('A long answer about Form 5472 and its filing rules for foreign owned LLCs.', { keystrokes: 3, pastes: 1 })?.level, 'likely');
});
test('few keystrokes for a long answer is likely AI-written', () => {
  const text = 'x'.repeat(200);
  assert.equal(aiCheckFor(text, { keystrokes: 20, pastes: 0 })?.level, 'likely');
});
test('typed answer with normal keystrokes is unlikely', () => {
  const text = 'ITIN is for people who cannot get an SSN. File W-7 with the return.';
  assert.equal(aiCheckFor(text, { keystrokes: text.length + 12, pastes: 0 })?.level, 'unlikely');
});
test('the text check can raise the level', () => {
  const text = 'ITIN is for people who cannot get an SSN. File W-7 with the return.';
  assert.equal(aiCheckFor(text, { keystrokes: text.length, pastes: 0 }, { level: 'possible', why: 'generic' })?.level, 'possible');
});
test('empty answer has no check', () => {
  assert.equal(aiCheckFor('   ', { keystrokes: 0 }), null);
});
