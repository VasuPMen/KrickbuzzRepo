import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { Icon } from './Icon.jsx';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function mergeMessages(current, incoming) {
  const byId = new Map([...current, ...incoming].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(-200);
}

/** Messages one fan sends in a row share one name and time. */
const followsOn = (before, m) => before?.userId === m.userId && new Date(m.createdAt) - new Date(before.createdAt) < 180_000;

export function Chat({ matchId, messages, setMessages, resync, active, online }) {
  const { user } = useAuth();
  const [phase, setPhase] = useState('loading');
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const list = useRef(null);
  const pinned = useRef(true);
  const input = useRef(null);

  useEffect(() => {
    let stale = false;
    api(`/matches/${matchId}/chat`)
      .then((res) => { if (!stale) { setMessages((m) => mergeMessages(m, res.messages)); setPhase('ready'); } })
      .catch(() => { if (!stale) setPhase((p) => (p === 'ready' ? p : 'error')); });
    return () => { stale = true; };
  }, [matchId, resync, setMessages]);

  // Follow new messages, unless the fan has scrolled up to read.
  useLayoutEffect(() => {
    if (pinned.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages, active, phase, error]); // an error line makes the list shorter

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => {
      setWait(wait - 1);
      if (wait === 1) setError(null);
    }, 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = async (event) => {
    event.preventDefault();
    const body = text.trim();
    if (!body || sending || wait) return;
    setSending(true);
    setError(null);
    try {
      const { message } = await api(`/matches/${matchId}/chat`, { method: 'POST', body: { text: body } });
      pinned.current = true;
      setMessages((m) => mergeMessages(m, [message]));
      setText('');
    } catch (err) {
      setError(err.message);
      if (err.status === 429) setWait(Math.ceil((err.details.retryAfterMs || 5000) / 1000));
    } finally {
      setSending(false);
      input.current?.focus();
    }
  };

  return (
    <div className="chat">
      <div className="talk-head"><i><Icon name="chat" size={22} /></i><h2>Fan chat</h2></div>
      <div
        className="messages"
        ref={list}
        role="log"
        aria-label="Chat messages"
        aria-live={active ? 'polite' : 'off'}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {phase === 'loading' && <div className="skeleton lines" role="status" aria-label="Loading chat" />}
        {phase === 'error' && <p className="error">Chat did not load. It will try again when you reconnect.</p>}
        {phase === 'ready' && !messages.length && (
          <div className="empty"><h3>Quiet in the stands</h3><p>Say something about that last over.</p></div>
        )}
        {messages.map((m, i) => (
          <article key={m.id} className={`${m.userId === user?.id ? 'mine' : ''} ${followsOn(messages[i - 1], m) ? 'again' : ''}`}>
            <i className="face" aria-hidden="true">{[...m.name][0]?.toUpperCase()}</i>
            <header><b>{m.name}</b>{m.role === 'admin' && <i className="tag">admin</i>}<time dateTime={m.createdAt}>{time.format(new Date(m.createdAt))}</time></header>
            <p>{m.text}</p>
          </article>
        ))}
      </div>
      {user ? (
        <form onSubmit={send}>
          {error && <p className="error" role="alert">{error}{wait > 0 && ` Try again in ${wait}s.`}</p>}
          <div className="composer">
            <label className="sr-only" htmlFor="chat-text">Message</label>
            <input id="chat-text" ref={input} value={text} maxLength={300} autoComplete="off" placeholder="Message the crowd" onChange={(e) => setText(e.target.value)} />
            <button type="submit" className="button" disabled={!text.trim() || sending || wait > 0 || !online} aria-label="Send message"><Icon name="send" /></button>
          </div>
        </form>
      ) : (
        <p className="join"><Link to="/login" state={{ from: `/match/${matchId}` }}>Log in</Link> to join the chat.</p>
      )}
    </div>
  );
}
