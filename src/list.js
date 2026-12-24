// The rules of the list. No files and no network here, so everything can be tested with plain values
export const LONGEST = 200;
export const LONGEST_TAG = 30;
export const MOST_TAGS = 10;

/** Something the person can fix. The message is shown on the page */
export class ListError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function clean(value, longest = LONGEST) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new ListError(400, 'Write something first.');
  if (text.length > longest) throw new ListError(400, `Keep it to ${longest} characters.`);
  return text;
}

/** A day as 'YYYY-MM-DD'. Written back it must be the same, because Date turns February 30 into March 2 */
function day(due) {
  const date = typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(`${due}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(due)) throw new ListError(400, 'Pick a real date.');
  return due;
}

function find(items, id) {
  const item = items.find((i) => i.id === id);
  if (!item) throw new ListError(404, 'That item is gone.');
  return item;
}

/** What is compared: spaces around it and upper or lower case make no difference */
const plain = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

/** The items with these letters in the title, in the same order. Nothing to look for: all of them */
export function search(items, q) {
  const text = plain(q);
  return text ? items.filter((i) => i.title.toLowerCase().includes(text)) : items;
}

/** The items that have every one of these tags, in the same order. No tags to look for: all of them */
export function tagged(items, tags) {
  const wanted = tags.map(plain).filter(Boolean);
  return wanted.length ? items.filter((i) => wanted.every((tag) => has(i.tags, tag))) : items;
}

const has = (tags = [], tag) => tags.some((t) => plain(t) === plain(tag));

/** The tags with one more. One that is there already stays as it was written first */
function withTag(tags, tag) {
  const text = clean(tag, LONGEST_TAG);
  if (has(tags, text)) return tags;
  if (tags.length >= MOST_TAGS) throw new ListError(400, `Keep it to ${MOST_TAGS} tags.`);
  return [...tags, text];
}

export const add = (items, { title }, { id, now }) => [...items, { id, title: clean(title), done: false, created: now }];

/** `tag` puts one tag on the item and `untag` takes one off. Never all at once: that would undo what somebody else just did */
export function change(items, id, { title, done, due, tag, untag }) {
  const item = find(items, id);
  const left = (item.tags ?? []).filter((t) => plain(t) !== plain(untag));
  const tags = tag === undefined ? left : withTag(left, tag);
  const next = {
    ...item,
    ...(title === undefined ? {} : { title: clean(title) }),
    ...(done === undefined ? {} : { done: done === true }),
    ...(due === undefined || due === null ? {} : { due: day(due) }),
    tags,
  };
  if (due === null) delete next.due;
  if (!tags.length) delete next.tags;
  return items.map((i) => (i === item ? next : i));
}

export function remove(items, id) {
  const item = find(items, id);
  return items.filter((i) => i !== item);
}
