import { Server } from 'socket.io';
import { currentLineUp } from '../services/operator.js';
import { parseSince } from './wsServer.js';

const roomName = (matchId) => `match:${matchId}`;

/**
 * The transport our own web client uses. Same hub, same replay-then-live join; replayed balls
 * are sent as one 'balls' batch so opening a match mid-innings is a single message.
 *
 * WebSocket only: long-polling would need sticky sessions once there are two instances.
 */
export function createSocketIo(httpServer, hub) {
  const io = new Server(httpServer, {
    path: '/socket.io',
    transports: ['websocket'],
    cors: { origin: '*' },
    maxHttpBufferSize: 4096,
    destroyUpgrade: false, // /ws upgrades on the same server are handled elsewhere
  });

  io.on('connection', async (socket) => {
    const { matchId = 'demo', since } = socket.handshake.auth || {};
    let batch = [];
    const flush = () => {
      if (batch.length) socket.emit('balls', batch);
      batch = [];
    };
    const fan = {
      get closed() { return !socket.connected; },
      sendBall: (ball) => batch.push(ball),
      goLive: () => {
        flush();
        socket.join(roomName(matchId)); // synchronous with the default in-memory adapter
      },
      drained: async () => flush(),
    };
    try {
      const room = await hub.join(matchId, fan, parseSince(since));
      if (!room) {
        socket.emit('match_error', { code: 'MATCH_NOT_FOUND' });
        socket.disconnect(true);
        return;
      }
      socket.emit('ready', {
        latestSeq: room.lastSeq,
        rev: room.rev,
        lineup: currentLineUp(room),
        gameStartSeq: room.gameStartSeq,
        viewers: Math.max(1, hub.viewers(matchId)),
      });
    } catch (err) {
      console.error('[socket.io]', err);
      socket.disconnect(true);
    }
  });

  hub.addTransport({
    count: (matchId) => io.sockets.adapter.rooms.get(roomName(matchId))?.size || 0,
    broadcast: (matchId, event) => io.to(roomName(matchId)).emit(event.type, event),
  });

  return io;
}
