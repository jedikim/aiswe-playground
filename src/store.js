import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Keeps the list in one JSON file. Changes run one after another, so two at the same time do not lose each other */
export function open(file) {
  let last = Promise.resolve();
  const read = async () => {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  };
  const write = async (items) => {
    await mkdir(dirname(file), { recursive: true });
    // A crash in the middle of writing must not leave half a file
    await writeFile(`${file}.new`, JSON.stringify(items, null, 2));
    await rename(`${file}.new`, file);
  };
  return {
    read,
    update(change) {
      const next = last.then(async () => {
        const items = change(await read());
        await write(items);
        return items;
      });
      last = next.catch(() => {});
      return next;
    },
  };
}
