/** The pieces of this text in order, `{ text }` or, for an address with http or https, `{ text, href }`. Joined together they are the text again. A full stop, a comma or a closing bracket after an address is not part of it, unless the bracket was opened in the address */
export function pieces(text) {
  const found = [];
  let done = 0;
  // Any scheme is matched as a whole, so that the end of another one, such as xhttp, is not taken for http
  for (const { 0: match, 1: scheme, index } of text.matchAll(/([a-z][a-z0-9+.-]*:\/\/)[^\s"<>]+/gi)) {
    if (!/^https?:/i.test(scheme)) continue;
    // The end is after the last character that is not one of those
    let end = 0;
    let open = 0;
    for (let n = 0; n < match.length; n++) {
      if (match[n] === '.' || match[n] === ',') continue;
      if (match[n] === ')' && open === 0) continue;
      if (match[n] === '(') open++;
      if (match[n] === ')') open--;
      end = n + 1;
    }
    if (end === scheme.length) continue;
    const href = match.slice(0, end);
    if (index > done) found.push({ text: text.slice(done, index) });
    found.push({ text: href, href });
    done = index + end;
  }
  if (done < text.length) found.push({ text: text.slice(done) });
  return found;
}
