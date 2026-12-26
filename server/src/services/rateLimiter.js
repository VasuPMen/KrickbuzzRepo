/**
 * Sliding-window limiter. In Redis when it is configured, so the limit holds across
 * instances; in memory otherwise.
 */
const SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return oldest[2]
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return false`;

export class RateLimiter {
  constructor({ redis = null, now = Date.now } = {}) {
    this.redis = redis;
    this.now = now;
    this.hits = new Map();
    this.counter = 0;
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  /** Returns { ok, retryAfterMs }. A refused attempt does not extend the wait. */
  async take(key, limit, windowMs) {
    const now = this.now();
    if (this.redis?.status === 'ready') {
      try {
        this.counter += 1;
        const oldest = await this.redis.eval(SCRIPT, 1, `kb:rl:${key}`, now, windowMs, limit, `${now}-${process.pid}-${this.counter}`);
        if (oldest) return { ok: false, retryAfterMs: Math.max(1, Number(oldest) + windowMs - now) };
        return { ok: true, retryAfterMs: 0 };
      } catch {
        // Redis trouble: fall through to the local limiter rather than refusing or allowing everyone.
      }
    }
    const entry = this.hits.get(key);
    const recent = (entry?.times || []).filter((t) => t > now - windowMs);
    if (recent.length >= limit) {
      this.hits.set(key, { times: recent, windowMs });
      return { ok: false, retryAfterMs: recent[0] + windowMs - now };
    }
    recent.push(now);
    this.hits.set(key, { times: recent, windowMs });
    return { ok: true, retryAfterMs: 0 };
  }

  sweep() {
    const now = this.now();
    for (const [key, { times, windowMs }] of this.hits) {
      if (times[times.length - 1] <= now - windowMs) this.hits.delete(key);
    }
  }

  close() {
    clearInterval(this.sweeper);
  }
}
