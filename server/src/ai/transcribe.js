/**
 * Turns a spoken question into text, for browsers whose own speech recognition does not work
 * (Brave blocks it, Firefox has none). The recording is passed on and never stored.
 */
const EXTENSION = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mpeg': 'mp3' };
const HINT = 'A question about a cricket match. Players:';
export const AUDIO_TYPES = Object.keys(EXTENSION);

export class Transcriber {
  constructor({ key = process.env.GROQ_API_KEY, model = process.env.GROQ_VOICE_MODEL || 'whisper-large-v3-turbo', fetchImpl = fetch } = {}) {
    this.key = key;
    this.model = model;
    this.fetch = fetchImpl;
  }

  get available() {
    return Boolean(this.key);
  }

  /** Resolves to the words heard, '' if nobody spoke, and throws if the service failed. */
  async text(audio, type, names = []) {
    const mime = type.split(';')[0].trim().toLowerCase();
    const form = new FormData();
    form.append('file', new Blob([audio], { type: mime }), `question.${EXTENSION[mime]}`);
    form.append('model', this.model);
    form.append('language', 'en');
    form.append('temperature', '0');
    form.append('response_format', 'verbose_json');
    // Spelling hints, so "Bumrah" does not come back as "boom rah". The service reads about 200 words.
    form.append('prompt', `${HINT} ${names.join(', ')}.`.slice(0, 600));
    const res = await this.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.key}` },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    // Given silence the model makes words up, but often says that it probably heard none.
    const spoken = body.segments ? body.segments.filter((s) => !(s.no_speech_prob > 0.6)).map((s) => s.text).join('') : body.text || '';
    const heard = spoken.trim().slice(0, 300);
    return HINT.includes(heard.replace(/[.?!]+$/, '')) ? '' : heard; // it can also read the hint back
  }
}
