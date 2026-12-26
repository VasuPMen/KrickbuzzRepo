import * as crypto from 'node:crypto';
import { promisify } from 'node:util';

const { randomBytes, timingSafeEqual } = crypto;
const scrypt = promisify(crypto.scrypt);
// Node 24.7 and newer. Both settings are OWASP recommendations, but argon2id gets its strength
// from memory and needs about an eighth of the CPU. That matters on a small server, where the
// hashing shares the CPU with the live feed.
const argon2 = crypto.argon2 && promisify(crypto.argon2);
const SCRYPT = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const ARGON2 = { memory: 19 * 1024, passes: 2, parallelism: 1 };
const KEY_LENGTH = 32;

const derive = {
  scrypt: (password, salt) => scrypt(password, salt, KEY_LENGTH, SCRYPT),
  argon2id(password, salt) {
    if (!argon2) throw new Error('This password was hashed with argon2id, which needs Node 24.7 or newer.');
    return argon2('argon2id', { message: password, nonce: salt, tagLength: KEY_LENGTH, ...ARGON2 });
  },
};
const PREFERRED = argon2 ? 'argon2id' : 'scrypt';

// One at a time: a burst of sign-ups waits in line instead of taking the CPU from the match.
let line = Promise.resolve();
function inLine(work) {
  const result = line.then(work);
  line = result.catch(() => {});
  return result;
}

export async function hashPassword(password, method = PREFERRED) {
  const salt = randomBytes(16);
  const key = await inLine(() => derive[method](password, salt));
  return `${method}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [method, salt, key] = stored.split('$');
  const actual = await inLine(() => derive[method](password, Buffer.from(salt, 'base64')));
  return timingSafeEqual(actual, Buffer.from(key, 'base64'));
}

/** True for a hash made with an older method: replace it at the next successful login. */
export const isOutdated = (stored) => !stored.startsWith(`${PREFERRED}$`);

/** Verified against when the email is unknown, so timing does not reveal who has an account. */
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));
