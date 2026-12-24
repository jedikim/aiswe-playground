// The changes that wait on the device until the server has answered them. No page and no network here, so everything can be tested with plain values.
// One is { kind: 'add', id, title }, { kind: 'done', id, title, done, today } or { kind: 'delete', id, title }, with the id and the title of its item.
// One that the server has refused is kept as { kind, title, done, error } until the person dismisses it, with the reason of the server

/** The longest title. The same rule as in src/list.js */
const LONGEST = 200;
/** What the keys of waiting changes start with. Each change has a key of its own: two tabs that write all of them as one value would overwrite each other */
const PREFIX = 'waiting ';
/** What the keys of refused changes start with. The rest is as it was while the change waited, so one that two tabs have sent is still told once */
const REJECTED = 'rejected ';
/** The key for whose turn it is to send, where the browser has no locks for that: the id of the tab, and when it last said so */
export const TURN = 'sending';

/** An id for a new item, with letters that the server takes. Not from crypto.randomUUID(), which browsers have only on https:// and localhost */
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');

/** The last number that newKey() gave */
let last = 0;

/** The key for a change that is made now, next to these that wait. It sorts after theirs, and after every key from before, also when the clock was set back. The id at the end is for two tabs that make a change at the same time */
export function newKey(changes) {
  last = Math.max(Date.now(), last + 1, Number(changes.at(-1)?.key.split(' ')[1] ?? 0) + 1);
  return `${PREFIX}${String(last).padStart(16, '0')} ${newId()}`;
}

/** The changes in this storage whose keys start like this, each with its key, in the order in which they were made */
function read(storage, prefix) {
  const keys = Array.from({ length: storage.length }, (_, n) => storage.key(n));
  return keys
    .filter((key) => key.startsWith(prefix))
    .sort()
    .map((key) => ({ ...JSON.parse(storage.getItem(key)), key }));
}

/** The changes that wait for the server */
export function waiting(storage) {
  return read(storage, PREFIX);
}

/** The changes that the server has refused and nobody has dismissed yet */
export function rejected(storage) {
  return read(storage, REJECTED);
}

/** Throws when the storage is full or blocked */
export const store = (storage, key, change) => storage.setItem(key, JSON.stringify(change));
export const drop = (storage, key) => storage.removeItem(key);

/** What is kept for the person when the server has refused this waiting change, with the reason: the key and the change to store */
export const rejection = ({ key, kind, title, done }, error) => [REJECTED + key.slice(PREFIX.length), { kind, title, done, error }];

/** Whether this tab has the turn to send, and then it has it for one more request. When no tab has it, this one asks for it, and has it the next time unless another one has asked at the same moment. What two tabs write reaches the other a little later, and the last one counts, so there has to be some time before the next time. `limit` is how long a request can take. A turn is over after twice that, since a tab can be closed in the middle. Throws when the storage is full */
export function myTurn(storage, tab, now, limit) {
  const [id, since] = (storage.getItem(TURN) ?? '').split(' ');
  // Also when the clock was set back
  const age = Math.abs(now - since);
  if (id && id !== tab && age < 2 * limit) return false;
  storage.setItem(TURN, `${tab} ${now}`);
  return id === tab && age <= limit;
}

/** Lets the next tab have its turn, unless it has it already */
export function endTurn(storage, tab) {
  if (storage.getItem(TURN)?.startsWith(`${tab} `)) drop(storage, TURN);
}

/** Names a change that was not made */
export function unmade({ kind, title, done }) {
  const does = { add: 'Add', done: done ? 'Complete' : 'Reopen', delete: 'Delete' }[kind];
  return `${does} "${title}" was not made`;
}

/** Why the server would refuse the title of a new item, or ''. The same rule as in src/list.js */
export function refusal({ kind, title }) {
  if (kind !== 'add') return '';
  if (!title.trim()) return 'Write something first.';
  return title.trim().length > LONGEST ? `Keep it to ${LONGEST} characters.` : '';
}

/** What is sent for a change: the method, the path and the body. Every time the same, so that the server knows an add that it has already */
export function request({ kind, id, title, done, today }) {
  if (kind === 'add') return ['POST', '/api/items', { id, title }];
  return kind === 'done' ? ['PATCH', `/api/items/${id}`, { done, today }] : ['DELETE', `/api/items/${id}`, undefined];
}

/** The list with these changes made in their order, as a new list. One that the list has already, or whose item is not there, makes no difference */
export function applied(items, changes) {
  return changes.reduce((all, { kind, id, title, done }) => {
    if (kind === 'add') return all.some((i) => i.id === id) ? all : [...all, { id, title, done: false }];
    return kind === 'done' ? all.map((i) => (i.id === id ? { ...i, done } : i)) : all.filter((i) => i.id !== id);
  }, items);
}

/** The ids of the items that these changes are about */
export const marked = (changes) => new Set(changes.map((c) => c.id));

/** How many changes wait, in words. Empty when there are none */
export function counted(changes) {
  if (!changes.length) return '';
  return changes.length === 1 ? '1 change waiting' : `${changes.length} changes waiting`;
}
