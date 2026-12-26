import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { currentInnings, formatOvers, previewLineUp } from '@krikbuzz/shared';
import { AdminPanel } from '../components/AdminPanel.jsx';
import { Ask } from '../components/Ask.jsx';
import { Chat, mergeMessages } from '../components/Chat.jsx';
import { Feed } from '../components/Feed.jsx';
import { Leaderboard, Predict } from '../components/Predict.jsx';
import { Scoreboard } from '../components/Scoreboard.jsx';
import { Scorecard } from '../components/Scorecard.jsx';
import { Panel, Tabs } from '../components/Tabs.jsx';
import { WicketAlerts } from '../components/WicketAlerts.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { wearing } from '../lib/kit.js';
import { px, useMediaQuery, useTitle } from '../lib/hooks.js';
import { useMatch } from '../lib/useMatch.js';
import { useQuestions } from '../lib/useQuestions.js';

const TABS = [{ id: 'live', label: 'Live' }, { id: 'card', label: 'Scorecard' }, { id: 'predict', label: 'Predict' }, { id: 'chat', label: 'Chat' }, { id: 'ask', label: 'Ask' }];
const SECTIONS = [
  { id: 'section-live', icon: 'live', label: 'Live & Scorecard' },
  { id: 'section-predict', icon: 'predict', label: 'Predict' },
  { id: 'section-chat', icon: 'chat', label: 'Chat' },
  { id: 'section-ask', icon: 'ask', label: 'Ask' },
];

export function MatchPage() {
  const { id } = useParams();
  return <MatchCentre key={id} id={id} />;
}

function MatchCentre({ id }) {
  const { user } = useAuth();
  const wide = useMediaQuery('(min-width: 900px)'); // three sections instead of five tabs
  const [tab, setTab] = useState('live'); // phone: one of five
  const [section, setSection] = useState('section-live'); // wider screens: one of four
  const [messages, setMessages] = useState([]);
  const [unread, setUnread] = useState(false);
  const [summaries, setSummaries] = useState([]);
  const [settled, setSettled] = useState(null);
  const [board, setBoard] = useState(null);
  const [resync, setResync] = useState(0);
  const [toast, setToast] = useState(null);
  const [statusOverride, setStatusOverride] = useState(null);

  const notify = useCallback((text, tone = '') => setToast({ text, tone, at: Date.now() }), []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const asked = useQuestions(id, resync);
  const chatOpen = wide ? section === 'section-chat' : tab === 'chat';
  const live = useMatch(id, {
    chat: ({ message }) => {
      setMessages((m) => mergeMessages(m, [message]));
      if (!chatOpen && message.userId !== user?.id) setUnread(true);
    },
    over_scored: (event) => {
      setSettled(event);
      if (event.leaderboard) setBoard(event.leaderboard);
    },
    question: ({ question, leaderboard }) => {
      const old = asked.questions?.find((q) => q.id === question.id);
      if (!old && question.status === 'open') notify(`New prediction: ${question.text}`);
      if (old?.mine && question.status === 'settled') {
        const won = old.mine.option === question.answer;
        notify(won ? `${question.text} You were right, ${question.points} points!` : `${question.text} ${question.answer === null ? `There ${question.result === 1 ? 'was' : 'were'} ${question.result}, so nobody was right` : `The answer was ${question.options[question.answer]}`}.`, won ? 'good' : '');
      }
      asked.upsert(question);
      if (leaderboard) setBoard(leaderboard);
    },
    question_removed: (event) => asked.remove(event.id),
    undo: () => {
      setSettled(null);
      setResync((n) => n + 1);
    },
    summary: ({ summary }) => setSummaries((s) => [summary, ...s]),
    resync: ({ missed }) => {
      setResync((n) => n + 1);
      if (missed) notify(`Back online. Caught up on ${missed} ${missed === 1 ? 'ball' : 'balls'}.`, 'good');
    },
  });
  useEffect(() => { if (chatOpen) setUnread(false); }, [chatOpen]);
  useEffect(() => {
    if (!resync) return;
    api(`/matches/${id}/summaries`).then((res) => setSummaries(res.summaries)).catch(() => {});
  }, [id, resync]);

  const { phase, error, game, balls, connection, viewers } = live;
  const match = useMemo(() => {
    if (!live.match) return null;
    // Balls arriving is better proof of a live match than the details loaded earlier.
    const status = statusOverride || live.match.status;
    return { ...live.match, status };
  }, [live.match, statusOverride]);
  useEffect(() => setStatusOverride(null), [live.match]);

  // The board and scorecard include a batter or bowler from the moment the operator picks them.
  const view = useMemo(() => game && previewLineUp(game, live.match?.lineup), [game, live.match?.lineup]);
  const inn = view && currentInnings(view);
  const shortScore = inn ? `${inn.battingTeam} ${inn.runs}/${inn.wickets} (${formatOvers(inn.legalBalls)})` : null;
  useTitle(shortScore ? `${shortScore} | Krikbuzz Live` : 'Krikbuzz Live');

  // Once the board scrolls away, keep the score in view.
  const boardRef = useRef(null);
  // Chat and Ask need the height, so bring them fully into view. Others only go back up from far down a long feed.
  const opened = useRef(section);
  useLayoutEffect(() => {
    if (opened.current === section) return;
    opened.current = section;
    const panel = document.getElementById(`panel-${section}`);
    if (panel && (section === 'section-chat' || section === 'section-ask' || panel.getBoundingClientRect().top < px(142))) panel.scrollIntoView();
  }, [section]);
  const [boardGone, setBoardGone] = useState(false);
  useEffect(() => {
    if (!boardRef.current) return undefined;
    const observer = new IntersectionObserver(([e]) => setBoardGone(!e.isIntersecting), { rootMargin: `${-px(wide ? 140 : 60)}px 0px 0px` });
    observer.observe(boardRef.current);
    return () => observer.disconnect();
  }, [phase, wide]);

  // The scorecard stays beside a long feed. One taller than the screen scrolls until its last line shows.
  useEffect(() => {
    const card = wide && document.getElementById('panel-card');
    if (!card) return undefined;
    const place = () => card.style.setProperty('--keep', `${Math.min(px(158), window.innerHeight - card.offsetHeight - 16)}px`);
    const observer = new ResizeObserver(place);
    observer.observe(card);
    window.addEventListener('resize', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); };
  }, [phase, wide]);

  if (phase === 'error') {
    const missing = error.status === 404;
    return (
      <main id="main" className="page narrow">
        <div className="empty">
          <h1>{missing ? 'No such match' : 'The match did not load'}</h1>
          <p>{missing ? 'The link may be old. Pick a match from the list.' : error.message}</p>
          {missing ? <Link className="button" to="/">All matches</Link> : <button type="button" className="button" onClick={live.retry}>Try again</button>}
        </div>
      </main>
    );
  }
  if (phase === 'loading') {
    return (
      <main id="main" className="match">
        <div className="board bleed skeleton-board" role="status" aria-label="Loading match" />
        <div className="cols"><div><div className="skeleton lines" /><div className="skeleton lines" /></div></div>
      </main>
    );
  }

  // This page is for fans. An operator works on the match instead.
  if (user?.role === 'admin' && match.manual) return <Navigate to={`/operate/${id}`} replace />;

  const online = connection === 'live';
  // Phone: every panel has its own tab. Wider screens: one tab opens a section, some with two panels side by side.
  const pane = (panel, label) => (wide ? { label } : { active: panel === tab });
  const group = (name) => (wide ? { role: 'tabpanel', id: `panel-${name}`, 'aria-labelledby': `tab-${name}`, hidden: section !== name } : {});
  const withBadge = (tabs, on) => tabs.map((t) => (t.id === on && unread ? { ...t, badge: 'New messages' } : t));
  const loadBefore = connection !== 'live' && balls.length > 0;

  return (
    <main id="main" className="match wears" style={wearing(game)}>
      {!wide && <div className={`mini-score ${boardGone && shortScore ? 'show' : ''}`} aria-hidden="true">{shortScore}</div>}
      <Announcer balls={balls} />
      <Scoreboard ref={boardRef} bleed match={match} game={view} connection={connection} viewers={viewers} compact={!wide && tab !== 'live'}>
        <WicketAlerts matchId={id} notify={notify} />
      </Scoreboard>
      {wide && (
        <div className="bar">
          <span className={`bar-score ${boardGone && shortScore ? 'show' : ''}`} aria-hidden="true">{shortScore}</span>
          <Tabs className="sections" label="Match" tabs={withBadge(SECTIONS, 'section-chat')} active={section} onChange={setSection} />
        </div>
      )}
      <div className="cols">
        {loadBefore && (
          <p className="banner" role="status">
            {connection === 'offline' ? "You're offline. This is the last score we have; every ball you miss will be filled in." : 'Connecting to the live feed.'}
          </p>
        )}
        {!match.manual && <p className="banner">This is a simulated demo match with made-up teams.</p>}
        {user?.role === 'admin' && !match.manual && <AdminPanel matchId={id} status={match.status} onChanged={setStatusOverride} notify={notify} />}
        <div className="pair pair-live" {...group('section-live')}>
          <Panel id="live" {...pane('live', 'Live')}><Feed balls={balls} game={game} summaries={summaries} status={match.status} /></Panel>
          <Panel id="card" {...pane('card', 'Scorecard')}><Scorecard game={view} /></Panel>
        </div>
        <div className="pair-predict" {...group('section-predict')}>
          <Panel id="predict" {...pane('predict', 'Predict')}>
            <Predict matchId={id} match={match} game={game} settled={settled} resync={resync} notify={notify} online={online} questions={asked.questions} setMyAnswer={asked.setMine} />
            <Leaderboard matchId={id} live={board} resync={resync} game={game.game} loop={match.loop} />
          </Panel>
        </div>
        <div className="talk" {...group('section-chat')}>
          <Panel id="chat" {...pane('chat', 'Chat')}>
            <Chat matchId={id} messages={messages} setMessages={setMessages} resync={resync} active={chatOpen} online={online} />
          </Panel>
        </div>
        <div className="talk" {...group('section-ask')}>
          <Panel id="ask" {...pane('ask', 'Ask')}><Ask matchId={id} online={online} /></Panel>
        </div>
      </div>
      {!wide && <Tabs className="bottom" label="Match" tabs={withBadge(TABS, 'chat')} active={tab} onChange={(t) => { setTab(t); window.scrollTo({ top: 0 }); }} />}
      <div className="toast-area" role="status" aria-live="polite">
        {toast && <p key={toast.at} className={`toast ${toast.tone}`}>{toast.text}</p>}
      </div>
    </main>
  );
}

/** Screen readers hear wickets, boundaries and the end of each over; every ball would be too much. */
function Announcer({ balls }) {
  const [text, setText] = useState('');
  const seen = useRef(balls.length ? balls[balls.length - 1].seq : 0);
  useEffect(() => {
    const last = balls[balls.length - 1];
    if (!last || last.seq < seen.current) seen.current = last ? last.seq : 0; // a ball was taken back
    if (!last || last.seq === seen.current) return;
    seen.current = last.seq;
    const score = `${last.score.runs} for ${last.score.wickets}`;
    if (last.closes) setText(`Innings over. ${score}.`);
    else if (last.wicket) setText(`Wicket. ${last.wicket.playerOut.name} out, ${last.wicket.kind}. ${score}.`);
    else if (last.boundary) setText(`${last.boundary === 4 ? 'Four' : 'Six'} by ${last.striker.name}. ${score}.`);
    else if (last.overComplete) setText(`End of over ${last.over + 1}. ${score}.`);
  }, [balls]);
  return <p className="sr-only" role="status" aria-live="polite">{text}</p>;
}
