import { battersOf, bowlersOf, buildFacts, describe, plural, standsOf, teamName } from './facts.js';
import { cleanLine, findUngrounded, guessesGender, namesIn } from './guard.js';

const SYSTEM = `You write the summary shown when an innings of a cricket match ends, using ONLY the numbered facts provided.
Rules:
- Write like a cricket reporter: tell the story of the innings, not a list of statistics.
- "headline": one or two sentences on how the innings went and what decided it. If there is a Result, say who won.
- "highlights": exactly 3, each one or two short sentences about a different thing: a batter, a bowler, then a partnership, collapse or passage of play.
- Never copy a fact word for word or start with a label such as "Top scorer:". Turn it into a lively sentence, in the style of: "<batter> lit up the innings with <runs> off <balls>, hitting <sixes> sixes." Leave out strike rates, economy rates and how someone was dismissed.
- Never use he, she, his or her for a player: use the name. Do not say when in the innings something happened, or call it a chase, unless a fact says so.
- Milestones come first: scores of 50, 100 or more, 3 or more wickets, a hat-trick, a big partnership.
- For the headline and each highlight, cite the ids of the facts used. Copy numbers and names exactly from those facts; never calculate or invent.
Reply with JSON only: {"headline":{"text":"...","factIds":["F1"]},"highlights":[{"text":"...","factIds":["F2"]},{"text":"...","factIds":["F3"]},{"text":"...","factIds":["F4"]}]}`;

const batterLine = (b) => (b.runs >= 50
  ? `${b.name} went past ${Math.floor(b.runs / 50) * 50}, making ${b.runs} off ${plural(b.balls, 'ball')} with ${plural(b.fours, 'four')} and ${plural(b.sixes, 'six', 'sixes')}.`
  : `${b.name} led the batting with ${plural(b.runs, 'run')} off ${plural(b.balls, 'ball')}.`);
const bowlerLine = (b) => (b.wickets >= 3
  ? `${b.name} ripped through the batting with ${b.wickets} wickets for ${plural(b.runs, 'run')}${b.hatTricks ? ', including a hat-trick' : ''}.`
  : b.wickets
    ? `${b.name} was the pick of the bowlers: ${plural(b.wickets, 'wicket')} for ${plural(b.runs, 'run')}.`
    : `${b.name} was the most economical bowler, conceding ${plural(b.runs, 'run')} from ${plural(b.balls, 'ball')}.`);

/** The players whose innings or spell a summary may not leave out. */
function mustMention(state, inn) {
  const here = (p) => p.innings === inn.number;
  return [
    ...battersOf(state).filter((b) => here(b) && b.runs >= 50).slice(0, 2).map((b) => ({ name: b.name, line: batterLine(b) })),
    ...bowlersOf(state).filter((b) => here(b) && b.wickets >= 3).slice(0, 1).map((b) => ({ name: b.name, line: bowlerLine(b) })),
  ];
}

/** Headline and three highlights chosen by code. Also used line by line where the LLM's fail the guard. */
export function builtInSummary(state, inn) {
  const batter = battersOf(state).find((b) => b.innings === inn.number);
  const [bowler] = bowlersOf(state).filter((b) => b.innings === inn.number);
  const [stand] = standsOf(inn);
  const over = [...inn.overs].sort((a, b) => b.runs - a.runs)[0];
  const team = teamName(state, inn.battingTeam);
  return {
    headline: state.complete && inn.number === 2
      ? `${state.result.text}. ${describe.innings(state, inn)}`
      : describe.innings(state, inn),
    highlights: [
      batterLine(batter),
      bowlerLine(bowler),
      stand?.runs >= 50 ? `${stand.pair.join(' and ')} put on ${stand.runs} off ${plural(stand.balls, 'ball')}, the biggest partnership of the innings.` : `${team} took ${plural(over.runs, 'run')} from over ${over.over + 1}, bowled by ${over.bowlerName}, their biggest of the innings.`,
    ],
  };
}

/** `anyModel`: may use the models kept for fans' own requests. Not for the demo, which never stops. */
export async function summariseInnings(state, inn, llm, { anyModel = false } = {}) {
  const fallback = builtInSummary(state, inn);
  if (!llm.available) return { ...fallback, source: 'built-in' };

  // The first innings must not leak into the second innings' highlights.
  const facts = buildFacts({ ...state, innings: [inn], complete: false, lastBall: null }, { overs: false })
    .filter((f) => !f.text.startsWith('The match is in progress'));
  if (state.complete) facts.push({ id: `F${facts.length + 10}`, text: `Result: ${state.result.text}.` });

  const reply = await llm.json({
    system: SYSTEM, user: facts.map((f) => `${f.id}: ${f.text}`).join('\n'), maxTokens: 500, thinkTokens: 500, timeoutMs: 15000, background: true, anyModel,
  });
  const grounded = (item) => {
    const text = cleanLine(item?.text, 320);
    const cited = facts.filter((f) => Array.isArray(item?.factIds) && item.factIds.includes(f.id)).map((f) => f.text).join('\n');
    return text && cited && !findUngrounded(text, cited, namesIn(state.teams)) ? text : null;
  };
  // A fact pasted in as it stands is true, but it is not a sentence for fans.
  const lively = (item) => {
    const text = grounded(item);
    return text && !guessesGender(text) && !/^[^.,:]{3,60}: /.test(text) && !facts.some((f) => f.text === text) ? text : null;
  };
  const headline = lively(reply?.headline);
  const kept = (Array.isArray(reply?.highlights) ? reply.highlights : []).map(lively).filter(Boolean).slice(0, 3);
  const written = [headline, ...kept].join(' ');
  const missed = kept.length || headline ? mustMention(state, inn).filter((m) => !written.includes(m.name)).map((m) => m.line) : [];
  // Fill the gaps with built-in lines, starting with those about someone not mentioned yet.
  const players = [...inn.batting, ...inn.bowling].map((p) => p.name);
  const repeats = (line) => players.some((name) => line.startsWith(name) && [...missed, ...kept].some((k) => k.includes(name)));
  const spare = [...fallback.highlights].sort((a, b) => repeats(a) - repeats(b));
  return {
    headline: headline || fallback.headline,
    highlights: [...missed, ...kept, ...spare.filter((line) => !missed.includes(line))].slice(0, 3),
    source: headline || kept.length ? 'ai' : 'built-in',
  };
}
