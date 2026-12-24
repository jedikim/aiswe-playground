// Upper and lower case make no difference between tags. The same rule as in src/list.js

/** The items that have every one of these tags, in the same order. No tags: all of them */
export function tagged(items, tags) {
  const wanted = tags.map((t) => t.toLowerCase());
  return items.filter((i) => {
    const own = (i.tags ?? []).map((t) => t.toLowerCase());
    return wanted.every((t) => own.includes(t));
  });
}

/** Every tag of these items once, in the order and the letters in which the list has them first */
export function used(items) {
  const found = new Map();
  for (const tag of items.flatMap((i) => i.tags ?? [])) {
    if (!found.has(tag.toLowerCase())) found.set(tag.toLowerCase(), tag);
  }
  return [...found.values()];
}
