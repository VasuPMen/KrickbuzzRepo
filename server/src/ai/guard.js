import { TEAMS } from '../engine/teams.js';

/**
 * Checks LLM text against the facts it was given. The rule: every number and every player or
 * team in the text must appear in those facts. If not, the text is thrown away and the caller
 * uses a sentence written by code instead.
 */
const WORDS = {
  zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90, hundred: 100, twice: 2, thrice: 3, double: 2, triple: 3,
  second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  century: 100, centuries: 100, fifties: 50, 'half-century': 50, 'hat-trick': 3, dozen: 12,
};
const WORD_PATTERN = new RegExp(`\\b(${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})\\b`, 'gi');

export function numbersIn(text) {
  const digits = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const words = (text.match(WORD_PATTERN) || []).map((w) => WORDS[w.toLowerCase()]);
  return [...digits, ...words];
}

const PLAYERS = Object.values(TEAMS).flatMap((t) => t.players.map((p) => p.name));
const TEAM_WORDS = Object.values(TEAMS).flatMap((t) => t.name.split(' '));
const NAME_PARTS = new Set([...PLAYERS.flatMap((n) => n.split(' ')), ...TEAM_WORDS].map((s) => s.toLowerCase()));

const wordsOf = (text) => new Set(text.toLowerCase().match(/[a-z]+/g) || []);

/** Returns null if the text is grounded, otherwise why it is not. */
export function findUngrounded(text, facts) {
  // Facts always write numbers as digits; "fours" or "maiden" in them must not license a 4.
  const allowedNumbers = new Set((facts.match(/\d+(?:\.\d+)?/g) || []).map(Number));
  for (const n of numbersIn(text)) if (!allowedNumbers.has(n)) return `number ${n}`;

  const factWords = wordsOf(facts);
  for (const w of wordsOf(text)) if (NAME_PARTS.has(w) && !factWords.has(w)) return `name ${w}`;

  // A capitalised pair such as "Some Player" that the facts never mention is an invented person.
  for (const pair of text.match(/\b[A-Z][a-z]+ [A-Z][a-z]+\b/g) || []) {
    const [a, b] = pair.toLowerCase().split(' ');
    if (!factWords.has(a) && !factWords.has(b)) return `name ${pair}`;
  }
  return null;
}

export function cleanLine(text, max) {
  if (typeof text !== 'string') return null;
  const line = text.replace(/\s+/g, ' ').trim().replace(/^["']|["']$/g, '');
  return line && line.length <= max ? line : null;
}
