import { battersOf, bowlersOf, buildFacts, describe, plural, teamName } from './facts.js';
import { cleanLine, findUngrounded } from './guard.js';

const SYSTEM = `You write the summary shown when an innings of a cricket match ends, using ONLY the numbered facts provided.
Rules:
- "headline": one sentence on how the innings went.
- "highlights": exactly 3, each one short sentence about a different thing (a batter, a bowler, a passage of play).
- For the headline and each highlight, cite the ids of the facts used. Copy numbers and names exactly from those facts; never calculate or invent.
Reply with JSON only: {"headline":{"text":"...","factIds":["F1"]},"highlights":[{"text":"...","factIds":["F2"]},{"text":"...","factIds":["F3"]},{"text":"...","factIds":["F4"]}]}`;

/** Headline and three highlights chosen by code. Also used line by line where the LLM's fail the guard. */
export function builtInSummary(state, inn) {
  const batter = battersOf(state).find((b) => b.innings === inn.number);
  const [bowler] = bowlersOf(state).filter((b) => b.innings === inn.number);
  const over = [...inn.overs].sort((a, b) => b.runs - a.runs)[0];
  const team = teamName(state, inn.battingTeam);
  return {
    headline: state.complete && inn.number === 2
      ? `${state.result.text}. ${describe.innings(state, inn)}`
      : describe.innings(state, inn),
    highlights: [
      `${batter.name} led the batting with ${plural(batter.runs, 'run')} off ${plural(batter.balls, 'ball')}.`,
      `${bowler.name} was the pick of the bowlers: ${plural(bowler.wickets, 'wicket')} for ${plural(bowler.runs, 'run')}.`,
      `${team} took ${plural(over.runs, 'run')} from over ${over.over + 1}, bowled by ${over.bowlerName}, their biggest of the innings.`,
    ],
  };
}

export async function summariseInnings(state, inn, llm) {
  const fallback = builtInSummary(state, inn);
  if (!llm.available) return { ...fallback, source: 'built-in' };

  // The first innings must not leak into the second innings' highlights.
  const facts = buildFacts({ ...state, innings: [inn], complete: false, lastBall: null })
    .filter((f) => !f.text.startsWith('The match is in progress'));
  if (state.complete) facts.push({ id: `F${facts.length + 10}`, text: `Result: ${state.result.text}.` });

  const reply = await llm.json({
    system: SYSTEM, user: facts.map((f) => `${f.id}: ${f.text}`).join('\n'), maxTokens: 1000, timeoutMs: 12000,
  });
  let kept = 0;
  const check = (item, builtIn) => {
    const text = cleanLine(item?.text, 260);
    const cited = facts.filter((f) => Array.isArray(item?.factIds) && item.factIds.includes(f.id)).map((f) => f.text).join('\n');
    if (!text || !cited || findUngrounded(text, cited)) return builtIn;
    kept += 1;
    return text;
  };
  const headline = check(reply?.headline, fallback.headline);
  const highlights = fallback.highlights.map((line, i) => check(reply?.highlights?.[i], line));
  return { headline, highlights, source: kept ? 'ai' : 'built-in' };
}
