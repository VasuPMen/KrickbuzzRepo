const LONGEST_MS = 12_000;
const PAUSE_MS = 1300; // this much quiet after speech means the question is finished
const GIVE_UP_MS = 6000;
const LOUD = 0.015;

export const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

/** Records one spoken question and stops by itself when the speaker does. `done` gets a Blob, or null if nothing was said. */
export async function recordQuestion(done) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32_000 });
  const chunks = [];
  let spoke = false;
  let cancelled = false;
  let context;
  let timer;

  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    context?.close();
    if (!cancelled) done(spoke && chunks.length ? new Blob(chunks, { type: recorder.mimeType }) : null);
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
    if (level() > LOUD) { spoke = true; lastLoud = now; }
    if (now - started > LONGEST_MS || (spoke ? now - lastLoud > PAUSE_MS : now - started > GIVE_UP_MS)) stop();
  }, 100);
  return { stop, abort() { cancelled = true; stop(); } };
}
