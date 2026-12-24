import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pieces } from '../public/links.js';

const A = 'http://localhost:3000/a';
const B = 'https://localhost:3000/b';
const WIKI = 'http://localhost:3000/wiki/A_(b)';
const link = (href) => ({ text: href, href });

/** The text gives these pieces, where a string is a piece of text, and they are the whole text */
const gives = (text, expected) => {
  const found = pieces(text);
  assert.deepEqual(found, expected.map((piece) => (typeof piece === 'string' ? { text: piece } : piece)), text);
  assert.equal(found.map((piece) => piece.text).join(''), text);
};

test('an empty text has no pieces', () => {
  gives('', []);
});

test('text and addresses come in order, with every space and line break', () => {
  gives('\n  one\r\n\n', ['\n  one\r\n\n']);
  gives(A, [link(A)]);
  gives(`\n see ${A}\n\n${B}\tand ${A} \n`, ['\n see ', link(A), '\n\n', link(B), '\tand ', link(A), ' \n']);
  gives(`메모 😀:${A} 끝`, ['메모 😀:', link(A), ' 끝']);
});

test('only http and https make an address, in small or capital letters', () => {
  gives('HTTP://localhost:3000/A', [link('HTTP://localhost:3000/A')]);
  for (const text of ['javascript:alert(1)', 'data:text/html,x', 'ftp://localhost/a', 'mailto:a@localhost', 'www.example.com', 'http:/localhost', 'http:localhost']) gives(text, [text]);
});

test('an address with another scheme that ends in http, or with an http address in it, is text as a whole', () => {
  for (const scheme of ['xhttp', 'git+http', 'a.b-c1https', 'XHTTP']) gives(`${scheme}://localhost:3000/a`, [`${scheme}://localhost:3000/a`]);
  gives(`xhttp://localhost:3000/${A} ${B}`, [`xhttp://localhost:3000/${A} `, link(B)]);
  gives(`ftp://localhost/${A}`, [`ftp://localhost/${A}`]);
});

test('an address right after something that is no scheme is still one', () => {
  for (const before of ['메모:', '메모', 'see:', '1.', '-', '(', '/']) gives(before + A, [before, link(A)]);
});

test('a scheme with nothing after it is text', () => {
  for (const text of ['http://', 'https://', 'http:// a', 'http://.', '(https://),', 'http://"a"']) gives(text, [text]);
  gives(`http://. ${A}`, ['http://. ', link(A)]);
});

test('full stops, commas and closing brackets after an address are not part of it', () => {
  gives(`see ${A}.`, ['see ', link(A), '.']);
  gives(`(${A})`, ['(', link(A), ')']);
  gives(`${A}, b`, [link(A), ', b']);
  gives(`(see ${A}).,\n`, ['(see ', link(A), ').,\n']);
  gives('http://localhost:3000/a.b,c.', [link('http://localhost:3000/a.b,c'), '.']);
});

test('other punctuation after an address is part of it', () => {
  for (const end of ['!', '?', ';', ':', "'", ']']) gives(`${A}${end} b`, [link(A + end), ' b']);
});

test('a bracket opened in the address is part of it up to the one that closes it', () => {
  gives(WIKI, [link(WIKI)]);
  gives(`(${WIKI})`, ['(', link(WIKI), ')']);
  gives(`${WIKI}.`, [link(WIKI), '.']);
  gives(`(${A}_((b)_(c))).`, ['(', link(`${A}_((b)_(c))`), ').']);
  // The first bracket closes nothing, and the last one still closes its own
  gives(`${A})(b)`, [link(`${A})(b)`)]);
});

test('the query and the fragment are part of the address', () => {
  const href = 'http://localhost:3000/a?q=%20b&c=d#e';
  gives(`${href} f`, [link(href), ' f']);
});

test('in HTML an address ends at a quote or an angle bracket, and the rest stays text', () => {
  gives('<a href="http://localhost:3000">x</a>', ['<a href="', link('http://localhost:3000'), '">x</a>']);
  gives(`<b>${A}</b>`, ['<b>', link(A), '</b>']);
  gives(`<${A}>`, ['<', link(A), '>']);
});
