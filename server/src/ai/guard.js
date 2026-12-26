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
  century: 100, centuries: 100, fifties: 50, 'half-century': 50, 'half century': 50,
  'double century': 200, 'double hundred': 200, 'triple century': 300, 'triple hundred': 300, 'hat-trick': 3, dozen: 12,
};
const WORD_PATTERN = new RegExp(`\\b(${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})\\b`, 'gi');

export function numbersIn(text) {
  const digits = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  // In "1 six" the word is what was counted, not another number.
  const words = (text.replace(/(\d) (four|six)\b/gi, '$1').match(WORD_PATTERN) || []).map((w) => WORDS[w.toLowerCase()]);
  return [...digits, ...words];
}

const wordsOf = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{M}]+/gu) || []);

/** Every team and player in a match, for `names` below. */
export const namesIn = (teams) => teams.flatMap((t) => [t.name, ...t.players.map((p) => p.name)]);

/**
 * Returns null if the text is grounded, otherwise why it is not.
 * `names` are the people and teams of this match: one may appear only if the facts mention it.
 */
export function findUngrounded(text, facts, names = []) {
  // Facts always write numbers as digits; "fours" or "maiden" in them must not license a 4.
  const allowedNumbers = new Set((facts.match(/\d+(?:\.\d+)?/g) || []).map(Number));
  for (const n of numbersIn(text)) if (!allowedNumbers.has(n)) return `number ${n}`;

  const factWords = wordsOf(facts);
  const nameParts = new Set(names.flatMap((n) => [...wordsOf(n)]).filter((w) => w.length > 2));
  for (const w of wordsOf(text)) if (nameParts.has(w) && !factWords.has(w)) return `name ${w}`;

  // A capitalised word in mid-sentence is a name. If the facts never mention it, it is invented.
  for (const w of text.match(/(?<=[A-Za-z0-9,;:] )[A-Z][a-z]+/g) || []) {
    if (!factWords.has(w.toLowerCase())) return `name ${w}`;
  }
  return null;
}

/** The scorecard does not say whether a player is a he or a she, so a text must not either. */
export const guessesGender = (text) => /\b(he|she|his|her|hers|him|himself|herself)\b/i.test(text);

export function cleanLine(text, max) {
  if (typeof text !== 'string') return null;
  const line = text.replace(/\s+/g, ' ').trim().replace(/^["']|["']$/g, '');
  return line && line.length <= max ? line : null;
}
