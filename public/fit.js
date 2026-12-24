/** How many of the tags with these widths to show, from the first on, in a line with this much room. When not all of them fit, there has to be room after them for the mark that counts the others, which is `more` wide */
export function fits(room, widths, gap, more) {
  // Each with the gap after it
  const taken = (count) => widths.slice(0, count).reduce((sum, width) => sum + width + gap, 0);
  let count = widths.length;
  if (taken(count) - gap <= room) return count;
  while (count > 0 && taken(count) + more > room) count--;
  return count;
}
