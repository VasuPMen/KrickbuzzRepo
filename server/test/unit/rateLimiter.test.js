import { expect, it } from 'vitest';
import { RateLimiter } from '../../src/services/rateLimiter.js';

it('allows 5 in any 10 seconds, sliding, per key', async () => {
  let now = 0;
  const limiter = new RateLimiter({ now: () => now });
  const take = (key = 'a') => limiter.take(key, 5, 10_000);
  for (let i = 0; i < 5; i += 1) { now = i * 1000; expect((await take()).ok).toBe(true); }
  now = 5000;
  expect(await take()).toEqual({ ok: false, retryAfterMs: 5000 });
  expect((await take('b')).ok).toBe(true);
  now = 10_001; // the first message has left the window; the other four have not
  expect((await take()).ok).toBe(true);
  expect((await take()).ok).toBe(false);
  limiter.close();
});

it('can take back an attempt that should not count', async () => {
  const limiter = new RateLimiter({ now: () => 0 });
  for (let i = 0; i < 20; i += 1) (await limiter.take('login', 2, 1000)).undo();
  await limiter.take('login', 2, 1000);
  expect((await limiter.take('login', 2, 1000)).ok).toBe(true);
  expect((await limiter.take('login', 2, 1000)).ok).toBe(false);
  limiter.close();
});
