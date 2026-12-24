import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byDue, late, today, written } from '../public/due.js';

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

test('a due date is written as the same day, behind and ahead of UTC', (t) => {
  const zone = process.env.TZ;
  t.after(() => (process.env.TZ = zone));
  for (const TZ of ['America/Los_Angeles', 'UTC', 'Pacific/Kiritimati']) {
    process.env.TZ = TZ;
    assert.equal(written('2026-12-31'), 'Dec 31, 2026', TZ);
    assert.equal(written('2027-01-01'), 'Jan 1, 2027', TZ);
  }
});

test('the earliest due date goes first, and the list that was given stays as it is', () => {
  const items = [{ due: '2026-02-01' }, { due: '2026-01-10' }, { due: '2025-12-31' }, { due: '2026-01-09' }];
  const before = [...items];
  assert.deepEqual(byDue(items).map((i) => i.due), ['2025-12-31', '2026-01-09', '2026-01-10', '2026-02-01']);
  assert.deepEqual(items, before);
});

test('items without a due date go last, and equal ones keep their order', () => {
  const items = [{ id: 'a' }, { id: 'b', due: '2026-01-05' }, { id: 'c' }, { id: 'd', due: '2026-01-04' }, { id: 'e', due: '2026-01-05' }, { id: 'f' }];
  assert.deepEqual(byDue(items).map((i) => i.id), ['d', 'b', 'e', 'a', 'c', 'f']);
});
