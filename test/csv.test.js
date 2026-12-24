import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromCsv, toCsv } from '../src/csv.js';
import { ListError } from '../src/list.js';

const HEADER = 'id,title,done,created,due,tags,repeat,repeatDay,repeated';
const CREATED = '2026-01-02T03:04:05.000Z';
const FULL = { id: 'a', title: 'Rent', done: true, created: CREATED, due: '2026-02-28', tags: ['home', 'a,b'], repeat: 'monthly', repeatDay: 31, repeated: true };
const PLAIN = { id: 'b', title: 'Milk', done: false, created: CREATED };

test('the CSV starts with a BOM and the column names, then has one line for each item in order', () => {
  assert.equal(
    toCsv([FULL, PLAIN]),
    `\uFEFF${HEADER}\r\na,Rent,true,${CREATED},2026-02-28,"[""home"",""a,b""]",monthly,31,true\r\nb,Milk,false,${CREATED},,,,,\r\n`,
  );
  assert.equal(toCsv([]), `\uFEFF${HEADER}\r\n`);
});

test('a title with a comma, a quote or a line break is quoted, and nothing else about it changes', () => {
  const written = (title) => toCsv([{ ...PLAIN, title }]).slice(HEADER.length + 5).split(',false,')[0];
  assert.equal(written('a,b'), '"a,b"');
  assert.equal(written('say "hi"'), '"say ""hi"""');
  assert.equal(written('a\nb'), '"a\nb"');
  assert.equal(written('a\r\nb'), '"a\r\nb"');
  assert.equal(written('=1+1'), '=1+1');
});

test('items that are written and read again are the same, in the same order', () => {
  const items = [FULL, PLAIN, { ...FULL, id: 'c', done: false, repeat: 'daily', repeatDay: undefined, repeated: false }, { ...PLAIN, id: '007', due: '2026-12-31' }];
  delete items[2].repeatDay;
  assert.deepEqual(fromCsv(toCsv(items)), items);
  assert.deepEqual(fromCsv(toCsv([])), []);
  assert.deepEqual(fromCsv(toCsv([{ ...PLAIN, tags: [] }])), [PLAIN]);
});

test('any text in a title or a tag comes back as it was', () => {
  const texts = ['a,b', '"', '""', '"all of it"', 'say "hi", twice', 'a\nb', 'a\r\nb', 'ends with\r', '\n', '우유 사기', '👩‍👩‍👧 🥛', '=1+1', ' spaces ', 'true', '7', '["x"]', '\uFEFF'];
  const items = texts.map((text, n) => ({ ...PLAIN, id: `i${n}`, title: text, tags: [text, 'home'] }));
  assert.deepEqual(fromCsv(toCsv(items)), items);
});

// What UTF-8 has no place for, and titles that look like the way it is written
const HALVES = ['우유 \ud83d', '\udc00', 'a\ud800b, "c"\n\u2028', '"\ud83d"', '"\\ud83d"', '"우유 \\ud83d"', JSON.stringify('"\\ud83d"'), '"\\ud83d', '"\\ud83d\ud83d"'];

test('a title with half of a surrogate pair is written so that UTF-8 keeps it, and one that looks like that comes back too', () => {
  const items = HALVES.map((title, n) => ({ ...PLAIN, id: `i${n}`, title, tags: [title] }));
  const text = toCsv(items);
  assert.ok(text.isWellFormed());
  assert.deepEqual(fromCsv(text), items);
});

test('a title is written and read as it is when no half of a surrogate pair is in it', () => {
  for (const title of ['"quoted"', '"a\\nb"', '"\\ud83e\\udd5b"', '"\\ud83d" twice', '\\ud83d', '"\\uD83D"', '[1]', '7', 'null', '🥛']) {
    const cell = `"${title.replaceAll('"', '""')}"`;
    assert.deepEqual(fromCsv(`${HEADER}\n,${cell}\n`), [{ title }]);
    assert.ok([title, cell].includes(toCsv([{ ...PLAIN, title }]).slice(HEADER.length + 5).split(',false,')[0]), title);
  }
});

test('only in a file with just the columns that are written here a title stands for another one', () => {
  const title = '"우유 \\ud83d"';
  const cell = '"""우유 \\ud83d"""';
  assert.deepEqual(fromCsv(`${HEADER}\n,${cell}\n`), [{ title: '우유 \ud83d' }]);
  const names = HEADER.split(',');
  for (const header of [['title'], ['id', 'title'], names.slice(0, -1), [...names, 'notes'], [...names].reverse(), names.map((name) => name.toUpperCase())]) {
    const row = header.map((name) => (name.toLowerCase() === 'title' ? cell : ''));
    assert.deepEqual(fromCsv(`${header}\n${row}\n`), [{ title }], String(header));
  }
});

test('a BOM, the kind of line end and empty lines make no difference', () => {
  const items = [{ title: 'Milk', done: true }, { title: 'Bread', done: false }];
  for (const bom of ['', '\uFEFF']) {
    for (const end of ['\n', '\r\n']) {
      for (const last of ['', end, end + end]) {
        assert.deepEqual(fromCsv(bom + ['title,done', 'Milk,true', '', 'Bread,false'].join(end) + last), items);
      }
    }
  }
});

test('a CSV with only titles gives items with only a title', () => {
  assert.deepEqual(fromCsv('title\nMilk\n"Bread, rye"\n'), [{ title: 'Milk' }, { title: 'Bread, rye' }]);
  assert.deepEqual(fromCsv('title\n'), []);
});

test('column names can be in any order and in any case, and unknown columns are left out', () => {
  assert.deepEqual(fromCsv('Priority, REPEATDAY ,Title,Notes\nhigh,31,Milk,"two, please"\n'), [{ title: 'Milk', repeatDay: 31 }]);
});

test('an empty or missing cell is no value, but the title is always there', () => {
  assert.deepEqual(fromCsv('id,title,done,tags\na,,,\nb\n'), [{ id: 'a', title: '' }, { id: 'b', title: '' }]);
  assert.deepEqual(fromCsv('done,title\ntrue,'), [{ title: '', done: true }]);
  assert.deepEqual(fromCsv('title\n""\n'), [{ title: '' }]);
});

test('true and false are read also as Excel writes them', () => {
  assert.deepEqual(fromCsv('title,done,repeated\nMilk,TRUE,FALSE\n'), [{ title: 'Milk', done: true, repeated: false }]);
});

test('a day of the month is read as a number however it is written, also one that the list refuses', () => {
  for (const [cell, repeatDay] of [['31', 31], ['2.0', 2], ['3.1E+01', 31], ['-1', -1], ['1.5', 1.5]]) {
    assert.deepEqual(fromCsv(`title,repeatDay\nMilk,${cell}\n`), [{ title: 'Milk', repeatDay }]);
  }
});

test('a cell that cannot be read stays text', () => {
  for (const [name, cell] of [['done', 'yes'], ['done', '1'], ['done', 'constructor'], ['repeated', 'no'], ['repeatDay', 'last'], ['repeatDay', '2.'], ['repeatDay', '0x1F'],['tags', 'home'], ['tags', '{}'], ['tags', '7'], ['tags', '[home]']]) {
    assert.deepEqual(fromCsv(`title,${name}\nMilk,${cell}\n`), [{ title: 'Milk', [name]: cell }]);
  }
});

test('a CSV without a title column or with an open quote is refused with the reason', () => {
  const refused = (text, message) =>
    assert.throws(() => fromCsv(text), (e) => e instanceof ListError && e.status === 400 && message.test(e.message));
  for (const text of ['', '\n', 'name,done\nMilk,true\n']) refused(text, /title column/);
  for (const text of ['title\n"Milk\nBread\n', 'title\n"', 'title\n"Milk""\n']) refused(text, /never closed/);
});
