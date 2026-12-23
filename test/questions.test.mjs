import test from 'node:test';
import assert from 'node:assert/strict';
import { questionFor, questionText } from '../public/js/questions.js';

test('question of the day: the same for a space and day, none twice until all have come round', () => {
  for (const [kind, n] of [['f', 80], ['c', 80], ['', 60]]) {
    const seen = new Set();
    for (let i = 0; i < n; i++) seen.add(questionFor('space-a', new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10), kind).id);
    assert.equal(seen.size, n);
  }
  assert.deepEqual(questionFor('s', '2026-12-23', 'f'), questionFor('s', '2026-12-23', 'f'));
  assert.equal(questionText('g0'), 'What made you laugh this week?');
  assert.equal(questionText('zz'), 'Question of the day');
});
