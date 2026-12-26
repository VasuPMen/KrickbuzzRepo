import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

// scrypt runs on the libuv thread pool, so a burst of logins cannot stall the ball fan-out
// the way a pure-JavaScript bcrypt would.
const scrypt = promisify(scryptCallback);
const PARAMS = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LENGTH, PARAMS);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), KEY_LENGTH, PARAMS);
  return timingSafeEqual(actual, expected);
}

/** Verified against when the email is unknown, so timing does not reveal who has an account. */
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));
