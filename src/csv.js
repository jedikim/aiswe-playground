// The list as CSV text (RFC 4180) and back. No files and no network here, so everything can be tested with plain values
import { ListError } from './list.js';

const COLUMNS = ['id', 'title', 'done', 'created', 'due', 'tags', 'repeat', 'repeatDay', 'repeated', 'note'];
// The first lines that toCsv writes, and wrote before there were notes
const HEADERS = [COLUMNS, COLUMNS.slice(0, 9)];
// Without it Excel does not take the file for UTF-8 and breaks every letter that is not ASCII
const BOM = '\uFEFF';

const quoted = (text) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
const line = (cells) => `${cells.map(quoted).join(',')}\r\n`;

/**
 * The cell for a title or a note. UTF-8 has no place for half of a surrogate pair, so a text with one is written as a JSON string, which escapes it.
 * So is a text that looks like such a string already, or it would be read as another one
 */
const textCell = (text) => (text.isWellFormed() && textIn(text) === text ? text : JSON.stringify(text));

/** The text in a cell that textCell wrote. Only what it would write in just this way is taken for a JSON string, any other cell is the text itself */
function textIn(cell) {
  if (!cell.startsWith('"') || !cell.includes('\\ud')) return cell;
  try {
    const text = JSON.parse(cell);
    return textCell(text) === cell ? text : cell;
  } catch {
    return cell;
  }
}

/** The items as CSV, in their order. The tags are one cell with a JSON list, because a tag may hold any separator */
export function toCsv(items) {
  const rows = items.map((item) => {
    const cells = { ...item, title: textCell(item.title), tags: item.tags?.length ? JSON.stringify(item.tags) : '', note: textCell(item.note ?? '') };
    return line(COLUMNS.map((name) => String(cells[name] ?? '')));
  });
  return BOM + line(COLUMNS) + rows.join('');
}

/** The lines of CSV as lists of cells, without the empty lines */
function parse(text) {
  const rows = [];
  let row = [];
  let at = 0;
  // What matches this from here on, and moves behind it
  const take = (pattern) => {
    pattern.lastIndex = at;
    const [found] = pattern.exec(text) ?? [''];
    at += found.length;
    return found;
  };
  while (at < text.length) {
    if (!row.length && take(/\r?\n/y)) continue;
    let cell = '';
    if (text[at] === '"') {
      // From quote to quote. When another one follows directly, the two stand for a quote in the cell
      for (;;) {
        const end = text.indexOf('"', at + 1);
        if (end === -1) throw new ListError(400, 'A quote in the CSV is never closed.');
        cell += text.slice(at + 1, end);
        at = end + 1;
        if (text[at] !== '"') break;
        cell += '"';
      }
    }
    const rest = take(/[^,\n]*/y);
    const ends = text[at] !== ',';
    row.push(cell + (text[at] === '\n' ? rest.replace(/\r$/, '') : rest));
    at += 1;
    if (ends) {
      rows.push(row);
      row = [];
    }
  }
  // The text ended with a comma
  if (row.length) rows.push(row);
  return rows;
}

// Excel writes TRUE and FALSE when it saves the file
const flag = (cell) => (/^(true|false)$/i.test(cell) ? cell.toLowerCase() === 'true' : cell);

function list(cell) {
  try {
    const value = JSON.parse(cell);
    return Array.isArray(value) ? value : cell;
  } catch {
    return cell;
  }
}

// Not Number alone, which also reads spaces and 0x1F
const number = (cell) => (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(cell) ? Number(cell) : cell);

const READ = { done: flag, repeated: flag, tags: list, repeatDay: number };

/**
 * The items in CSV, as plain values like those of a JSON file. They are not checked here: a cell that cannot be read stays text,
 * so that the rules of the list refuse it and say which item it is.
 * A title or a note is what its cell says, letter by letter. Only when the first line is just one of HEADERS, textIn reads it
 */
export function fromCsv(text) {
  const [header = [], ...rows] = parse(text.startsWith(BOM) ? text.slice(1) : text);
  const names = header.map((name) => name.trim().toLowerCase());
  const places = COLUMNS.map((name) => [name, names.indexOf(name.toLowerCase())]).filter(([, place]) => place !== -1);
  if (!names.includes('title')) throw new ListError(400, 'The first line of the CSV needs a title column.');
  const ours = HEADERS.some((columns) => header.length === columns.length && columns.every((name, n) => name === header[n]));
  const read = ours ? { ...READ, title: textIn, note: textIn } : READ;
  return rows.map((row) => {
    const item = {};
    for (const [name, place] of places) {
      const cell = row[place] ?? '';
      if (cell || name === 'title') item[name] = read[name]?.(cell) ?? cell;
    }
    return item;
  });
}
