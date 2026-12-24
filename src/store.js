import { mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const TABLE = `CREATE TABLE IF NOT EXISTS items (
  position INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  done INTEGER NOT NULL,
  created TEXT NOT NULL,
  due TEXT,
  tags TEXT,
  repeat TEXT,
  repeatDay INTEGER,
  repeated INTEGER,
  deleted TEXT,
  note TEXT
)`;

// SQLite text is UTF-8, which has no place for half of a surrogate pair. A title or a note with one is kept as its UTF-16 bytes
const kept = (value) => (value.isWellFormed() ? value : Buffer.from(value, 'utf16le'));
// Read as bytes, because node:sqlite in Node 22 ends a text at the first NUL
const text = (type, bytes) => Buffer.from(bytes).toString(type === 'text' ? 'utf8' : 'utf16le');

// Tags are kept as JSON, which escapes a NUL and half of a surrogate pair, so they need no bytes as a title does
const all = (db) =>
  db
    .prepare('SELECT id, typeof(title) AS type, CAST(title AS BLOB) AS bytes, done, created, due, tags, repeat, repeatDay, repeated, deleted, typeof(note) AS noteType, CAST(note AS BLOB) AS noteBytes FROM items ORDER BY position')
    .all()
    .map(({ id, type, bytes, done, created, due, tags, repeat, repeatDay, repeated, deleted, noteType, noteBytes }) => ({
      id,
      title: text(type, bytes),
      done: done === 1,
      created,
      ...(due === null ? {} : { due }),
      ...(tags === null ? {} : { tags: JSON.parse(tags) }),
      ...(repeat === null ? {} : { repeat }),
      ...(repeatDay === null ? {} : { repeatDay }),
      ...(repeated === null ? {} : { repeated: true }),
      ...(deleted === null ? {} : { deleted }),
      ...(noteBytes === null ? {} : { note: text(noteType, noteBytes) }),
    }));

function write(db, items) {
  db.exec('DELETE FROM items');
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due, tags, repeat, repeatDay, repeated, deleted, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  items.forEach((i, n) => {
    const tags = i.tags?.length ? JSON.stringify(i.tags) : null;
    insert.run(n, i.id, kept(i.title), i.done ? 1 : 0, i.created, i.due ?? null, tags, i.repeat ?? null, i.repeatDay ?? null, i.repeated ? 1 : null, i.deleted ?? null, i.note ? kept(i.note) : null);
  });
}

/** All of the work is kept, or nothing of it */
function transaction(db, work) {
  // Takes the lock before reading, so that another process cannot write in between
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** The items of the JSON file used before SQLite, or undefined when there is none */
function before(file) {
  // The database itself may have this name
  if (basename(file) === 'items.json') return undefined;
  try {
    // Fatal: reading it as 'utf8' would turn broken bytes into U+FFFD without an error, and the takeover happens only once
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(join(dirname(file), 'items.json'))));
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    throw e;
  }
}

/** Takes over the old items once. SQLite's user_version, a number that is free for the app, turns 1 together with them: looking at the ids would bring back what was deleted since */
function takeOver(db, file) {
  if (db.prepare('PRAGMA user_version').get().user_version !== 0) return;
  const old = before(file);
  if (old === undefined) return;
  write(db, old.concat(all(db)));
  db.exec('PRAGMA user_version = 1');
}

/** Gives a table made before there were tags, repeats, a trash or notes a place for them, which CREATE TABLE IF NOT EXISTS does not */
function addColumns(db) {
  const there = db.prepare('PRAGMA table_info(items)').all().map(({ name }) => name);
  for (const [name, type] of [['tags', 'TEXT'], ['repeat', 'TEXT'], ['repeatDay', 'INTEGER'], ['repeated', 'INTEGER'], ['deleted', 'TEXT'], ['note', 'TEXT']]) {
    if (!there.includes(name)) db.exec(`ALTER TABLE items ADD COLUMN ${name} ${type}`);
  }
}

function connect(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec(TABLE);
    transaction(db, () => {
      addColumns(db);
      takeOver(db, file);
    });
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/** Keeps the list in one SQLite file, made when it is missing. A change runs from reading to writing without a pause, so two at the same time do not lose each other */
export function open(file) {
  const db = connect(file);
  return {
    read: async () => all(db),
    update: async (change) =>
      transaction(db, () => {
        const items = change(all(db));
        write(db, items);
        return items;
      }),
  };
}
