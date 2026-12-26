import { beforeAll, expect, it, vi } from 'vitest';

let pickVoice;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis.window ?? {});
  ({ pickVoice } = await import('../src/lib/speech.js'));
});
const voice = (lang, localService) => ({ lang, localService });

it('reads answers in Indian English, else English, preferring a voice on the device', () => {
  const [us, usOnline, india, hindi] = [voice('en-US', true), voice('en-US', false), voice('en_IN', false), voice('hi-IN', true)];
  expect(pickVoice([hindi, usOnline, us, india])).toBe(india);
  expect(pickVoice([hindi, usOnline, us])).toBe(us);
  expect(pickVoice([hindi])).toBeNull();
});
