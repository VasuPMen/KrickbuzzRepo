import { WebSocketServer } from 'ws';

const MAX_BUFFERED = 1024 * 1024;
const HEARTBEAT_MS = 25_000;

export function parseSince(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * The contract endpoint: plain WebSocket at /ws?matchId=<id>&since=<seq>.
 * Socket.IO speaks its own protocol on top of WebSocket, so a standard client cannot use it;
 * both transports hang off the same hub and therefore the same ordering guarantees.
 */
export function createWsTransport(hub) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  const live = new Map(); // matchId -> Set<ws>

  wss.on('connection', async (ws, req) => {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const matchId = params.get('matchId') || 'demo';
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => live.get(matchId)?.delete(ws));

    const fan = {
      get closed() { return ws.readyState !== ws.OPEN; },
      sendBall: (ball) => ws.send(JSON.stringify(ball)),
      goLive: () => {
        if (!live.has(matchId)) live.set(matchId, new Set());
        live.get(matchId).add(ws);
      },
      drained: async () => {
        while (ws.readyState === ws.OPEN && ws.bufferedAmount > MAX_BUFFERED / 2) {
          await new Promise((r) => { setTimeout(r, 20); });
        }
      },
    };

    try {
      const room = await hub.join(matchId, fan, parseSince(params.get('since')));
      if (!room) {
        ws.send(JSON.stringify({ type: 'error', error: { code: 'MATCH_NOT_FOUND', message: 'No such match.' } }));
        ws.close(4404, 'match not found');
        return;
      }
      if (!fan.closed) {
        ws.send(JSON.stringify({ type: 'ready', matchId, latestSeq: room.lastSeq, gameStartSeq: room.gameStartSeq }));
      }
    } catch (err) {
      console.error('[ws]', err);
      ws.close(1011, 'try again');
    }
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else { ws.alive = false; ws.ping(); }
    }
  }, HEARTBEAT_MS);

  hub.addTransport({
    count: (matchId) => live.get(matchId)?.size || 0,
    broadcast(matchId, event, json) {
      const fans = live.get(matchId);
      if (!fans) return;
      const frame = Buffer.from(json); // encode once, not once per fan
      for (const ws of fans) {
        // A fan this far behind would drag memory down for everyone. Drop them: the client
        // reconnects with its last seq and replays what it missed.
        if (ws.bufferedAmount > MAX_BUFFERED) ws.terminate();
        else if (ws.readyState === ws.OPEN) ws.send(frame, { binary: false });
      }
    },
  });

  return {
    handleUpgrade: (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)),
    close: () => {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.close(1001, 'server restarting');
      wss.close();
    },
  };
}
