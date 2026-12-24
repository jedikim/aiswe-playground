import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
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

test('a title comes back exactly as it was, also with half of a surrogate pair', async () => {
  const file = join(folder, 'titles.db');
  const items = ['a\ud800b', '\udc00', '우유 \ud83d', '🥛', 'a\0b'].map((title, n) => ({ ...milk, id: `item-${n}`, title }));
  await open(file).update(() => items);
  assert.deepEqual(await open(file).read(), items);
  // Read and written once more, as every change does with the whole list
  await open(file).update((all) => [...all, eggs]);
  assert.deepEqual(await open(file).read(), [...items, eggs]);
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
