import { useEffect, useRef, useState } from 'react';
import { api, storage } from '../lib/api.js';
import { Icon } from './Icon.jsx';

const IDEAS = ['Who is the top scorer?', 'Who is the best bowler?', 'What happened in the last over?', 'How big is this partnership?', 'How many sixes so far?'];
const SOURCE = { ai: "Worded by AI, checked against this match's scorecard", data: 'Straight from the scorecard', refused: null };
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const canSpeak = 'speechSynthesis' in window;

export function Ask({ matchId, online }) {
  const [thread, setThread] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const [aloud, setAloud] = useState(() => storage.get('kb:aloud') ?? false);
  const recognition = useRef(null);
  const end = useRef(null);

  useEffect(() => () => {
    recognition.current?.abort();
    if (canSpeak) window.speechSynthesis.cancel();
  }, []);
  useEffect(() => { if (thread.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [thread]);

  const say = (answer) => {
    if (!canSpeak) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(answer.replace(/(\d+)\/(\d+)/g, '$1 for $2'));
    utterance.lang = 'en-IN';
    window.speechSynthesis.speak(utterance);
  };

  const ask = async (question, spoken = false) => {
    const q = question.trim();
    if (!q || busy) return;
    const id = crypto.randomUUID?.() ?? String(Math.random());
    setBusy(true);
    setText('');
    setThread((t) => [...t, { id, q }]);
    const finish = (patch) => setThread((t) => t.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    try {
      const res = await api(`/matches/${matchId}/ask`, { method: 'POST', body: { question: q } });
      finish({ a: res.answer, source: res.source });
      if (spoken || aloud) say(res.answer);
    } catch (err) {
      finish({ error: err.message });
    } finally {
      setBusy(false);
    }
  };

  const listen = () => {
    if (listening) { recognition.current.stop(); return; }
    setVoiceError(null);
    const rec = new Recognition();
    recognition.current = rec;
    rec.lang = 'en-IN';
    rec.interimResults = true;
    let heard = '';
    rec.onresult = (e) => {
      heard = Array.from(e.results).map((r) => r[0].transcript).join('');
      setText(heard);
    };
    rec.onerror = (e) => {
      if (e.error === 'aborted') return;
      setVoiceError({
        'not-allowed': 'The microphone is blocked. Allow it for this site, or type your question.',
        'no-speech': "I didn't hear anything. Tap the microphone and try again.",
      }[e.error] || 'Voice is not working right now. Type your question instead.');
    };
    rec.onend = () => {
      setListening(false);
      if (heard) ask(heard, true);
    };
    try {
      rec.start();
      setListening(true);
    } catch {
      setVoiceError('Voice is not working right now. Type your question instead.');
    }
  };

  const toggleAloud = () => {
    const next = !aloud;
    setAloud(next);
    storage.set('kb:aloud', next);
    if (!next && canSpeak) window.speechSynthesis.cancel();
  };

  return (
    <div className="ask">
      <div className="row">
        <h2>Ask the match</h2>
        {canSpeak && (
          <button type="button" className="icon-button" aria-pressed={aloud} onClick={toggleAloud} aria-label="Read answers aloud" title="Read answers aloud">
            <Icon name={aloud ? 'sound' : 'mute'} />
          </button>
        )}
      </div>
      <p className="muted">Answers come only from this match's scorecard. If it isn't there, you'll be told so.</p>
      <div className="qa" aria-live="polite">
        {thread.map((t) => (
          <article key={t.id}>
            <p className="q">{t.q}</p>
            {t.a && <p className="a">{t.a}{SOURCE[t.source] && <small>{SOURCE[t.source]}</small>}</p>}
            {t.error && <p className="a error">{t.error}</p>}
            {!t.a && !t.error && <p className="a thinking" role="status">Checking the scorecard</p>}
          </article>
        ))}
        <div ref={end} />
      </div>
      <div className="ideas">
        {IDEAS.filter((i) => !thread.some((t) => t.q === i)).slice(0, thread.length ? 2 : 5).map((i) => (
          <button key={i} type="button" disabled={busy || !online} onClick={() => ask(i)}>{i}</button>
        ))}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label className="sr-only" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={text} maxLength={300} autoComplete="off" placeholder={listening ? 'Listening' : 'Ask about this match'} onChange={(e) => setText(e.target.value)} />
        {Recognition && (
          <button type="button" className={`icon-button ${listening ? 'listening' : ''}`} aria-pressed={listening} disabled={!online || busy} onClick={listen} aria-label={listening ? 'Stop listening' : 'Ask by voice'}>
            <Icon name="mic" />
          </button>
        )}
        <button type="submit" className="button" disabled={!text.trim() || busy || !online} aria-label="Ask"><Icon name="send" /></button>
      </form>
      {voiceError && <p className="error" role="alert">{voiceError}</p>}
    </div>
  );
}
