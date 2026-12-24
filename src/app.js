import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { createGate } from './gate.js';
import { add, change, expire, listed, ListError, remove, restore, search, tagged, trash } from './list.js';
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
const LARGEST = 10_000;
const COOKIE = 'playground';

async function sent(req) {
  let text = '';
  // A letter can arrive in two parts. This keeps it whole
  req.setEncoding('utf8');
  for await (const part of req) {
    text += part;
    if (text.length > LARGEST) throw new ListError(413, 'That is too much.');
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object') return value;
  } catch {}
  throw new ListError(400, 'Send JSON.');
}

/** The token in the cookie of this request, if it has one */
const token = (req) => new RegExp(`(?:^|; *)${COOKIE}=([^;]*)`).exec(req.headers.cookie ?? '')?.[1];

/**
 * GET /api/items, POST /api/items, PATCH and DELETE /api/items/<id>. Each answers with the whole list, only GET with ?q= or ?tag= leaves out what does not match.
 * ?q= looks in the titles. ?tag= can be there more than once, and then an item needs all of these tags.
 * PATCH with { tag } puts one tag on the item, with { untag } takes one off.
 * PATCH with { repeat: 'daily', 'weekly' or 'monthly' } makes an item with a due date repeat, with { repeat: null } no longer.
 * Finishing one that repeats takes { done: true, today: 'YYYY-MM-DD' }, the date where the person is, and adds the next one to the list.
 * DELETE puts the item into the trash for 30 days. GET /api/trash answers with what is there, POST /api/trash/<id>/restore puts one back and answers with the list.
 * With a password they need the cookie that POST /api/login gives for { password }
 */
export function createApp({ file, password }) {
  const store = open(file);
  const gate = password ? createGate(password) : null;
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
      reply(200, 'application/json', JSON.stringify(await answer(req, path, query)));
    } catch (e) {
      const known = e instanceof ListError;
      if (!known) console.error(e);
      reply(known ? e.status : 500, 'application/json', JSON.stringify({ error: known ? e.message : 'Something went wrong.' }));
    }
  });
}
