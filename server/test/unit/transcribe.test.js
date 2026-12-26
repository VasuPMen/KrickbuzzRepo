import { describe, expect, it, vi } from 'vitest';
import { Transcriber } from '../../src/ai/transcribe.js';

const replying = (body, ok = true) => vi.fn(async () => ({ ok, status: ok ? 200 : 429, json: async () => body, text: async () => 'busy' }));

describe('voice questions', () => {
  it('sends the recording with the players as spelling hints', async () => {
    const fetchImpl = replying({ text: ' Who is the top scorer?' });
    const heard = await new Transcriber({ key: 'k', fetchImpl }).text(Buffer.from('sound'), 'audio/webm;codecs=opus', ['Virat Kohli']);
    expect(heard).toBe('Who is the top scorer?');
    const { body } = fetchImpl.mock.calls[0][1];
    expect(body.get('file').name).toBe('question.webm');
    expect(body.get('prompt')).toContain('Virat Kohli');
  });
  it('ignores words made up from silence', async () => {
    const fetchImpl = replying({ text: 'Thank you.', segments: [{ text: 'Thank you.', no_speech_prob: 0.9 }] });
    expect(await new Transcriber({ key: 'k', fetchImpl }).text(Buffer.from('x'), 'audio/mp4')).toBe('');
  });
  it('reports a failure, and is off without a key', async () => {
    await expect(new Transcriber({ key: 'k', fetchImpl: replying({}, false) }).text(Buffer.from('x'), 'audio/mp4')).rejects.toThrow('429');
    expect(new Transcriber({ key: '' }).available).toBe(false);
  });
});
