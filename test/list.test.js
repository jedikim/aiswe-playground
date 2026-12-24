import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, change, expire, listed, ListError, LONGEST, LONGEST_TAG, MOST_TAGS, remove, restore, search, tagged, trash } from '../src/list.js';

const made = (id) => ({ id, now: '2026-01-02T03:04:05.000Z' });
const two = add(add([], { title: 'Milk' }, made('a')), { title: 'Bread' }, made('b'));
const DELETED = '2026-03-02T10:00:00.000Z';

test('a new item goes last, without the spaces around it', () => {
  const items = add(two, { title: '  Eggs ' }, made('c'));
  assert.deepEqual(items.at(-1), { id: 'c', title: 'Eggs', done: false, created: '2026-01-02T03:04:05.000Z' });
  assert.equal(two.length, 2);
});

test('an empty or too long title is refused', () => {
  for (const title of ['', '   ', undefined, 7, 'x'.repeat(LONGEST + 1)]) assert.throws(() => add([], { title }, made('a')), { status: 400 });
  assert.equal(add([], { title: 'x'.repeat(LONGEST) }, made('a')).length, 1);
});

test('one item can be ticked or renamed', () => {
  assert.deepEqual(change(two, 'b', { done: true }).map((i) => i.done), [false, true]);
  assert.deepEqual(change(two, 'a', { title: 'Oat milk' }).map((i) => i.title), ['Oat milk', 'Bread']);
  assert.throws(() => change(two, 'a', { title: ' ' }), { status: 400 });
});

test('one item can be given a due date, and the rest stays as it is', () => {
  const dated = change(two, 'b', { due: '2026-12-31' });
  assert.deepEqual(dated, [two[0], { ...two[1], due: '2026-12-31' }]);
  assert.equal(change(two, 'a', { due: '2028-02-29' })[0].due, '2028-02-29');
  assert.deepEqual(change(dated, 'b', { title: 'Rye', done: true })[1], { ...two[1], title: 'Rye', done: true, due: '2026-12-31' });
});

test('a due date can be taken away, also when there is none', () => {
  const dated = change(two, 'b', { due: '2026-12-31' });
  assert.deepEqual(change(dated, 'b', { due: null }), two);
  assert.deepEqual(change(two, 'b', { due: null }), two);
});

test('a due date that is not a real day is refused', () => {
  const dated = change(two, 'a', { due: '2026-12-31' });
  const before = structuredClone(dated);
  for (const due of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-01-00', '2026-1-5', '2026-12-31T00:00', '2026-12-31\n', '내일', '', 7, false, ['2026-12-31']]) {
    assert.throws(() => change(dated, 'a', { due }), { name: 'Error', constructor: ListError, status: 400 }, String(due));
  }
  assert.deepEqual(dated, before);
});

test('one item can be deleted, and only once', () => {
  const left = remove(two, 'a', { now: DELETED });
  assert.deepEqual(listed(left).map((i) => i.id), ['b']);
  assert.throws(() => remove(left, 'a', { now: DELETED }), { status: 404 });
});

test('a deleted item is kept with the time, out of the list and out of reach for a change', () => {
  const dated = change(two, 'a', { due: '2026-12-31', done: true });
  const left = remove(dated, 'a', { now: DELETED });
  assert.deepEqual(listed(left), [two[1]]);
  assert.deepEqual(trash(left), [{ ...dated[0], deleted: DELETED, gone: '2026-04-01T10:00:00.000Z' }]);
  assert.throws(() => change(left, 'a', { done: false }), { status: 404, message: 'That item is gone.' });
  assert.deepEqual(listed(dated), dated);
  assert.deepEqual(trash(dated), []);
});

test('the trash has the last deleted first, also when two were deleted in the same millisecond', () => {
  const four = ['a', 'b', 'c', 'd'].reduce((all, id) => add(all, { title: id }, made(id)), []);
  const left = [
    ['c', '2026-03-02T10:00:00.000Z'],
    ['a', '2026-03-02T10:00:00.001Z'],
    ['d', '2026-03-03T10:00:00.000Z'],
    ['b', '2026-03-03T10:00:00.000Z'],
  ].reduce((all, [id, now]) => remove(all, id, { now }), four);
  assert.deepEqual(trash(left).map((i) => i.id), ['b', 'd', 'a', 'c']);
  // The time decides, wherever the items are
  assert.deepEqual(trash(left.toReversed()).map((i) => i.id).slice(2), ['a', 'c']);
});

test('a restored item goes last in the list as it was, and only from the trash', () => {
  const dated = change(two, 'a', { due: '2026-12-31', done: true });
  const left = add(remove(dated, 'a', { now: DELETED }), { title: 'Eggs' }, made('c'));
  const back = restore(left, 'a');
  assert.deepEqual(back, [two[1], listed(left)[1], dated[0]]);
  assert.deepEqual(trash(back), []);
  for (const [items, id] of [[left, 'b'], [left, 'none'], [back, 'a']]) assert.throws(() => restore(items, id), { constructor: ListError, status: 404 });
});

test('what is in the trash is dropped when its 30 days are over, not a millisecond before', () => {
  const left = remove(remove(two, 'a', { now: DELETED }), 'b', { now: '2026-03-02T10:00:00.001Z' });
  const items = add(left, { title: 'Eggs' }, made('c'));
  const ids = (now) => expire(items, { now }).map((i) => i.id);
  assert.deepEqual(ids('2026-04-01T09:59:59.999Z'), ['a', 'b', 'c']);
  assert.deepEqual(ids('2026-04-01T10:00:00.000Z'), ['b', 'c']);
  assert.deepEqual(ids('2026-04-01T10:00:00.001Z'), ['c']);
  assert.deepEqual(ids('2036-01-01T00:00:00.000Z'), ['c']);
});

test('a search keeps the items with these letters in the title, in their order', () => {
  const items = ['Oat milk', 'Bread', 'Milk (50%)', '우유 사기'].reduce((all, title, n) => add(all, { title }, made(String(n))), []);
  const found = (q) => search(items, q).map((i) => i.title);
  assert.deepEqual(found('milk'), ['Oat milk', 'Milk (50%)']);
  assert.deepEqual(found('  BREAD '), ['Bread']);
  assert.deepEqual(found('유 사'), ['우유 사기']);
  assert.deepEqual(found('(50%)'), ['Milk (50%)']);
  assert.deepEqual(found('.*'), []);
});

test('a search for nothing gives the whole list', () => {
  for (const q of ['', '   ', undefined, null, 7]) assert.deepEqual(search(two, q), two);
});

const tag = (items, id, ...tags) => tags.reduce((all, t) => change(all, id, { tag: t }), items);

test('tags are put on one at a time, in their order, and the rest stays as it is', () => {
  const dated = change(two, 'b', { due: '2026-12-31', done: true });
  assert.deepEqual(tag(dated, 'b', '  Work ', '우리 집'), [dated[0], { ...dated[1], tags: ['Work', '우리 집'] }]);
  assert.equal('tags' in dated[1], false);
  assert.deepEqual(change(tag(two, 'a', 'work'), 'a', { title: 'Oat milk' })[0], { ...two[0], title: 'Oat milk', tags: ['work'] });
});

test('one tag is taken off, whatever its case, and with the last one the key goes', () => {
  const items = tag(two, 'a', 'Work', 'home', 'shop');
  assert.deepEqual(change(items, 'a', { untag: ' HOME ' })[0].tags, ['Work', 'shop']);
  assert.deepEqual(change(tag(two, 'a', 'Work'), 'a', { untag: 'work' }), two);
  for (const untag of ['wor', 'other', '', 'x'.repeat(LONGEST_TAG + 1), null, 7]) {
    assert.deepEqual(change(items, 'a', { untag }), items);
    assert.deepEqual(change(two, 'a', { untag }), two);
  }
});

test('an empty or too long tag, or one that is not text, is refused', () => {
  for (const wrong of ['', '   ', null, 7, false, ['work'], {}]) assert.throws(() => tag(two, 'a', wrong), { constructor: ListError, status: 400, message: 'Write something first.' }, String(wrong));
  assert.throws(() => tag(two, 'a', 'x'.repeat(LONGEST_TAG + 1)), { constructor: ListError, status: 400, message: 'Keep it to 30 characters.' });
  assert.deepEqual(tag(two, 'a', ` ${'x'.repeat(LONGEST_TAG)} `)[0].tags, ['x'.repeat(LONGEST_TAG)]);
});

test('a tag that differs only in case is the same one, also when there is no room for another', () => {
  assert.deepEqual(tag(two, 'a', 'Work', 'work', 'WORK ')[0].tags, ['Work']);
  const full = tag(two, 'a', ...Array.from({ length: MOST_TAGS }, (_, n) => `Tag ${n}`));
  assert.equal(full[0].tags.length, 10);
  assert.deepEqual(tag(full, 'a', 'tag 3'), full);
  assert.throws(() => tag(full, 'a', 'one more'), { constructor: ListError, status: 400, message: 'Keep it to 10 tags.' });
});

test('a whole list of tags is not taken', () => {
  const items = tag(two, 'a', 'work');
  assert.deepEqual(change(items, 'a', { tags: ['home'] }), items);
});

test('a deleted item keeps its tags, out of reach for a change until it is restored', () => {
  const items = tag(two, 'a', 'work', 'Home');
  const left = remove(items, 'a', { now: DELETED });
  assert.deepEqual(trash(left).map((i) => i.tags), [['work', 'Home']]);
  for (const input of [{ tag: 'shop' }, { untag: 'work' }]) assert.throws(() => change(left, 'a', input), { constructor: ListError, status: 404, message: 'That item is gone.' });
  const back = restore(left, 'a');
  assert.deepEqual(back, [two[1], items[0]]);
  assert.deepEqual(change(tag(back, 'a', 'shop'), 'a', { untag: 'work' })[1].tags, ['Home', 'shop']);
});

test('the items that have all of the tags are kept, in their order', () => {
  const items = tag(tag(tag(add(two, { title: 'Eggs' }, made('c')), 'c', 'Work', 'home'), 'a', 'work'), 'b', 'workshop');
  const found = (...tags) => tagged(items, tags).map((i) => i.id);
  assert.deepEqual(found(' WORK '), ['a', 'c']);
  assert.deepEqual(found('work', 'Home'), ['c']);
  assert.deepEqual(found('work', ''), ['a', 'c']);
  assert.deepEqual(found('work', 'workshop'), []);
  for (const none of [[], [''], ['  ', '']]) assert.deepEqual(tagged(items, none), items);
});
