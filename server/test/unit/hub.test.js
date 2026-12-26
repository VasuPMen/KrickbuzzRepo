import { afterEach, describe, expect, it } from 'vitest';
import { Bus } from '../../src/realtime/bus.js';
import { Hub } from '../../src/realtime/hub.js';
import { playMatch } from '../helpers.js';

const { balls } = playMatch(7);
const wired = balls.map((b) => ({ ...b, matchId: 'm' }));
const pause = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });

/** `stored` balls are in the "database"; each read takes a moment, as a real one would. */
function setup(stored, { readMs = 2, ...options } = {}) {
  const db = wired.slice(0, stored);
  const store = {
    reads: 0,
    match: async (id) => (id === 'm' ? { _id: 'm', teams: ['MUM', 'CHE'], oversPerInnings: 20 } : null),
    async ballsSince(_, seq, limit) { this.reads += 1; await pause(readMs); return db.filter((b) => b.seq > seq).slice(0, limit); },
    async recentBalls(_, n) { await pause(readMs); return db.slice(-n); },
    async ballsOfGame() { return [...db]; },
  };
  const bus = new Bus();
  const hub = new Hub({ bus, store, ...options });
  const live = new Set();
  hub.addTransport({
    count: () => live.size,
    broadcast: (_, event) => { for (const fan of live) fan.got.push(event); },
  });
  const fan = () => {
    const f = { got: [], closed: false, sendBall: (b) => f.got.push(b), goLive: () => live.add(f), drained: () => pause() };
    return f;
  };
  const publish = (seq) => {
    const ball = wired[seq - 1];
    if (!db.some((b) => b.seq === seq)) db.push(ball);
    bus.publish(ball);
  };
  return { hub, bus, store, fan, publish, db };
}
const seqs = (fan) => fan.got.filter((e) => e.type === 'ball').map((b) => b.seq);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

let hub;
afterEach(() => hub?.close());

describe('hub', () => {
  it('replays what was missed, then goes live', async () => {
    const t = setup(50); hub = t.hub;
    const fan = t.fan();
    await hub.join('m', fan, 40);
    t.publish(51);
    await pause(5);
    expect(seqs(fan)).toEqual(range(41, 51));
  });

  it('keeps order while balls arrive in the middle of a long replay', async () => {
    const t = setup(100); hub = t.hub;
    await hub.room('m');
    hub.rooms.get('m').ring = hub.rooms.get('m').ring.slice(-10); // force the database path
    const fan = t.fan();
    const joining = hub.join('m', fan, 0);
    for (let s = 101; s <= 130; s += 1) { t.publish(s); if (s % 5 === 0) await pause(1); }
    await joining;
    t.publish(131);
    await pause(10);
    expect(seqs(fan)).toEqual(range(1, 131));
  });

  it('serves a recent reconnect from memory, without a database read', async () => {
    const t = setup(80); hub = t.hub;
    await hub.room('m');
    t.store.reads = 0;
    const fans = Array.from({ length: 1000 }, t.fan);
    await Promise.all(fans.map((f) => hub.join('m', f, 60)));
    expect(t.store.reads).toBe(0);
    for (const f of fans) expect(seqs(f)).toEqual(range(61, 80));
  });

  it('repairs a gap between instances before passing on the newer ball', async () => {
    const t = setup(10); hub = t.hub;
    const fan = t.fan();
    await hub.join('m', fan, 10);
    t.db.push(wired[10], wired[11]); // stored, but the messages for 11 and 12 never arrived
    t.publish(13);
    await pause(10);
    expect(seqs(fan)).toEqual([11, 12, 13]);
  });

  it('ignores duplicates', async () => {
    const t = setup(10); hub = t.hub;
    const fan = t.fan();
    await hub.join('m', fan, 10);
    t.publish(11); t.publish(11); t.publish(9);
    await pause(5);
    expect(seqs(fan)).toEqual([11]);
  });

  it('pulls from the database when the bus goes silent', async () => {
    const t = setup(10, { watchdogMs: 10, silenceMs: 20 }); hub = t.hub;
    const fan = t.fan();
    await hub.join('m', fan, 10);
    t.db.push(wired[10], wired[11]);
    await pause(80);
    expect(seqs(fan)).toEqual([11, 12]);
  });

  it('knows nothing about an unknown match', async () => {
    const t = setup(1); hub = t.hub;
    expect(await hub.join('nope', t.fan(), 0)).toBeNull();
  });
});
