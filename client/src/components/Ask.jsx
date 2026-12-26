import { useEffect, useRef, useState } from 'react';
import { api, storage } from '../lib/api.js';
import { canRecord, recordQuestion } from '../lib/recorder.js';
import { canSpeak, hush, say } from '../lib/speech.js';
import { Icon } from './Icon.jsx';

const IDEAS = ['Who is the top scorer?', 'Who is the best bowler?', 'What happened in the last over?', 'How big is this partnership?', 'How many sixes so far?'];
const SOURCE = { ai: "Worded by AI, checked against this match's scorecard", data: 'Straight from the scorecard', refused: null };
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let browserHears = Boolean(Recognition);
const BLOCKED = 'The microphone is blocked. Allow it for this site, or type your question.';
const SILENT = "I didn't hear anything. Tap the microphone and try again.";
const BROKEN = 'Voice is not working right now. Type your question instead.';

export function Ask({ matchId, online }) {
  const [thread, setThread] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const [aloud, setAloud] = useState(() => storage.get('kb:aloud') ?? false);
  const voice = useRef(null); // whatever is listening now
  const gone = useRef(false);
  const end = useRef(null);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      voice.current?.abort();
      hush();
    };
  }, []);
  useEffect(() => { if (thread.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [thread]);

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

  const hearBrowser = () => {
    const rec = new Recognition();
    voice.current = rec;
    rec.lang = 'en-IN';
    rec.interimResults = true;
    let heard = '';
    let failed = false;
    rec.onresult = (e) => {
      heard = Array.from(e.results).map((r) => r[0].transcript).join('');
      setText(heard);
    };
    rec.onerror = (e) => {
      if (e.error === 'aborted') return;
      if (e.error === 'not-allowed') setVoiceError(BLOCKED);
      else if (e.error === 'no-speech') setVoiceError(SILENT);
      else failed = true;
    };
    rec.onend = () => {
      if (gone.current) return;
      if (failed && !heard) {
        // Some browsers offer speech recognition but block the service behind it. Record instead, now and next time.
        browserHears = false;
        hearRecording();
        return;
      }
      setListening(false);
      if (heard) ask(heard, true);
    };
    rec.start();
  };

  const hearRecording = async () => {
    if (!canRecord) { setListening(false); setVoiceError(BROKEN); return; }
    try {
      const recording = await recordQuestion(async (audio) => {
        setListening(false);
        if (!audio) { setVoiceError('No sound is coming from the microphone. Check that it is not muted, then try again.'); return; }
        setBusy(true);
        try {
          const { text: heard } = await api(`/matches/${matchId}/voice`, { method: 'POST', body: audio });
          if (heard) await ask(heard, true);
          else setVoiceError(SILENT);
        } catch (err) {
          setVoiceError(err.message);
        } finally {
          setBusy(false);
        }
      });
      voice.current = recording;
      if (gone.current) recording.abort();
    } catch (err) {
      setListening(false);
      setVoiceError({ NotAllowedError: BLOCKED, NotFoundError: 'No microphone was found. Connect one, or type your question.' }[err.name] || BROKEN);
    }
  };

  const listen = () => {
    if (listening) { voice.current?.stop(); return; }
    setVoiceError(null);
    hush(); // or it would hear its own answer
    setListening(true);
    if (!browserHears) { hearRecording(); return; }
    try {
      hearBrowser();
    } catch {
      hearRecording();
    }
  };

  const toggleAloud = () => {
    const next = !aloud;
    setAloud(next);
    storage.set('kb:aloud', next);
    const last = thread.findLast((t) => t.a);
    if (!next) hush();
    else if (last) say(last.a);
  };

  return (
    <div className={`ask ${thread.length ? '' : 'fresh'}`}>
      <div className="talk-head">
        <i><Icon name="ask" size={22} /></i>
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
          <button key={i} type="button" disabled={busy || !online} onClick={() => ask(i)}>{i}<Icon name="send" size={18} /></button>
        ))}
      </div>
      {voiceError && <p className="error" role="alert">{voiceError}</p>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label className="sr-only" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={text} maxLength={300} autoComplete="off" placeholder={listening ? 'Listening' : 'Ask about this match'} onChange={(e) => setText(e.target.value)} />
        {(Recognition || canRecord) && (
          <button type="button" className={`icon-button ${listening ? 'listening' : ''}`} aria-pressed={listening} disabled={!online || busy} onClick={listen} aria-label={listening ? 'Stop listening' : 'Ask by voice'}>
            <Icon name="mic" />
          </button>
        )}
        <button type="submit" className="button" disabled={!text.trim() || busy || !online} aria-label="Ask"><Icon name="send" /></button>
      </form>
    </div>
  );
}
