import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { add, change, ListError, remove, search } from './list.js';
import { open } from './store.js';

const PAGES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
  '/left.js': ['left.js', 'text/javascript; charset=utf-8'],
  '/due.js': ['due.js', 'text/javascript; charset=utf-8'],
  '/search.js': ['search.js', 'text/javascript; charset=utf-8'],
  '/theme.js': ['theme.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const LARGEST = 10_000;

async function sent(req) {
  let text = '';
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

/** GET /api/items, POST /api/items, PATCH and DELETE /api/items/<id>. Each answers with the whole list, only GET with ?q= leaves out what does not match */
export function createApp({ file }) {
  const store = open(file);
  const answer = async (req, path, query) => {
    if (path === '/api/items') {
      if (req.method === 'GET') return search(await store.read(), query.get('q'));
      if (req.method === 'POST') {
        const input = await sent(req);
        return store.update((items) => add(items, input, { id: randomUUID(), now: new Date().toISOString() }));
      }
    }
    const id = /^\/api\/items\/([\w-]+)$/.exec(path)?.[1];
    if (id && req.method === 'PATCH') {
      const input = await sent(req);
      return store.update((items) => change(items, id, input));
    }
    if (id && req.method === 'DELETE') return store.update((items) => remove(items, id));
    throw new ListError(404, 'Nothing here.');
  };
  return http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    // With its "?": URLSearchParams takes one off, so a second one stays part of the name
    const query = new URLSearchParams(req.url.slice(path.length));
    const page = req.method === 'GET' && Object.hasOwn(PAGES, path) && PAGES[path];
    const reply = (status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
    try {
      if (page) return reply(200, page[1], await readFile(new URL(`../public/${page[0]}`, import.meta.url)));
      reply(200, 'application/json', JSON.stringify(await answer(req, path, query)));
    } catch (e) {
      const known = e instanceof ListError;
      if (!known) console.error(e);
      reply(known ? e.status : 500, 'application/json', JSON.stringify({ error: known ? e.message : 'Something went wrong.' }));
    }
  });
}
