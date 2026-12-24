// Who may use the list when there is a password. No files and no network here, and the time comes from outside, so everything can be tested with plain values
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ListError } from './list.js';

const TRIES = 5;
const WAIT = 60_000;

// Hashed, because timingSafeEqual only compares what has the same length
const hash = (text) => createHash('sha256').update(text).digest();

/** Remembers in memory only who came in, so after a restart everybody is asked again */
export function createGate(password) {
  const right = hash(password);
  const tokens = new Set();
  /** For each address: how many wrong passwords in a row, and until when it has to wait */
  const wrong = new Map();
  return {
    /** Answers the right password with a new token. now is in milliseconds */
    enter(tried, { address, now }) {
      const { count, until } = wrong.get(address) ?? { count: 0, until: 0 };
      if (now < until) throw new ListError(429, 'Too many tries. Wait a minute.');
      // What is not text must not reach hash: its error repeats the value, and that would end up in the log
      if (typeof tried !== 'string' || !timingSafeEqual(hash(tried), right)) {
        wrong.set(address, count + 1 < TRIES ? { count: count + 1, until: 0 } : { count: 0, until: now + WAIT });
        throw new ListError(401, 'Wrong password.');
      }
      wrong.delete(address);
      const token = randomBytes(32).toString('base64url');
      tokens.add(token);
      return token;
    },
    knows: (token) => tokens.has(token),
  };
}
