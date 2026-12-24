import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { createGate } from './gate.js';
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
 * GET /api/items, POST /api/items, PATCH and DELETE /api/items/<id>. Each answers with the whole list, only GET with ?q= leaves out what does not match.
 * With a password they need the cookie that POST /api/login gives for { password }.
 * Only with a password there is /api/share, for who has the cookie: POST makes a new share token, GET tells the one that works now, DELETE ends it, each as { share }, null when there is none.
 * GET /api/items?share=<token> needs no cookie
 */
export function createApp({ file, password }) {
  const store = open(file);
  const gate = password ? createGate(password) : null;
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
    if (gate && path === '/api/share') {
      if (req.method === 'GET') return { share: gate.share() };
      if (req.method === 'POST') return { share: gate.newShare() };
      if (req.method === 'DELETE') return { share: gate.endShare() };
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
      if (gate && path.startsWith('/api/') && !gate.knows(token(req))) {
        const share = query.get('share');
        if (share !== null && !gate.isShare(share)) throw new ListError(401, 'This link no longer works.');
        // The link is for looking at the list and nothing else
        if (share === null || req.method !== 'GET' || path !== '/api/items') throw new ListError(401, 'Enter the password first.');
      }
      reply(200, 'application/json', JSON.stringify(await answer(req, path, query)));
    } catch (e) {
      const known = e instanceof ListError;
      if (!known) console.error(e);
      reply(known ? e.status : 500, 'application/json', JSON.stringify({ error: known ? e.message : 'Something went wrong.' }));
    }
  });
}
