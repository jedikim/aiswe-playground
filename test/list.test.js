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

/** One item that is due on this day and repeats, and what finishing the last item of a list gives */
const repeating = (due, repeat) => change(add([], { title: 'Rent' }, made('0')), '0', { due, repeat });
const finish = (items, today) => change(items, items.at(-1).id, { done: true, today }, { id: String(items.length), now: `${today}T20:00:00.000Z` });

test('an item with a due date can repeat, and no longer', () => {
  const [plain] = change(two, 'b', { due: '2026-01-31' }).slice(1);
  const dated = [two[0], plain];
  for (const repeat of ['daily', 'weekly']) {
    const items = change(dated, 'b', { repeat });
    assert.deepEqual(items, [two[0], { ...plain, repeat }]);
    assert.deepEqual(change(items, 'b', { repeat: null }), dated);
  }
  const monthly = change(dated, 'b', { repeat: 'monthly' });
  assert.deepEqual(monthly, [two[0], { ...plain, repeat: 'monthly', repeatDay: 31 }]);
  assert.deepEqual(change(monthly, 'b', { repeat: 'weekly' }), [two[0], { ...plain, repeat: 'weekly' }]);
  assert.deepEqual(change(monthly, 'b', { repeat: null }), dated);
  assert.deepEqual(change(dated, 'b', { repeat: null }), dated);
  assert.deepEqual(change(two, 'b', { repeat: null }), two);
  assert.deepEqual(change(two, 'b', { due: '2026-01-31', repeat: 'monthly' }), monthly);
});

test('an item repeats only with a due date, and only in one of the three ways', () => {
  const dated = repeating('2026-01-31', 'monthly');
  const before = structuredClone(dated);
  const first = { constructor: ListError, status: 400, message: 'Set a due date first.' };
  for (const repeat of ['daily', 'weekly', 'monthly']) {
    assert.throws(() => change(two, 'a', { repeat }), first);
    assert.throws(() => change(dated, '0', { due: null, repeat }), first);
  }
  for (const repeat of ['yearly', 'Daily', '', 0, 7, false, true, ['daily'], {}]) {
    assert.throws(() => change(dated, '0', { repeat }), { constructor: ListError, status: 400, message: 'Repeat it daily, weekly or monthly.' }, String(repeat));
  }
  assert.deepEqual(dated, before);
});

test('without its due date an item no longer repeats', () => {
  for (const repeat of ['daily', 'weekly', 'monthly']) {
    const items = change(repeating('2026-01-31', repeat), '0', { due: null });
    assert.deepEqual(items, [{ id: '0', title: 'Rent', done: false, created: made('0').now }]);
    assert.deepEqual(change(items, '0', { due: '2026-03-01' }), [{ ...items[0], due: '2026-03-01' }]);
  }
});

test('finishing an item that repeats leaves it and adds the next one at the end', () => {
  const items = tag([...repeating('2026-01-31', 'monthly'), ...two], '0', 'home', 'Money');
  const after = change(items, '0', { done: true, today: '2026-01-31' }, { id: 'new', now: '2026-01-31T09:00:00.000Z' });
  assert.deepEqual(after, [
    { ...items[0], done: true, repeated: true },
    ...two,
    { id: 'new', title: 'Rent', done: false, created: '2026-01-31T09:00:00.000Z', due: '2026-02-28', tags: ['home', 'Money'], repeat: 'monthly', repeatDay: 31 },
  ]);
});

test('the next due date is the first one after today, whole steps from the last', () => {
  for (const [repeat, due, today, next] of [
    ['daily', '2026-03-10', '2026-03-10', '2026-03-11'],
    ['daily', '2026-03-10', '2026-03-01', '2026-03-11'],
    ['daily', '2026-03-10', '2026-03-15', '2026-03-16'],
    ['daily', '2026-12-31', '2026-12-31', '2027-01-01'],
    ['daily', '2028-02-28', '2028-02-28', '2028-02-29'],
    ['weekly', '2026-03-10', '2026-03-10', '2026-03-17'],
    ['weekly', '2026-03-10', '2026-02-01', '2026-03-17'],
    ['weekly', '2026-03-10', '2026-03-16', '2026-03-17'],
    ['weekly', '2026-03-10', '2026-03-17', '2026-03-24'],
    ['weekly', '2026-12-29', '2026-12-29', '2027-01-05'],
    ['monthly', '2026-03-10', '2026-03-10', '2026-04-10'],
    ['monthly', '2026-03-10', '2026-01-01', '2026-04-10'],
    ['monthly', '2026-03-10', '2026-06-09', '2026-06-10'],
    ['monthly', '2026-03-10', '2026-06-10', '2026-07-10'],
    ['monthly', '2026-01-31', '2026-02-28', '2026-03-31'],
    ['monthly', '2026-12-15', '2026-12-15', '2027-01-15'],
    ['monthly', '0026-01-31', '2026-03-05', '2026-03-31'],
  ]) {
    const items = finish(repeating(due, repeat), today);
    assert.deepEqual(items.slice(1).map((i) => i.due), [next], `${repeat} from ${due}, finished on ${today}`);
  }
});

test('the next due date is the same in every time zone of the server', (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  for (const [there, offset] of [['America/Los_Angeles', 480], ['UTC', 0], ['Pacific/Kiritimati', -840]]) {
    process.env.TZ = there;
    assert.equal(new Date('2026-01-31').getTimezoneOffset(), offset);
    // The clocks change in Los Angeles on March 8
    for (const [repeat, due, next] of [['daily', '2026-03-07', '2026-03-08'], ['daily', '2026-03-08', '2026-03-09'], ['weekly', '2026-03-05', '2026-03-12'], ['monthly', '2026-01-31', '2026-02-28'], ['monthly', '2026-03-01', '2026-04-01']]) {
      assert.equal(finish(repeating(due, repeat), due)[1].due, next, `${repeat} from ${due} in ${there}`);
    }
  }
});

test('monthly keeps to the day it was set for, or the last day of a month without it', () => {
  const dues = (due, times) => {
    let items = repeating(due, 'monthly');
    for (let n = 0; n < times; n++) items = finish(items, items.at(-1).due);
    return items.map((i) => i.due);
  };
  assert.deepEqual(dues('2026-01-31', 3), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(dues('2028-01-31', 3), ['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30']);
  assert.deepEqual(dues('2026-11-30', 4), ['2026-11-30', '2026-12-30', '2027-01-30', '2027-02-28', '2027-03-30']);
});

test('another due date sets another day of the month, the same one does not', () => {
  const february = finish(repeating('2026-01-31', 'monthly'), '2026-01-31');
  assert.equal(change(february, '1', { due: '2026-02-28', title: 'Rent and gas' })[1].repeatDay, 31);
  const moved = change(february, '1', { due: '2026-02-15' });
  assert.equal(moved[1].repeatDay, 15);
  assert.equal(finish(moved, '2026-02-15').at(-1).due, '2026-03-15');
  assert.equal('repeatDay' in change(repeating('2026-01-31', 'daily'), '0', { due: '2026-02-15' })[0], false);
});

test('an item that repeats is not finished without the real date of today', () => {
  const items = repeating('2026-01-31', 'daily');
  const before = structuredClone(items);
  for (const today of [undefined, null, '', '2026-02-30', '2026-2-1', '2026-02-01T00:00', 'today', 7, ['2026-02-01']]) {
    assert.throws(() => finish(items, today), { constructor: ListError, status: 400, message: 'Pick a real date.' }, String(today));
  }
  // There is no way to write the day after this one
  assert.throws(() => finish(items, '9999-12-31'), { constructor: ListError, status: 400 });
  assert.deepEqual(items, before);
});

test('an item makes the next one only once', () => {
  const today = '2026-01-31';
  const again = { id: 'again', now: '' };
  const items = finish(repeating(today, 'daily'), today);
  assert.deepEqual(change(items, '0', { done: true, today }, again), items);
  const open = change(items, '0', { done: false });
  assert.equal(open.length, 2);
  assert.throws(() => change(open, '0', { done: true }, again), { constructor: ListError, status: 400 });
  assert.deepEqual(change(open, '0', { done: true, today }, again), items);
  const later = change(change(open, '0', { repeat: null }), '0', { repeat: 'weekly' });
  assert.equal(change(later, '0', { done: true, today }, again).length, 2);
});

test('what is sent together with done counts for the next one', () => {
  const items = change(two, 'a', { title: 'Rent', due: '2026-03-10', repeat: 'weekly', tag: 'home', done: true, today: '2026-03-10' }, made('c'));
  assert.deepEqual(items[2], { id: 'c', title: 'Rent', done: false, created: made('c').now, due: '2026-03-17', tags: ['home'], repeat: 'weekly' });
  assert.equal(change(repeating('2026-03-10', 'daily'), '0', { repeat: null, done: true, today: '2026-03-10' }).length, 1);
});

test('nothing is added for an item that does not repeat, that is not finished, or that is deleted', () => {
  const dated = change(two, 'a', { due: '2026-01-31' });
  for (const today of [undefined, '2026-01-31', 'nonsense']) {
    assert.deepEqual(change(dated, 'a', { done: true, today }, made('c')), [{ ...dated[0], done: true }, two[1]]);
  }
  // Finished before it was made to repeat, and ticked once more by somebody who did not see that
  const finished = change(change(dated, 'a', { done: true }), 'a', { repeat: 'daily' });
  assert.deepEqual(change(finished, 'a', { done: true, today: '2026-01-31' }, made('c')), finished);
  const items = repeating('2026-01-31', 'daily');
  assert.deepEqual(change(items, '0', { title: 'Gas', done: false, today: '2026-01-31' }, made('c')), [{ ...items[0], title: 'Gas' }]);
  assert.deepEqual(remove(items, '0', { now: DELETED }), [{ ...items[0], deleted: DELETED }]);
});
