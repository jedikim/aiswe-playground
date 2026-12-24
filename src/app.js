import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { fromCsv, toCsv } from './csv.js';
import { createGate } from './gate.js';
import { add, addAll, change, changeAll, expire, listed, ListError, remove, restore, search, tagged, trash, undoAll } from './list.js';
import { open } from './store.js';

const PAGES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
  '/left.js': ['left.js', 'text/javascript; charset=utf-8'],
  '/due.js': ['due.js', 'text/javascript; charset=utf-8'],
  '/search.js': ['search.js', 'text/javascript; charset=utf-8'],
  '/tags.js': ['tags.js', 'text/javascript; charset=utf-8'],
  '/theme.js': ['theme.js', 'text/javascript; charset=utf-8'],
  '/keys.js': ['keys.js', 'text/javascript; charset=utf-8'],
  '/fit.js': ['fit.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
/** The files that GET /api/export makes of the list */
const EXPORTS = {
  json: ['application/json; charset=utf-8', (items) => JSON.stringify(items)],
  csv: ['text/csv; charset=utf-8', toCsv],
};
const LARGEST = 10_000;
/** The largest file for POST /api/import, and the largest body for POST /api/bulk, where the ids of 5,000 items can be 1 MB: 5 MB, in bytes */
const LARGEST_FILE = 5 * 1024 * 1024;
/** How many changes of many items can still be undone. More than one, because each open page has its own */
const MOST_UNDOS = 20;
const COOKIE = 'playground';

function json(text) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object') return value;
  } catch {}
  throw new ListError(400, 'Send JSON.');
}

async function sent(req) {
  let text = '';
  // A letter can arrive in two parts. This keeps it whole
  req.setEncoding('utf8');
  for await (const part of req) {
    text += part;
    if (text.length > LARGEST) throw new ListError(413, 'That is too much.');
  }
  return json(text);
}

/** The bytes that this request brings, for the paths that take more than LARGEST. `tooMuch` is what to say when it is more than LARGEST_FILE */
async function sentBytes(req, tooMuch) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    // What is too much is still read, but not kept: the answer does not reach who is in the middle of sending
    if (size <= LARGEST_FILE) parts.push(part);
  }
  if (size > LARGEST_FILE) throw new ListError(413, tooMuch);
  return Buffer.concat(parts);
}

/** The items in the file that this request brings, not checked yet */
async function sentFile(req) {
  const bytes = await sentBytes(req, 'Keep the file to 5 MB.');
  let text;
  try {
    // Fatal: a CSV that Excel saved in another encoding would else come in with broken letters
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ListError(400, 'Save the file as UTF-8.');
  }
  return /^text\/csv[ \t]*(;|$)/i.test(req.headers['content-type']) ? fromCsv(text) : json(text);
}

/** The id for an item whose own is in the trash. Made from that one, so that the same file brings the item only once */
const otherId = (id) => createHash('sha256').update(id).digest('base64url');

/** The token in the cookie of this request, if it has one */
const token = (req) => new RegExp(`(?:^|; *)${COOKIE}=([^;]*)`).exec(req.headers.cookie ?? '')?.[1];

/**
 * GET /api/items, POST /api/items, PATCH and DELETE /api/items/<id>. Each answers with the whole list, only GET with ?q= or ?tag= leaves out what does not match.
 * ?q= looks in the titles. ?tag= can be there more than once, and then an item needs all of these tags.
 * PATCH with { tag } puts one tag on the item, with { untag } takes one off.
 * PATCH with { repeat: 'daily', 'weekly' or 'monthly' } makes an item with a due date repeat, with { repeat: null } no longer.
 * Finishing one that repeats takes { done: true, today: 'YYYY-MM-DD' }, the date where the person is, and adds the next one to the list.
 * DELETE puts the item into the trash for 30 days. GET /api/trash answers with what is there, POST /api/trash/<id>/restore puts one back and answers with the list.
 * GET /api/export?format=json or ?format=csv answers with the whole list as a file, without the trash.
 * POST /api/import takes such a file as its body, up to 5 MB and 5,000 items: CSV with the content-type text/csv, else JSON. It adds the items at the end of the list, or none when one is wrong,
 * and answers with { items, added, skipped }: the whole list, how many are new, and how many were there already.
 * The columns of the CSV are id, title, done, created, due, tags, repeat, repeatDay and repeated. Only title has to be there.
 * POST /api/bulk does one thing to all items with these ids, or to none when one cannot take it: { ids, action: 'done', today: 'YYYY-MM-DD' }, { ids, action: 'due', due: 'YYYY-MM-DD' or null },
 * { ids, action: 'tag', tag } or { ids, action: 'trash' }. Its body can be up to 5 MB. It answers with { items, changed, skipped, undo }: the whole list, how many of the ids were in it, how many were not,
 * and what POST /api/bulk/undo takes as { undo } to undo it, which is left out when nothing is different now.
 * That works once, only for the last 20 of these changes, and not after a restart. It answers with { items, undone, kept }: how many were put back, and how many stay because somebody changed them since.
 * With a password they need the cookie that POST /api/login gives for { password }
 */
export function createApp({ file, password }) {
  const store = open(file);
  const gate = password ? createGate(password) : null;
  /** In memory only, the oldest first: for each token of POST /api/bulk the record that undoes it */
  const undos = new Map();
  let last = Promise.resolve();
  /** Does this work after all that was given before it, also when that failed. Else a request could find a record in `undos` that the one before it has used, but not taken out yet */
  const inTurn = (work) => {
    const result = last.then(work);
    last = result.catch(() => {});
    return result;
  };
  /** Applies a rule after dropping what was in the trash too long. Resolves to everything that is kept, with the trash */
  const update = (rule) =>
    store.update((items) => {
      const now = new Date().toISOString();
      return rule(expire(items, { now }), now);
    });
  const answer = async (req, path, query) => {
    if (path === '/api/items') {
      if (req.method === 'GET') return tagged(search(listed(await store.read()), query.get('q')), query.getAll('tag'));
      if (req.method === 'POST') {
        const input = await sent(req);
        return listed(await update((items, now) => add(items, input, { id: randomUUID(), now })));
      }
    }
    const id = /^\/api\/items\/([\w-]+)$/.exec(path)?.[1];
    if (id && req.method === 'PATCH') {
      const input = await sent(req);
      return listed(await update((items, now) => change(items, id, input, { id: randomUUID(), now })));
    }
    if (id && req.method === 'DELETE') return listed(await update((items, now) => remove(items, id, { now })));
    if (path === '/api/trash' && req.method === 'GET') return trash(await update((items) => items));
    const deleted = /^\/api\/trash\/([\w-]+)\/restore$/.exec(path)?.[1];
    if (deleted && req.method === 'POST') return listed(await update((items) => restore(items, deleted)));
    if (path === '/api/import' && req.method === 'POST') {
      const file = await sentFile(req);
      let added;
      const all = await update((items, now) => {
        const after = addAll(items, file, { newId: randomUUID, otherId, now });
        added = after.length - items.length;
        return after;
      });
      return { items: listed(all), added, skipped: file.length - added };
    }
    if (path === '/api/bulk' && req.method === 'POST') {
      const { ids, ...input } = json((await sentBytes(req, 'That is too much.')).toString());
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw new ListError(400, 'Send a list of ids.');
      // The rule only knows what to do with text: ['trash'] would pass for 'trash' there
      if (typeof input.action !== 'string') throw new ListError(400, 'Pick done, due, tag or trash.');
      return inTurn(async () => {
        let skipped, record;
        const all = await update((items, now) => {
          const after = changeAll(items, ids, input, { newId: randomUUID, now });
          ({ skipped, record } = after);
          return after.items;
        });
        let undo;
        if (record.changed.length) {
          undo = randomBytes(32).toString('base64url');
          undos.set(undo, record);
          if (undos.size > MOST_UNDOS) undos.delete(undos.keys().next().value);
        }
        return { items: listed(all), changed: new Set(ids).size - skipped, skipped, undo };
      });
    }
    if (path === '/api/bulk/undo' && req.method === 'POST') {
      const { undo } = await sent(req);
      return inTurn(async () => {
        const record = undos.get(undo);
        if (!record) throw new ListError(404, 'That can no longer be undone.');
        let undone, kept;
        const all = await update((items) => {
          const after = undoAll(items, record);
          ({ undone, kept } = after);
          return after.items;
        });
        undos.delete(undo);
        return { items: listed(all), undone, kept };
      });
    }
    throw new ListError(404, 'Nothing here.');
  };
  return http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    // With its "?": URLSearchParams takes one off, so a second one stays part of the name
    const query = new URLSearchParams(req.url.slice(path.length));
    const page = req.method === 'GET' && Object.hasOwn(PAGES, path) && PAGES[path];
    const reply = (status, type, body, more) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...more }).end(body);
    try {
      if (page) return reply(200, page[1], await readFile(new URL(`../public/${page[0]}`, import.meta.url)));
      if (gate && path === '/api/login' && req.method === 'POST') {
        // Not X-Forwarded-For: anybody can write that, and get around the wait
        const address = req.socket.remoteAddress;
        // Before reading, so who has to wait is told so whatever was sent. enter looks again: others may have tried in the meantime
        gate.check({ address, now: Date.now() });
        const made = gate.enter((await sent(req)).password, { address, now: Date.now() });
        return reply(200, 'application/json', '{}', { 'set-cookie': `${COOKIE}=${made}; HttpOnly; SameSite=Strict; Path=/` });
      }
      if (gate && path.startsWith('/api/') && !gate.knows(token(req))) throw new ListError(401, 'Enter the password first.');
      if (path === '/api/export' && req.method === 'GET') {
        const format = query.get('format');
        if (!Object.hasOwn(EXPORTS, format)) throw new ListError(400, 'Export it as json or csv.');
        const [type, write] = EXPORTS[format];
        return reply(200, type, write(listed(await store.read())), { 'content-disposition': `attachment; filename="todo.${format}"` });
      }
      reply(200, 'application/json', JSON.stringify(await answer(req, path, query)));
    } catch (e) {
      const known = e instanceof ListError;
      if (!known) console.error(e);
      reply(known ? e.status : 500, 'application/json', JSON.stringify({ error: known ? e.message : 'Something went wrong.' }));
    }
  });
}
