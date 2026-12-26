const LONGEST_MS = 12_000;
const PAUSE_MS = 1300; // this much quiet after speech means the question is finished
const GIVE_UP_MS = 8000;
const QUIETEST_VOICE = 0.004;
const DEAD = 0.0002; // a muted microphone sends next to nothing

export const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

/** Records one spoken question and stops by itself when the speaker does. `done` gets a Blob, or null if the microphone gave no sound at all. */
export async function recordQuestion(done) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32_000 });
  const chunks = [];
  let spoke = false;
  let loudest = 0;
  let room = Infinity; // how loud it is when nobody speaks
  let cancelled = false;
  let context;
  let timer;

  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    context?.close();
    if (!cancelled) done(loudest > DEAD && chunks.length ? new Blob(chunks, { type: recorder.mimeType }) : null);
  };

  const started = Date.now();
  let lastLoud = started;
  let level = () => 1; // if loudness cannot be measured, only a tap or the time limit ends it
  try {
    context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    level = () => {
      if (context.state !== 'running') return 1;
      analyser.getFloatTimeDomainData(samples);
      return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
    };
  } catch { /* as above */ }

  recorder.start();
  timer = setInterval(() => {
    const now = Date.now();
    const heard = level();
    loudest = Math.max(loudest, heard);
    room = Math.min(Math.max(room, 0.0005) * 1.02, heard); // follows a noisy room up slowly, and a quiet one down at once
    // Microphones differ a lot, so speech is what stands out from the room and not one fixed level.
    if (heard > Math.max(QUIETEST_VOICE, room * 2.5)) { spoke = true; lastLoud = now; }
    if (now - started > LONGEST_MS || (spoke ? now - lastLoud > PAUSE_MS : now - started > GIVE_UP_MS)) stop();
  }, 100);
  return { stop, abort() { cancelled = true; stop(); } };
}
