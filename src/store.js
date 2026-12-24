import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const TABLE = `CREATE TABLE IF NOT EXISTS items (
  position INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  done INTEGER NOT NULL,
  created TEXT NOT NULL,
  due TEXT
)`;

function connect(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(TABLE);
  return db;
}

/** Keeps the list in one SQLite file, made when it is first needed. A change runs from reading to writing without a pause, so two at the same time do not lose each other */
export function open(file) {
  let opened;
  const database = () => (opened ??= connect(file));
  const all = (db) =>
    db
      .prepare('SELECT id, title, done, created, due FROM items ORDER BY position')
      .all()
      .map(({ id, title, done, created, due }) => ({ id, title, done: done === 1, created, ...(due === null ? {} : { due }) }));
  const write = (db, items) => {
    db.exec('DELETE FROM items');
    const insert = db.prepare('INSERT INTO items (position, id, title, done, created, due) VALUES (?, ?, ?, ?, ?, ?)');
    items.forEach((i, n) => insert.run(n, i.id, i.title, i.done ? 1 : 0, i.created, i.due ?? null));
  };
  return {
    read: async () => all(database()),
    async update(change) {
      const db = database();
      // Takes the lock before reading, so that another process cannot write in between
      db.exec('BEGIN IMMEDIATE');
      try {
        const items = change(all(db));
        write(db, items);
        db.exec('COMMIT');
        return items;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
