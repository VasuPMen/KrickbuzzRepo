import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

const CHANNEL = 'krikbuzz:events';

/**
 * Carries events between server instances.
 *
 * An event is always delivered locally first, then published to Redis for the others.
 * If Redis dies, fans on the bowling instance notice nothing and fans elsewhere are
 * caught up from MongoDB by the hub's watchdog.
 */
export class Bus extends EventEmitter {
  constructor() {
    super();
    this.instanceId = randomUUID();
    this.pub = null;
    this.sub = null;
  }

  async connect(redisUrl) {
    if (!redisUrl) return;
    const { Redis } = await import('ioredis');
    const options = { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: true };
    this.pub = new Redis(redisUrl, options);
    this.sub = new Redis(redisUrl, { ...options, enableOfflineQueue: true, maxRetriesPerRequest: null });
    for (const client of [this.pub, this.sub]) {
      client.on('error', (err) => this.warn(err));
    }
    this.sub.on('message', (channel, raw) => {
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      if (message.from !== this.instanceId) this.emit('event', message.event);
    });
    try {
      await Promise.all([this.pub.connect(), this.sub.connect()]);
      await this.sub.subscribe(CHANNEL);
      console.log('[bus] Redis pub/sub connected');
    } catch (err) {
      this.warn(err);
    }
  }

  warn(err) {
    if (Date.now() - (this.lastWarning || 0) < 30_000) return;
    this.lastWarning = Date.now();
    console.warn('[bus] Redis unavailable, running on local delivery:', err.message);
  }

  /** event: { type, matchId, ... } */
  publish(event) {
    this.emit('event', event);
    if (this.pub?.status === 'ready') {
      this.pub.publish(CHANNEL, JSON.stringify({ from: this.instanceId, event })).catch((err) => this.warn(err));
    }
  }

  close() {
    this.pub?.disconnect();
    this.sub?.disconnect();
  }
}
