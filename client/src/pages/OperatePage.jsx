import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { closeInnings, currentInnings, previewLineUp } from '@krikbuzz/shared';
import { AdminOnly } from '../components/AdminOnly.jsx';
import { Scoreboard } from '../components/Scoreboard.jsx';
import { QuestionDesk } from '../components/QuestionDesk.jsx';
import { Leaderboard } from '../components/Predict.jsx';
import { hasLineups, Lineups } from '../components/Lineups.jsx';
import { ScoringPad, UndoLast } from '../components/ScoringPad.jsx';
import { Panel, Tabs } from '../components/Tabs.jsx';
import { wearing } from '../lib/kit.js';
import { api } from '../lib/api.js';
import { useTitle } from '../lib/hooks.js';
import { useMatch } from '../lib/useMatch.js';
import { useQuestions } from '../lib/useQuestions.js';

const SECTIONS = [{ id: 'live', label: 'Scoring' }, { id: 'predict', label: 'Predictions' }];

export function OperatePage() {
  const { id } = useParams();
  return <AdminOnly><Operate key={id} id={id} /></AdminOnly>;
}

/** Everything the operator does to one match: toss, scoring, undo, ending it, predictions. */
function Operate({ id }) {
  // In the address, so a refresh keeps the operator where they were.
  const [params, setParams] = useSearchParams();
  const section = SECTIONS.some((s) => s.id === params.get('section')) ? params.get('section') : 'live';
  const navigate = useNavigate();
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false); // correcting lineups before the first ball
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
      return true;
    } catch (err) {
      notify(err.message, 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const missing = !hasLineups(match.teams);
  const early = !game.lastSeq && ['upcoming', 'live'].includes(match.status);
  const beforeToss = early && !match.toss; // a match can go live by its start time before the toss is entered
  const lineups = early && (missing || changing) && (
    <Lineups
      teams={match.teams}
      disabled={!online || busy}
      onSave={(players) => act('/players', { players }, 'PUT')}
      onCancel={missing ? undefined : () => setChanging(false)}
    />
  );

  return (
    <main id="main" className="wears" style={wearing(game)}>
      <div className="bar">
      <Tabs className="sections" label="Match sections" tabs={SECTIONS} active={section} onChange={(s) => { setParams({ section: s }, { replace: true }); window.scrollTo({ top: 0 }); }} />
      </div>
      <div className="page operate">
      {/* Closed sections stay mounted, so a half-entered wicket or prediction is still there on return. */}
      <Panel id="live" active={section === 'live'}>
        <Scoreboard match={match} game={view} connection={connection} viewers={viewers} />
        <div className="work">
        {beforeToss && <Toss match={match} disabled={!online || busy} onStart={(body) => act('/start', body)} />}
        {lineups}
        {match.status === 'live' && match.toss && !lineups && <ScoringPad match={match} game={game} online={online} notify={notify} />}
        {match.status === 'completed' && (
          <section className="pad">
            <h2>{match.abandoned ? 'Match abandoned, no result' : game.result?.text}</h2>
            {!match.abandoned && <UndoLast last={game.lastBall} disabled={!online || busy} onUndo={() => act('/undo', { seq: game.lastSeq })} />}
          </section>
        )}
        {early && !lineups && <div className="actions manage"><button type="button" className="button ghost" onClick={() => setChanging(true)}>Change lineups</button></div>}
        {beforeToss && <div className="actions manage"><Link className="button ghost" to={`/operate/${id}/edit`}>Edit teams and details</Link></div>}
        {match.status === 'live' && (
          <EndPlay
            game={game}
            disabled={!online || busy}
            onEndInnings={() => act('/end-innings', { seq: game.lastSeq })}
            onNoResult={() => act('/end')}
            onEnded={() => navigate('/?show=finished', { replace: true })}
          />
        )}
        </div>
      </Panel>
      <Panel id="predict" active={section === 'predict'}>
        <div className="work">
        <QuestionDesk match={match} game={game} questions={asked.questions} online={online} notify={notify} />
        </div>
        <Leaderboard matchId={id} live={board} resync={resync} empty="Nobody has scored yet. Fans appear here once a prediction is finished." />
      </Panel>
      <div className="toast-area" role="status" aria-live="polite">
        {toast && <p key={toast.at} className={`toast ${toast.tone}`}>{toast.text}</p>}
      </div>
      </div>
    </main>
  );
}

/** End innings, End match, and the question each one asks first. */
function EndPlay({ game, disabled, onEndInnings, onNoResult, onEnded }) {
  const [asking, setAsking] = useState(null); // 'innings' | 'match'
  const last = currentInnings(game);
  const inn = last && !last.complete ? last : null;
  const name = (teamId) => game.teams.find((t) => t.id === teamId).name;
  // What the scores as they stand would mean, from the same rules the server uses.
  const result = inn?.number === 2 ? closeInnings(game).result.text : null;
  const run = async (work, ends) => {
    if (!(await work())) return;
    setAsking(null);
    if (ends) onEnded(); // the match is over, so show it among the finished ones
  };
  const innings = asking === 'innings' && inn;

  return (
    <>
      <div className="actions manage">
        <button type="button" className="button ghost" disabled={disabled || !inn} onClick={() => setAsking('innings')}>End innings</button>
        <button type="button" className="button ghost" disabled={disabled} onClick={() => setAsking('match')}>End match</button>
      </div>
      {(innings || asking === 'match') && (
        <div className="confirm" role="alertdialog" aria-label={innings ? 'End innings' : 'End match'}>
          {innings && (
            <p>
              End the {name(inn.battingTeam)} innings at {inn.runs}/{inn.wickets}? {result
                ? `That ends the match: ${result}.`
                : `${name(inn.bowlingTeam)} will need ${inn.runs + 1} to win.`}
            </p>
          )}
          {!innings && <p>{result ? `End the match now? On the scores so far: ${result}.` : 'End the match with no result? The second side has not batted, so nobody can win.'} {result ? 'If you choose no result, you' : 'You'} cannot score it again afterwards.</p>}
          <div className="actions">
            {innings && <button type="button" className="button danger" disabled={disabled} onClick={() => run(onEndInnings, Boolean(result))}>End innings</button>}
            {!innings && result && <button type="button" className="button danger" disabled={disabled} onClick={() => run(onEndInnings, true)}>End with this result</button>}
            {!innings && <button type="button" className={`button ${result ? 'ghost' : 'danger'}`} disabled={disabled} onClick={() => run(onNoResult, true)}>{result ? 'No result' : 'End match'}</button>}
            <button type="button" className="button ghost" autoFocus onClick={() => setAsking(null)}>Keep playing</button>
          </div>
        </div>
      )}
    </>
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
      <button type="submit" className="button" disabled={disabled}>{match.status === 'live' ? 'Save toss' : 'Start match'}</button>
    </form>
  );
}
