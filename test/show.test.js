import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { open } from '../src/store.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const created = '2026-01-01T03:04:05.000Z';
const items = [
  { id: 'a', title: 'Someday', done: false, created },
  { id: 'b', title: 'Two\nlines \x1b[31m', done: false, created, due: '2026-02-01' },
  { id: 'c', title: 'Bread', done: true, created, due: '2026-01-15' },
  { id: 'd', title: '우유', done: false, created, due: '2026-01-02' },
  { id: 'e', title: 'Thrown away', done: false, created, due: '2026-01-01', deleted: created },
];
const LEFT = '2026-01-02  우유\n2026-02-01  Two lines \ufffd[31m\n            Someday\n';

async function made(t) {
  const folder = await mkdtemp(join(tmpdir(), 'playground-'));
  t.after(() => rm(folder, { recursive: true }));
  return folder;
}

/** Starts the script `list` of package.json, as npm does, and answers with what it printed on stdout. Some versions of Node.js warn on stderr that SQLite is experimental */
async function list(file, args = [], root = ROOT) {
  const { DATA_FILE, ...env } = process.env;
  const [node, script] = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).scripts.list.split(' ');
  assert.equal(node, 'node');
  const child = spawn(process.execPath, [script, ...args], { cwd: root, env: { ...env, ...(file === undefined ? {} : { DATA_FILE: file }) } });
  let out = '';
  let err = '';
  child.stdout.on('data', (part) => (out += part));
  child.stderr.on('data', (part) => (err += part));
  const [code] = await once(child, 'close');
  assert.equal(code, 0, err);
  return out;
}

test('prints what is left, and with --all also what is done', async (t) => {
  const file = join(await made(t), 'items.db');
  await open(file).update(() => items);
  assert.equal(await list(file), LEFT);
  assert.equal(await list(file, ['--all']), '[ ] 2026-01-02  우유\n[x] 2026-01-15  Bread\n[ ] 2026-02-01  Two lines \ufffd[31m\n[ ]             Someday\n');
});

test('works while the app has the file open and is writing, and leaves the file and its folder as they were', async (t) => {
  const folder = await made(t);
  const file = join(folder, 'items.db');
  const store = open(file);
  await store.update(() => items);
  // Would be taken over by open(), because user_version is still 0
  await writeFile(join(folder, 'items.json'), JSON.stringify([{ id: 'old', title: 'Old', done: false, created }]));
  const bytes = await readFile(file);
  const names = await readdir(folder);

  assert.equal(await list(file), LEFT);
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await readdir(folder), names);

  // The lock that every change of the app takes
  const app = new DatabaseSync(file);
  app.exec('BEGIN IMMEDIATE');
  assert.equal(await list(file), LEFT);
  app.exec('ROLLBACK');

  // The lock of the moment in which a change goes into the file: the command waits until it is over
  app.exec('BEGIN EXCLUSIVE');
  setTimeout(() => app.exec('ROLLBACK'), 1000);
  assert.equal(await list(file), LEFT);
  app.close();
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await readdir(folder), names);
});

test('reads a database from before there were tags, repeats and a trash, and does not change it', async (t) => {
  const file = join(await made(t), 'items.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, done INTEGER NOT NULL, created TEXT NOT NULL, due TEXT)');
  db.exec(`INSERT INTO items VALUES (0, 'a', 'Milk', 0, '${created}', NULL), (1, 'b', 'Eggs', 0, '${created}', '2026-01-02')`);
  db.close();
  const bytes = await readFile(file);
  assert.equal(await list(file), '2026-01-02  Eggs\n            Milk\n');
  assert.deepEqual(await readFile(file), bytes);
});

test('without a file it says so, and makes neither the file nor its folder', async (t) => {
  const folder = await made(t);
  for (const file of [join(folder, 'items.db'), join(folder, 'not', 'there', 'items.db')]) {
    assert.equal(await list(file), `There is no list yet: ${file} does not exist.\n`);
    assert.deepEqual(await readdir(folder), []);
  }
  // The path is printed like a title: on one line and without control characters
  assert.equal(await list(join(folder, 'missing\nfile\x1b[31m')), `There is no list yet: ${join(folder, 'missing file\ufffd[31m')} does not exist.\n`);
  assert.deepEqual(await readdir(folder), []);
});

test('says so when there is nothing to show', async (t) => {
  const folder = await made(t);
  const file = join(folder, 'items.db');
  const store = open(file);
  assert.equal(await list(file), 'Nothing left to do.\n');
  assert.equal(await list(file, ['--all']), 'The list is empty.\n');

  await store.update(() => [items[2], items[4]]);
  assert.equal(await list(file), 'Nothing left to do.\n');
  await store.update(() => [items[4]]);
  assert.equal(await list(file, ['--all']), 'The list is empty.\n');

  const empty = join(folder, 'empty.db');
  await writeFile(empty, '');
  assert.equal(await list(empty), 'Nothing left to do.\n');
  assert.equal((await readFile(empty)).length, 0);
});

test('without DATA_FILE it reads data/items.db next to src', async (t) => {
  // A copy, so that the list of whoever runs the tests is not touched
  const root = await made(t);
  for (const name of ['package.json', 'src', 'public']) await cp(join(ROOT, name), join(root, name), { recursive: true });
  await mkdir(join(root, 'data'));
  await open(join(root, 'data', 'items.db')).update(() => items);
  assert.equal(await list(undefined, [], root), LEFT);
});
