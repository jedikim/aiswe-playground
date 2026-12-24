import assert from 'node:assert/strict';
import { test } from 'node:test';
import { late, today } from '../public/due.js';

// Ahead of UTC, so that a date taken in UTC is wrong here also on a computer that runs in UTC
process.env.TZ = 'Asia/Seoul';

test('an item is late from the day after its due date', () => {
  assert.equal(late({ done: false, due: '2026-01-04' }, '2026-01-05'), true);
  assert.equal(late({ done: false, due: '2025-12-31' }, '2026-01-01'), true);
  assert.equal(late({ done: false, due: '2026-01-05' }, '2026-01-05'), false);
  assert.equal(late({ done: false, due: '2026-01-06' }, '2026-01-05'), false);
});

test('an item without a due date, or done, is not late', () => {
  assert.equal(late({ done: false }, '2026-01-05'), false);
  assert.equal(late({ done: true, due: '2026-01-04' }, '2026-01-05'), false);
});

test('today is the date where the person is, early and late in the day', () => {
  assert.equal(today(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
  assert.equal(today(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
  assert.equal(today(new Date(2026, 10, 30, 0, 30)), '2026-11-30');
});
