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

// What attackers try first. Digits and symbols added at the end do not make these safe.
const COMMON = new Set(`password passwort passw pass qwerty qwertyuiop qwer asdf asdfgh asdfghjkl zxcvbnm qazwsx abc abcd abcdef abcdefgh aaaaaaaa admin administrator root user
  guest test testing login welcome letmein iloveyou monkey dragon sunshine princess football baseball superman batman master shadow secret changeme default hello india bharat mumbai
  delhi gujarat cricket cricbuzz krikbuzz krickbuzz ipl kohli virat viratkohli dhoni msdhoni sachin tendulkar rohit rohitsharma bumrah krishna ganesh jaishreeram mahadev`.split(/\s+/));

/** Why a new password is too easy to guess, or null. A long one passes whatever it is made of. */
export function weakness(password, { email = '', name = '' } = {}) {
  if (password.length < 8) return 'Use a password of at least 8 characters.';
  if (new Set(password).size < 4) return 'That password is too easy to guess. Use more different characters.';
  if (/^\d+$/.test(password)) return 'That password is too easy to guess. Do not use only numbers.';
  if (password.length >= 15) return null;
  const letters = (text) => text.toLowerCase().replace(/[^\p{L}\p{M}]/gu, '');
  const plain = password.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').replace(/[@430$1!]/g, (c) => ({ '@': 'a', 4: 'a', 3: 'e', 0: 'o', $: 's', 1: 'i', '!': 'i' }[c]));
  if (COMMON.has(plain) || COMMON.has(plain.replace(/\W|_/g, ''))) return 'That password is too common. Choose one that is harder to guess.';
  if ([letters(email.split('@')[0]), letters(name)].some((own) => own.length >= 3 && own === letters(password))) return 'Do not use your own name or email as the password.';
  return null;
}

/** Verified against when the email is unknown, so timing does not reveal who has an account. */
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));
