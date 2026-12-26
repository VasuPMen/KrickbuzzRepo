const synth = window.speechSynthesis;
export const canSpeak = Boolean(synth);
synth?.getVoices(); // the list loads in the background; asking early has it ready in time

/** An Indian English voice if the device has one, else any English one. One stored on the device works in every browser. */
export function pickVoice(voices) {
  const score = (v) => {
    const lang = v.lang.replace('_', '-').toLowerCase();
    if (!lang.startsWith('en')) return 0;
    return (lang === 'en-in' ? 4 : 1) + (v.localService ? 2 : 0);
  };
  return [...voices].sort((a, b) => score(b) - score(a)).find((v) => score(v) > 0) ?? null;
}

let current; // Chrome can drop an utterance nobody holds on to, cutting it off
export function say(text) {
  if (!canSpeak) return;
  synth.cancel();
  current = new SpeechSynthesisUtterance(text.replace(/(\d+)\/(\d+)/g, '$1 for $2'));
  const voice = pickVoice(synth.getVoices());
  if (voice) current.voice = voice;
  current.lang = voice?.lang ?? 'en-IN';
  // Straight after cancel() some browsers swallow the next sentence.
  setTimeout(() => { synth.resume(); synth.speak(current); }, 60);
}

export const hush = () => synth?.cancel();
