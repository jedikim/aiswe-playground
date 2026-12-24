import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { ListError } from '../src/list.js';
import { open } from '../src/store.js';

const milk = { id: 'b', title: 'Milk', done: false, created: '2026-01-02T03:04:05.000Z' };
const bread = { id: 'a', title: "우유 'n' bread", done: true, created: '2026-01-01T03:04:05.000Z', due: '2026-12-31' };
const eggs = { id: 'c', title: 'Eggs', done: false, created: '2026-01-03T03:04:05.000Z' };

let folder;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'playground-'));
});
after(() => rm(folder, { recursive: true }));

test('a new store is empty', async () => {
  assert.deepEqual(await open(join(folder, 'new.db')).read(), []);
});

test('the list is the same after opening the file again, in the same order', async () => {
  const file = join(folder, 'again.db');
  assert.deepEqual(await open(file).update(() => [milk, bread]), [milk, bread]);
  // Strict: a due date that is null or undefined is not the same as none
  assert.deepEqual(await open(file).read(), [milk, bread]);

  await open(file).update((items) => [...items.slice(1), eggs]);
  assert.deepEqual(await open(file).read(), [bread, eggs]);
});

test('the time an item was deleted is kept as it was written, and an item without one has none', async () => {
  const file = join(folder, 'deleted.db');
  const items = [{ ...bread, deleted: '2026-12-24T01:02:03.000Z' }, milk, { ...eggs, deleted: '2026-12-23T01:02:03.000Z' }];
  await open(file).update(() => items);
  assert.deepEqual(await open(file).read(), items);
});

test('a database from before the time of deletion was kept opens with all its items, and can keep it from then on', async () => {
  const file = join(folder, 'undeleted.db');
  const items = [milk, bread, { ...eggs, due: '2027-01-01' }];
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, done INTEGER NOT NULL, created TEXT NOT NULL, due TEXT)');
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due) VALUES (?, ?, ?, ?, ?, ?)');
  items.forEach((i, n) => insert.run(n, i.id, i.title, i.done ? 1 : 0, i.created, i.due ?? null));
  db.close();
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), items, time);

  const changed = [milk, { ...bread, deleted: '2026-12-24T01:02:03.000Z' }, items[2]];
  await open(file).update(() => changed);
  assert.deepEqual(await open(file).read(), changed);
});

test('a title comes back exactly as it was, also with half of a surrogate pair', async () => {
  const file = join(folder, 'titles.db');
  const items = ['a\ud800b', '\udc00', '우유 \ud83d', '🥛', 'a\0b'].map((title, n) => ({ ...milk, id: `item-${n}`, title }));
  await open(file).update(() => items);
  assert.deepEqual(await open(file).read(), items);
  // Read and written once more, as every change does with the whole list
  await open(file).update((all) => [...all, eggs]);
  assert.deepEqual(await open(file).read(), [...items, eggs]);
});

test('a note comes back exactly as it was, and an item without one has none', async () => {
  const file = join(folder, 'notes.db');
  const notes = ['  one\n\n two\r\n', `"a", 'b' \\n`, '우유 🥛', 'a\0b\0', 'a\ud800b', '\udc00', '우유 \ud83d\0\n'];
  const items = [bread, ...notes.map((note, n) => ({ ...milk, id: `item-${n}`, note }))];
  await open(file).update(() => items);
  assert.deepEqual(await open(file).read(), items);
  // Read and written once more, as every change does with the whole list
  await open(file).update((all) => [...all, eggs]);
  assert.deepEqual(await open(file).read(), [...items, eggs]);

  const { note, ...without } = items[1];
  await open(file).update(() => [without]);
  assert.deepEqual(await open(file).read(), [without]);
});

test('a database from before there were notes keeps its items, and they can have one', async () => {
  const file = join(folder, 'unnoted.db');
  const items = [
    { ...bread, tags: ['shop', '장보기'], repeat: 'monthly', repeatDay: 31, repeated: true },
    milk,
    { ...eggs, deleted: '2026-12-24T01:02:03.000Z' },
  ];
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, done INTEGER NOT NULL, created TEXT NOT NULL, due TEXT, tags TEXT, repeat TEXT, repeatDay INTEGER, repeated INTEGER, deleted TEXT)');
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due, tags, repeat, repeatDay, repeated, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  items.forEach((i, n) => insert.run(n, i.id, i.title, i.done ? 1 : 0, i.created, i.due ?? null, i.tags ? JSON.stringify(i.tags) : null, i.repeat ?? null, i.repeatDay ?? null, i.repeated ? 1 : null, i.deleted ?? null));
  db.close();
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), items, time);

  const changed = [{ ...items[0], note: 'one\n\ntwo' }, milk, { ...items[2], note: '메모' }];
  await open(file).update(() => changed);
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), changed, time);
});

test('titles that another program put into the database come back as they are, also after a change', async () => {
  const file = join(folder, 'direct.db');
  const items = ['Milk', '우유 🥛', 'a\0b', 'a\ud800b'].map((title, n) => ({ ...milk, id: `item-${n}`, title }));
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, done INTEGER NOT NULL, created TEXT NOT NULL, due TEXT)');
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created) VALUES (?, ?, ?, 0, ?)');
  items.forEach((i, n) => insert.run(n, i.id, i.title.isWellFormed() ? i.title : Buffer.from(i.title, 'utf16le'), i.created));
  const kept = () => db.prepare('SELECT typeof(title) AS type, hex(title) AS bytes FROM items ORDER BY position').all().map(({ type, bytes }) => `${type} ${bytes}`);
  const before = kept();
  assert.deepEqual(before.slice(2), ['text 610062', 'blob 610000D86200']);
  assert.deepEqual(await open(file).read(), items);

  await open(file).update((all) => [...all, eggs]);
  assert.deepEqual(await open(file).read(), [...items, eggs]);
  assert.deepEqual(kept().slice(0, -1), before);
  db.close();
});

test('the file is a SQLite database, in a folder that is made when it is missing', async () => {
  const file = join(folder, 'not', 'there', 'items.db');
  await open(file).update(() => [milk]);
  const db = new DatabaseSync(file, { readOnly: true });
  assert.equal(db.prepare('SELECT title FROM items').get().title, 'Milk');
  db.close();
});

test('changes at the same moment are all kept, in their order', async () => {
  const file = join(folder, 'moment.db');
  const store = open(file);
  const ids = Array.from({ length: 20 }, (_, n) => `item-${n}`);
  await Promise.all(ids.map((id) => store.update((items) => [...items, { ...milk, id }])));
  assert.deepEqual((await open(file).read()).map((i) => i.id), ids);
});

test('a change that is refused or cannot be written leaves the list as it was, and the next one works', async () => {
  const file = join(folder, 'refused.db');
  const store = open(file);
  await store.update(() => [milk, bread]);
  const refused = new ListError(400, 'No.');
  await assert.rejects(store.update(() => { throw refused; }), refused);
  await assert.rejects(store.update(() => [eggs, eggs]), /UNIQUE/);
  assert.deepEqual(await open(file).read(), [milk, bread]);
  await store.update((items) => [...items, eggs]);
  assert.deepEqual(await open(file).read(), [milk, bread, eggs]);
});

test('tags come back as they were, in their order, and an item without any has no tags', async () => {
  const file = join(folder, 'tags.db');
  const items = [{ ...milk, tags: ['shop', 'Home', 'a'] }, eggs, { ...bread, tags: ['shop'] }];
  await open(file).update(() => items);
  assert.deepEqual(await open(file).read(), items);

  await open(file).update(() => [{ ...milk, tags: [] }]);
  assert.deepEqual(await open(file).read(), [milk]);
});

test('a tag that was taken off does not come back', async () => {
  const file = join(folder, 'untagged.db');
  await open(file).update(() => [{ ...milk, tags: ['shop', 'home', 'soon'] }, { ...bread, tags: ['shop'] }]);
  const fewer = [{ ...milk, tags: ['shop', 'soon'] }, bread];
  await open(file).update(() => fewer);
  assert.deepEqual(await open(file).read(), fewer);
});

test('a tag comes back exactly as it was, also with a NUL or half of a surrogate pair', async () => {
  const file = join(folder, 'letters.db');
  const items = [{ ...milk, tags: ['Shop', 'shop', '장보기', 'two  words', ' "a", \\b ', '🥛', 'a\0b', 'a\ud800b', '\udc00', '우유 \ud83d'] }];
  await open(file).update(() => items);
  assert.deepEqual(await open(file).read(), items);
  // Read and written once more, as every change does with the whole list
  await open(file).update((all) => [...all, eggs]);
  assert.deepEqual(await open(file).read(), [...items, eggs]);
});

test('a change that is refused or cannot be written leaves the tags as they were', async () => {
  const file = join(folder, 'refused-tags.db');
  const store = open(file);
  const items = [{ ...milk, tags: ['shop', 'home'] }, bread];
  await store.update(() => items);
  const refused = new ListError(400, 'No.');
  await assert.rejects(store.update(() => { throw refused; }), refused);
  // The first item can be written, with its other tags, and the last one cannot
  await assert.rejects(store.update(() => [{ ...milk, tags: ['other'] }, { ...bread, tags: ['new'] }, bread]), /UNIQUE/);
  assert.deepEqual(await store.read(), items);
  assert.deepEqual(await open(file).read(), items);
});

test('repeats come back as they were, and an item without any has none of their keys', async () => {
  const file = join(folder, 'repeats.db');
  const items = [
    { ...bread, id: 'daily', repeat: 'daily', repeated: true },
    { ...bread, id: 'weekly', repeat: 'weekly', tags: ['shop'] },
    { ...bread, id: 'first', repeat: 'monthly', repeatDay: 1 },
    { ...bread, id: 'last', repeat: 'monthly', repeatDay: 31, repeated: true },
    bread,
    milk,
  ];
  await open(file).update(() => items);
  assert.deepEqual(await open(file).read(), items);
  // Read and written once more, as every change does with the whole list
  await open(file).update((all) => [...all, eggs]);
  assert.deepEqual(await open(file).read(), [...items, eggs]);

  await open(file).update(() => [{ ...milk, repeated: false }]);
  assert.deepEqual(await open(file).read(), [milk]);
});

test('a repeat that was turned off does not come back', async () => {
  const file = join(folder, 'unrepeated.db');
  await open(file).update(() => [{ ...bread, repeat: 'monthly', repeatDay: 31 }, { ...bread, id: 'd', repeat: 'daily' }]);
  const fewer = [bread, { ...bread, id: 'd', repeat: 'daily' }];
  await open(file).update(() => fewer);
  assert.deepEqual(await open(file).read(), fewer);
});

test('a change that is refused or cannot be written leaves the repeats as they were', async () => {
  const file = join(folder, 'refused-repeats.db');
  const store = open(file);
  const items = [{ ...bread, repeat: 'monthly', repeatDay: 31, repeated: true }, milk];
  await store.update(() => items);
  const refused = new ListError(400, 'No.');
  await assert.rejects(store.update(() => { throw refused; }), refused);
  // The first item can be written, with its other repeat, and the last one cannot
  await assert.rejects(store.update(() => [{ ...bread, repeat: 'daily' }, { ...milk, repeat: 'weekly' }, milk]), /UNIQUE/);
  assert.deepEqual(await store.read(), items);
  assert.deepEqual(await open(file).read(), items);
});

/** Makes the database the way it was made before there were tags */
function untagged(file, items, version) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS items (
  position INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  done INTEGER NOT NULL,
  created TEXT NOT NULL,
  due TEXT
)`);
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due) VALUES (?, ?, ?, ?, ?, ?)');
  items.forEach((i, n) => insert.run(n, i.id, i.title, i.done ? 1 : 0, i.created, i.due ?? null));
  db.exec(`PRAGMA user_version = ${version}`);
  db.close();
}

test('a database from before there were tags keeps its items, and they can be tagged', async () => {
  // Its items.json was taken over then, and the eggs in it were deleted since
  const { file } = await used([milk, bread, eggs]);
  untagged(file, [milk, bread], 1);
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), [milk, bread], time);

  const tagged = [milk, { ...bread, tags: ['shop', '장보기'] }];
  await open(file).update(() => tagged);
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), tagged, time);
});

test('an old items.json is also taken over into a database from before there were tags', async () => {
  const { file } = await used([milk, bread]);
  untagged(file, [eggs], 0);
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), [milk, bread, eggs], time);
});

test('a database that has tags but is from before there was a trash keeps both, and can keep the time of deletion next to the tags', async () => {
  const file = join(folder, 'tagged-undeleted.db');
  const items = [{ ...milk, tags: ['shop', 'Home'] }, bread, { ...eggs, tags: ['장보기'] }];
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, done INTEGER NOT NULL, created TEXT NOT NULL, due TEXT, tags TEXT)');
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due, tags) VALUES (?, ?, ?, ?, ?, ?, ?)');
  items.forEach((i, n) => insert.run(n, i.id, i.title, i.done ? 1 : 0, i.created, i.due ?? null, i.tags ? JSON.stringify(i.tags) : null));
  db.close();
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), items, time);

  const changed = [{ ...items[0], deleted: '2026-12-24T01:02:03.000Z' }, { ...bread, deleted: '2026-12-23T01:02:03.000Z' }, items[2]];
  await open(file).update(() => changed);
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), changed, time);
});

test('a database that has tags and repeats but is from before there was a trash keeps them, and can keep the time of deletion next to them', async () => {
  const file = join(folder, 'repeated-undeleted.db');
  const items = [
    { ...bread, tags: ['shop', 'Home'], repeat: 'monthly', repeatDay: 31, repeated: true },
    milk,
    { ...eggs, due: '2027-01-01', tags: ['장보기'], repeat: 'weekly' },
  ];
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, done INTEGER NOT NULL, created TEXT NOT NULL, due TEXT, tags TEXT, repeat TEXT, repeatDay INTEGER, repeated INTEGER)');
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due, tags, repeat, repeatDay, repeated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  items.forEach((i, n) => insert.run(n, i.id, i.title, i.done ? 1 : 0, i.created, i.due ?? null, i.tags ? JSON.stringify(i.tags) : null, i.repeat ?? null, i.repeatDay ?? null, i.repeated ? 1 : null));
  db.close();
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), items, time);

  const changed = [{ ...items[0], deleted: '2026-12-24T01:02:03.000Z' }, milk, { ...items[2], deleted: '2026-12-23T01:02:03.000Z' }];
  await open(file).update(() => changed);
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), changed, time);
});

/** Makes the database the way it was made when there were tags and no repeats */
function unrepeated(file, items, version) {
  untagged(file, items, version);
  const db = new DatabaseSync(file);
  db.exec('ALTER TABLE items ADD COLUMN tags TEXT');
  const update = db.prepare('UPDATE items SET tags = ? WHERE id = ?');
  for (const i of items) if (i.tags) update.run(JSON.stringify(i.tags), i.id);
  db.close();
}

for (const [name, make, old] of [
  ['tags', untagged, [milk, bread, eggs]],
  ['repeats', unrepeated, [milk, { ...bread, tags: ['shop', '장보기'] }, eggs]],
]) {
  test(`a database from before there were ${name} keeps its items, and they can repeat`, async () => {
    const file = join(folder, `before-${name}.db`);
    make(file, old, 1);
    for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), old, time);

    const repeating = [milk, { ...old[1], repeat: 'monthly', repeatDay: 31, repeated: true }, eggs];
    await open(file).update(() => repeating);
    for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), repeating, time);
  });
}

test('an old items.json is also taken over into a database from before there were repeats', async () => {
  const { file } = await used([milk, bread]);
  unrepeated(file, [{ ...eggs, tags: ['shop'] }], 0);
  for (const time of ['first', 'second']) assert.deepEqual(await open(file).read(), [milk, bread, { ...eggs, tags: ['shop'] }], time);
});

/** A folder of its own with the JSON file used before SQLite, written the way it was then */
async function used(items) {
  const own = await mkdtemp(join(folder, 'used-'));
  const old = join(own, 'items.json');
  await writeFile(old, typeof items === 'string' ? items : JSON.stringify(items, null, 2));
  return { old, file: join(own, 'items.db') };
}

test('an old items.json is taken over once, in its order, and stays as it is', async () => {
  const items = [milk, bread, { ...eggs, title: 'half \ud83d' }];
  const { old, file } = await used(items);
  const text = await readFile(old, 'utf8');
  for (const time of ['first', 'second', 'third']) assert.deepEqual(await open(file).read(), items, time);
  assert.equal(await readFile(old, 'utf8'), text);
});

test('what was deleted or changed after the takeover does not come back', async () => {
  const { file } = await used([milk, bread, eggs]);
  const changed = { ...milk, title: 'Oat milk', done: true, due: '2027-01-01' };
  const { due, ...undated } = bread;
  await open(file).update(() => [changed, undated]);
  assert.deepEqual(await open(file).read(), [changed, undated]);
  // Also when nothing is left
  await open(file).update(() => []);
  assert.deepEqual(await open(file).read(), []);
});

test('an items.json that cannot be taken over is an error every time, until it is repaired', async () => {
  const { id, ...nameless } = eggs;
  // Not JSON, empty, not a list, and a list that breaks off after two good items
  for (const broken of ['[{"id": "b", ', '', 'null', '{}', JSON.stringify([milk, bread, nameless])]) {
    const { old, file } = await used(broken);
    assert.throws(() => open(file), undefined, broken);
    assert.throws(() => open(file), undefined, broken);
    const db = new DatabaseSync(file);
    assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n, 0, broken);
    db.close();
    await writeFile(old, JSON.stringify([milk, bread, eggs]));
    assert.deepEqual(await open(file).read(), [milk, bread, eggs], broken);
  }
});

test('an items.json with bytes that are not UTF-8 is an error, not a title with other letters', async () => {
  const items = [bread, { ...milk, title: 'abc' }];
  const { old, file } = await used(items);
  const good = await readFile(old);
  const broken = Buffer.from(good);
  broken[broken.indexOf('abc') + 1] = 0xff;
  await writeFile(old, broken);
  assert.throws(() => open(file), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
  assert.throws(() => open(file), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
  assert.deepEqual(await readFile(old), broken);
  await writeFile(old, good);
  assert.deepEqual(await open(file).read(), items);
});

test('items that are already in the database stay, after the old ones', async () => {
  const { old, file } = await used([milk, bread]);
  await rm(old);
  await open(file).update(() => [eggs]);
  await writeFile(old, JSON.stringify([milk, bread]));
  assert.deepEqual(await open(file).read(), [milk, bread, eggs]);
  assert.deepEqual(await open(file).read(), [milk, bread, eggs]);
});

test('a database that is itself named items.json is not taken for the old file', async () => {
  const file = join(await mkdtemp(join(folder, 'named-')), 'items.json');
  await open(file).update(() => [milk]);
  assert.deepEqual(await open(file).read(), [milk]);
});
