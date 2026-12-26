import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, storage } from './api.js';
import { initialMatch, matchReducer, resumable } from './matchReducer.js';

const cacheKey = (id) => `kb:match:${id}`;

/**
 * One match, live. Loads it, joins the feed from the last ball already held, and on every
 * reconnect sends that ball's seq so the server replays exactly what was missed.
 *
 * `on` receives the non-scoring events: { chat, over_scored, summary, resync, undo }.
 */
export function useMatch(matchId, on) {
  const [state, dispatch] = useReducer(matchReducer, initialMatch);
  const [connection, setConnection] = useState('connecting'); // connecting | live | offline
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(state);
  latest.current = state;
  const handlers = useRef(on);
  handlers.current = on;
  // Tracked outside React state: a reconnect must not depend on a render having happened.
  const lastSeq = useRef(0);
  const rev = useRef(0); // goes up when the operator takes back a ball

  useEffect(() => {
    let socket;
    let cancelled = false;
    let hasBeenLive = false;
    setConnection('connecting');
    dispatch({ type: 'reset' });
    lastSeq.current = 0;

    const saved = storage.get(cacheKey(matchId));
    if (saved?.match && saved.balls) {
      dispatch({ type: 'loaded', match: saved.match, balls: saved.balls, fromCache: true });
    }

    const load = async () => {
      const { match } = await api(`/matches/${encodeURIComponent(matchId)}`);
      if (cancelled) return false;
      const resume = resumable(saved, match);
      rev.current = match.rev || 0;
      if (resume) dispatch({ type: 'refreshed', match });
      else dispatch({ type: 'loaded', match });
      lastSeq.current = resume ? saved.balls[saved.balls.length - 1].seq : match.gameStartSeq - 1;
      return true;
    };

    const receive = (balls) => {
      const fresh = balls.filter((b) => b.seq > lastSeq.current);
      if (!fresh.length) return 0;
      if (fresh[0].seq !== lastSeq.current + 1) {
        // Should not happen, but never show a wrong score: go back and ask for the missing balls.
        socket.disconnect().connect();
        return 0;
      }
      lastSeq.current = fresh[fresh.length - 1].seq;
      dispatch({ type: 'balls', balls: fresh });
      return fresh.length;
    };

    /** Commentary written while we were away arrives with the stored balls. */
    const fillCommentary = () => {
      const missing = latest.current.balls.find((b) => !b.commentary);
      if (!missing) return;
      api(`/matches/${encodeURIComponent(matchId)}/balls?since=${missing.seq - 1}`)
        .then((res) => { if (!cancelled) dispatch({ type: 'commentary', lines: res.balls }); })
        .catch(() => {});
    };

    const connect = () => {
      socket = io({
        transports: ['websocket'],
        auth: (cb) => cb({ matchId, since: lastSeq.current }),
        reconnectionDelay: 400,
        reconnectionDelayMax: 5000,
        randomizationFactor: 0.7, // spread out a stadium of phones that all dropped at once
      });
      let caughtUp = 0;
      socket.on('connect', () => { caughtUp = 0; });
      socket.on('balls', (balls) => { caughtUp += receive(balls); });
      socket.on('ball', (ball) => receive([ball]));
      socket.on('ready', ({ latestSeq, viewers, rev: serverRev = 0, lineup = null }) => {
        if (latestSeq < lastSeq.current || serverRev !== rev.current) {
          // A ball we hold was taken back while we were away, or the server's data was reset. Start again.
          storage.remove(cacheKey(matchId));
          setAttempt((n) => n + 1);
          return;
        }
        setConnection('live');
        dispatch({ type: 'live', viewers });
        dispatch({ type: 'lineup', lineup });
        handlers.current.resync?.({ reconnected: hasBeenLive, missed: hasBeenLive ? caughtUp : 0 });
        hasBeenLive = true;
        setTimeout(fillCommentary, 500);
      });
      socket.on('commentary', ({ seq, text, source }) => dispatch({ type: 'commentary', lines: [{ seq, commentary: { text, source } }] }));
      socket.on('viewers', ({ count }) => dispatch({ type: 'viewers', count }));
      socket.on('status', ({ status }) => dispatch({ type: 'status', status }));
      socket.on('undo', ({ seq, rev: next }) => {
        if (next <= rev.current) return;
        rev.current = next;
        lastSeq.current = Math.min(lastSeq.current, seq - 1);
        dispatch({ type: 'undo', seq });
        handlers.current.undo?.();
      });
      socket.on('lineup', ({ lineup }) => dispatch({ type: 'lineup', lineup }));
      socket.on('match_updated', () => {
        api(`/matches/${encodeURIComponent(matchId)}`)
          .then(({ match }) => { if (!cancelled) dispatch({ type: 'refreshed', match }); })
          .catch(() => {});
      });
      socket.on('match_deleted', () => setAttempt((n) => n + 1));
      for (const event of ['chat', 'over_scored', 'summary', 'question', 'question_removed']) {
        socket.on(event, (payload) => handlers.current[event]?.(payload));
      }
      socket.on('disconnect', (reason) => {
        setConnection('offline');
        if (reason === 'io server disconnect') setTimeout(() => { if (!cancelled) socket.connect(); }, 1000);
      });
      socket.on('connect_error', () => setConnection('offline'));
    };

    const begin = async () => {
      try {
        if (await load()) connect();
      } catch (error) {
        if (cancelled) return;
        if (error.status === 404) { // deleted: a saved scorecard must not outlive it
          storage.remove(cacheKey(matchId));
          dispatch({ type: 'reset' });
        }
        dispatch({ type: 'failed', error });
        setConnection('offline');
        // With a saved scorecard on screen, keep trying quietly until the network is back.
        if (error.status !== 404) retry = setTimeout(begin, 4000);
      }
    };
    let retry = null;
    begin();

    const save = () => {
      const { match, balls, phase } = latest.current;
      if (phase !== 'ready' || !balls.length) return;
      storage.set(cacheKey(matchId), { match: { ...match, rev: rev.current }, balls, savedAt: Date.now() });
      storage.set('kb:last', matchId);
    };
    const saver = setInterval(save, 5000);
    window.addEventListener('pagehide', save);
    // Phones freeze background tabs without closing the socket; check as soon as we are back.
    const wake = () => {
      if (document.visibilityState === 'visible' && socket && !socket.connected) socket.connect();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);

    return () => {
      cancelled = true;
      save();
      clearInterval(saver);
      clearTimeout(retry);
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      socket?.disconnect();
    };
  }, [matchId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, connection, retry };
}
