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

/** The items with these letters in the title, in the same order. Nothing to look for: all of them */
export function search(items, q) {
  const text = typeof q === 'string' ? q.trim().toLowerCase() : '';
  return text ? items.filter((i) => i.title.toLowerCase().includes(text)) : items;
}

export const add = (items, { title }, { id, now }) => [...items, { id, title: clean(title), done: false, created: now }];

export function change(items, id, { title, done, due }) {
  const item = find(items, id);
  const next = {
    ...item,
    ...(title === undefined ? {} : { title: clean(title) }),
    ...(done === undefined ? {} : { done: done === true }),
    ...(due === undefined || due === null ? {} : { due: day(due) }),
  };
  if (due === null) delete next.due;
  return items.map((i) => (i === item ? next : i));
}

export function remove(items, id) {
  const item = find(items, id);
  return items.filter((i) => i !== item);
}
