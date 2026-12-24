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
  deleted TEXT
)`;

// SQLite text is UTF-8, which has no place for half of a surrogate pair. A title with one is kept as its UTF-16 bytes
const kept = (title) => (title.isWellFormed() ? title : Buffer.from(title, 'utf16le'));
// Read as bytes, because node:sqlite in Node 22 ends a text at the first NUL
const text = (type, bytes) => Buffer.from(bytes).toString(type === 'text' ? 'utf8' : 'utf16le');

// Tags are kept as JSON, which escapes a NUL and half of a surrogate pair, so they need no bytes as a title does
const all = (db) =>
  db
    .prepare('SELECT id, typeof(title) AS type, CAST(title AS BLOB) AS bytes, done, created, due, tags, deleted FROM items ORDER BY position')
    .all()
    .map(({ id, type, bytes, done, created, due, tags, deleted }) => ({
      id,
      title: text(type, bytes),
      done: done === 1,
      created,
      ...(due === null ? {} : { due }),
      ...(tags === null ? {} : { tags: JSON.parse(tags) }),
      ...(deleted === null ? {} : { deleted }),
    }));

function write(db, items) {
  db.exec('DELETE FROM items');
  const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due, tags, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  items.forEach((i, n) => insert.run(n, i.id, kept(i.title), i.done ? 1 : 0, i.created, i.due ?? null, i.tags?.length ? JSON.stringify(i.tags) : null, i.deleted ?? null));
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

/** A table made before there was a trash has no column for the time of deletion */
function addDeleted(db) {
  if (db.prepare('PRAGMA table_info(items)').all().some(({ name }) => name === 'deleted')) return;
  db.exec('ALTER TABLE items ADD COLUMN deleted TEXT');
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

/** Gives a table made before there were tags a place for them, which CREATE TABLE IF NOT EXISTS does not */
function addTags(db) {
  if (db.prepare('PRAGMA table_info(items)').all().some(({ name }) => name === 'tags')) return;
  db.exec('ALTER TABLE items ADD COLUMN tags TEXT');
}

function connect(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec(TABLE);
    transaction(db, () => {
      addTags(db);
      addDeleted(db);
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
