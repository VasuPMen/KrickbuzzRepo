import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { previewLineUp } from '@krikbuzz/shared';
import { AdminOnly } from '../components/AdminOnly.jsx';
import { Scoreboard } from '../components/Scoreboard.jsx';
import { QuestionDesk } from '../components/QuestionDesk.jsx';
import { Leaderboard } from '../components/Predict.jsx';
import { ScoringPad, UndoLast } from '../components/ScoringPad.jsx';
import { Panel, Tabs } from '../components/Tabs.jsx';
import { api } from '../lib/api.js';
import { useTitle } from '../lib/hooks.js';
import { useMatch } from '../lib/useMatch.js';
import { useQuestions } from '../lib/useQuestions.js';

const SECTIONS = [{ id: 'live', label: 'Scoring' }, { id: 'predict', label: 'Predictions' }];

export function OperatePage() {
  const { id } = useParams();
  return <AdminOnly><Operate key={id} id={id} /></AdminOnly>;
}

/** Everything the operator does to one match: toss, scoring, undo, end, delete. */
function Operate({ id }) {
  const navigate = useNavigate();
  // In the address, so a refresh keeps the operator where they were.
  const [params, setParams] = useSearchParams();
  const section = SECTIONS.some((s) => s.id === params.get('section')) ? params.get('section') : 'live';
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(null); // 'end' | 'delete'
  const [resync, setResync] = useState(0);
  const [board, setBoard] = useState(null);
  const asked = useQuestions(id, resync);
  const again = () => setResync((n) => n + 1);
  const { phase, error, match, game, connection, viewers, retry } = useMatch(id, {
    question: ({ question, leaderboard }) => {
      asked.upsert(question);
      if (leaderboard) setBoard(leaderboard);
    },
    over_scored: ({ leaderboard }) => { if (leaderboard) setBoard(leaderboard); },
    question_removed: (event) => asked.remove(event.id),
    undo: again,
    resync: again,
  });
  useTitle(`Scoring${match ? `: ${match.title}` : ''} | Krikbuzz Live`);

  const notify = useCallback((text, tone = '') => setToast({ text, tone, at: Date.now() }), []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  if (phase === 'loading') return <main id="main" className="page operate"><div className="skeleton lines" role="status" aria-label="Loading match" /></main>;
  if (phase === 'error' || !match.manual) {
    return (
      <main id="main" className="page narrow">
        <div className="empty">
          <h1>{phase === 'error' ? 'The match did not load' : 'This match scores itself'}</h1>
          <p>{phase === 'error' ? error.message : 'It is the simulated demo, so there is nothing to enter.'}</p>
          {phase === 'error' && error.status !== 404 ? <button type="button" className="button" onClick={retry}>Try again</button> : <Link className="button" to="/">All matches</Link>}
        </div>
      </main>
    );
  }

  const online = connection === 'live';
  const view = previewLineUp(game, match.lineup);
  const act = async (path, body, method = 'POST') => {
    setBusy(true);
    try {
      await api(`/matches/${id}${path}`, { method, body });
      setConfirming(null);
      return true;
    } catch (err) {
      notify(err.message, 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main" className="page operate">
      <Tabs className="sections" label="Match sections" tabs={SECTIONS} active={section} onChange={(s) => { setParams({ section: s }, { replace: true }); window.scrollTo({ top: 0 }); }} />
      {/* Closed sections stay mounted, so a half-entered wicket or prediction is still there on return. */}
      <Panel id="live" active={section === 'live'}>
        <Scoreboard match={match} game={view} connection={connection} viewers={viewers} />
        {match.status === 'upcoming' && <Toss match={match} disabled={!online || busy} onStart={(body) => act('/start', body)} />}
        {match.status === 'live' && <ScoringPad match={match} game={game} online={online} notify={notify} />}
        {match.status === 'completed' && (
          <section className="pad">
            <h2>{match.abandoned ? 'Match abandoned, no result' : game.result?.text}</h2>
            {!match.abandoned && <UndoLast last={game.lastBall} disabled={!online || busy} onUndo={() => act('/undo', { seq: game.lastSeq })} />}
          </section>
        )}
        <div className="actions manage">
          {match.status === 'upcoming' && <Link className="button ghost" to={`/operate/${id}/edit`}>Edit teams and details</Link>}
          {match.status === 'live' && <button type="button" className="button ghost" onClick={() => setConfirming('end')}>End without a result</button>}
          <button type="button" className="button ghost" onClick={() => setConfirming('delete')}>Delete match</button>
        </div>
        {confirming && (
          <div className="confirm" role="alertdialog" aria-label={confirming === 'end' ? 'End match' : 'Delete match'}>
            <p>{confirming === 'end'
              ? 'End this match with no result? You cannot score it again afterwards.'
              : `Delete ${match.title}, with its score, predictions and chat? This cannot be undone.`}
            </p>
            <div className="actions">
              {confirming === 'end'
                ? <button type="button" className="button danger" disabled={busy} onClick={() => act('/end')}>End match</button>
                : <button type="button" className="button danger" disabled={busy} onClick={async () => { if (await act('', undefined, 'DELETE')) navigate('/', { replace: true }); }}>Delete match</button>}
              <button type="button" className="button ghost" autoFocus onClick={() => setConfirming(null)}>Keep it</button>
            </div>
          </div>
        )}
      </Panel>
      <Panel id="predict" active={section === 'predict'}>
        <QuestionDesk match={match} game={game} questions={asked.questions} online={online} notify={notify} />
        <Leaderboard matchId={id} live={board} resync={resync} empty="Nobody has scored yet. Fans appear here once a prediction is finished." />
      </Panel>
      <div className="toast-area" role="status" aria-live="polite">
        {toast && <p key={toast.at} className={`toast ${toast.tone}`}>{toast.text}</p>}
      </div>
    </main>
  );
}

function Toss({ match, disabled, onStart }) {
  const [tossWinner, setWinner] = useState('');
  const [decision, setDecision] = useState('');
  return (
    <form className="pad" onSubmit={(e) => { e.preventDefault(); onStart({ tossWinner, decision }); }}>
      <h2>Toss</h2>
      <div className="pair">
        <div>
          <label htmlFor="winner">Won by</label>
          <select id="winner" required value={tossWinner} onChange={(e) => setWinner(e.target.value)}>
            <option value="">Choose team</option>
            {match.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="decision">Chose to</label>
          <select id="decision" required value={decision} onChange={(e) => setDecision(e.target.value)}>
            <option value="">Choose</option><option value="bat">Bat first</option><option value="bowl">Bowl first</option>
          </select>
        </div>
      </div>
      <button type="submit" className="button" disabled={disabled}>Start match</button>
    </form>
  );
}
