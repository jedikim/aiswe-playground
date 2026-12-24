/** The items with these letters in the title or the note, in the same order. Nothing to look for: all of them. The same rule as in src/list.js */
export function search(items, q) {
  const text = q.trim().toLowerCase();
  return text ? items.filter((i) => [i.title, i.note ?? ''].some((t) => t.toLowerCase().includes(text))) : items;
}
