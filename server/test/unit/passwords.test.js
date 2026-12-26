import { describe, expect, it } from 'vitest';
import { hashPassword, isOutdated, verifyPassword, weakness } from '../../src/services/passwords.js';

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

describe('new passwords', () => {
  const who = { email: 'asha.patel@example.com', name: 'Asha Patel' };
  it.each(['short1!', '12345678', '9876543210', 'aaaaaaaa', 'Password123', 'P@ssw0rd!', 'cricket2026', 'Qwerty@123', 'virat_kohli18', 'admin1234', 'AshaPatel99', 'asha.patel1'])('refuses %s', (p) => expect(weakness(p, who)).toBeTruthy());
  it.each(['correct-horse', 'mango river 42', 'Tr7#kPq9', 'neelkamal-tea', 'my cricket bat is blue', 'पानीपूरी-चाय'])('accepts %s', (p) => expect(weakness(p, who)).toBeNull());
});
