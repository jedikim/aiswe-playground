// The rules of the list. No files and no network here, so everything can be tested with plain values
export const LONGEST = 200;

/** Something the person can fix. The message is shown on the page */
export class ListError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function clean(title) {
  const text = typeof title === 'string' ? title.trim() : '';
  if (!text) throw new ListError(400, 'Write something first.');
  if (text.length > LONGEST) throw new ListError(400, `Keep it to ${LONGEST} characters.`);
  return text;
}

function find(items, id) {
  const item = items.find((i) => i.id === id);
  if (!item) throw new ListError(404, 'That item is gone.');
  return item;
}

/** The items with these letters in the title, in the same order. Nothing to look for: all of them */
export function search(items, q) {
  const text = typeof q === 'string' ? q.trim().toLowerCase() : '';
  return text ? items.filter((i) => i.title.toLowerCase().includes(text)) : items;
}

export const add = (items, { title }, { id, now }) => [...items, { id, title: clean(title), done: false, created: now }];

export function change(items, id, { title, done }) {
  const item = find(items, id);
  const next = {
    ...item,
    ...(title === undefined ? {} : { title: clean(title) }),
    ...(done === undefined ? {} : { done: done === true }),
  };
  return items.map((i) => (i === item ? next : i));
}

export function remove(items, id) {
  const item = find(items, id);
  return items.filter((i) => i !== item);
}
