import { describe, expect, it } from 'vitest';
import { hashPassword, isOutdated, verifyPassword } from '../../src/services/passwords.js';

describe('passwords', () => {
  it('accepts only the right password, and salts every hash', async () => {
    const [a, b] = await Promise.all([hashPassword('correct-horse'), hashPassword('correct-horse')]);
    expect(a).not.toBe(b);
    expect(a).not.toContain('correct-horse');
    expect(isOutdated(a)).toBe(false);
    expect(await verifyPassword('correct-horse', a)).toBe(true);
    expect(await verifyPassword('wrong-horse', a)).toBe(false);
  });

  it('still accepts accounts made with scrypt', async () => {
    const old = await hashPassword('correct-horse', 'scrypt');
    expect(old).toMatch(/^scrypt\$/);
    expect(await verifyPassword('correct-horse', old)).toBe(true);
    expect(await verifyPassword('wrong-horse', old)).toBe(false);
  });

  it('keeps working after one hash fails', async () => {
    await expect(verifyPassword('x', 'nonsense$AAAA$AAAA')).rejects.toThrow();
    expect(await verifyPassword('ok-password', await hashPassword('ok-password'))).toBe(true);
  });
});
