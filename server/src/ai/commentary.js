import { cleanLine, findUngrounded, guessesGender, numbersIn } from './guard.js';

const EXTRA_NAMES = { wide: 'wide', noball: 'no-ball', bye: 'bye', legbye: 'leg-bye' };

const bigMoments = (ball) => (ball.moments || []).filter((m) => m.big).slice(0, 2);

/** The names of the sides on a ball, for `ball.sides`: the model must know who is batting. */
export const sidesOf = (teams, ball) => {
  const name = (id) => teams.find((t) => t.id === id)?.name;
  return { batting: name(ball.battingTeam), bowling: name(ball.bowlingTeam) };
};

/** What the model is told about a ball: what happened, and what it meant, as worked out by code. */
export function ballFacts(ball) {
  const outcome = ball.wicket
    ? `WICKET: ${ball.wicket.playerOut.name} out ${ball.wicket.kind}${ball.wicket.fielder ? `, fielder ${ball.wicket.fielder}` : ''}`
    : [
      ball.boundary === 4 && 'FOUR (4)',
      ball.boundary === 6 && 'SIX (6)',
      ball.extraType && `${EXTRA_NAMES[ball.extraType]}, ${ball.extras} extra`,
      `${ball.runs} ${ball.runs === 1 ? 'run' : 'runs'}`,
    ].filter(Boolean).join(', ');
  return [
    `seq ${ball.seq}: ball ${ball.label}`,
    `bowler ${ball.bowler.name}, batter ${ball.striker.name}`,
    outcome,
    ball.freeHit && 'free hit',
    `score now ${ball.sides?.batting ? `${ball.sides.batting} ` : ''}${ball.score.runs}/${ball.score.wickets}`,
    ...bigMoments(ball).map((m) => `KEY MOMENT: ${m.text}`),
    ...(ball.moments || []).filter((m) => !bigMoments(ball).includes(m)).map((m) => `background: ${m.text}`),
    (ball.moments || []).some((m) => m.kind === 'onhat' || m.kind === 'hat') && 'a hat-trick is 3 in 3',
  ].filter(Boolean).join('; ');
}

const LINES = {
  dot: ['{bowler} keeps it tight, no run for {striker}.', 'Dot ball. {striker} finds the fielder.', 'Nothing doing there, {striker} defends against {bowler}.', 'Good delivery from {bowler}, {striker} cannot get it away.', 'Solid from {striker}. {bowler} wins that little battle.', '{bowler} asks the question, {striker} is happy to leave it there.'],
  one: ['{striker} works {bowler} away for a single.', 'Just a single as {striker} rotates the strike.', 'Pushed into the gap by {striker} and they take a single.', 'Easy single for {striker}.', '{striker} drops it softly and calls for a quick one.'],
  many: ['{striker} finds the gap off {bowler} and they run {runs}.', 'Good running! {runs} more for {striker}.', 'Well placed by {striker}, and they come back for {runs}.', '{striker} pushes hard between the wickets and gets {runs}.'],
  four: ['FOUR! {striker} beats the field off {bowler}.', 'FOUR! {striker} finds the rope, {bowler} can only watch.', 'Cracked away by {striker}, that races off for FOUR!', 'Glorious from {striker}! FOUR more.', 'FOUR! {bowler} gives a chance, and {striker} puts it away.'],
  six: ['SIX! {striker} launches {bowler} into the crowd!', 'SIX! {striker} has got hold of that one!', 'Up, up and away! {striker} goes big off {bowler} for SIX!', 'That is enormous from {striker}! SIX!', 'SIX! {bowler} misses the mark and {striker} makes it count.'],
  wide: ['Wide from {bowler}, the total moves to {total}.', '{bowler} strays and the umpire signals wide.'],
  noball: ['No-ball from {bowler}! A free hit is coming up.', '{bowler} oversteps. No-ball, and a free hit to follow.'],
  bye: ['Past everyone, and they sneak a bye.', 'Byes signalled, nothing off the bat of {striker}.'],
  legbye: ['Off the pads of {striker}, leg-bye taken.', 'Leg-bye, {striker} did not get bat on it.'],
  bowled: ['BOWLED! {bowler} crashes one through {out}!', 'Timber! {out} is bowled by {bowler}.'],
  caught: ['OUT! {out} is caught by {fielder} off {bowler}.', 'In the air and taken! {fielder} holds on, {out} has to go.'],
  lbw: ['LBW! {bowler} traps {out} in front.', 'Up goes the finger! {out} is lbw to {bowler}.'],
  'hit wicket': ['HIT WICKET! {out} disturbs the stumps and has to go.', '{out} is out hit wicket, bowled {bowler}.'],
  'run out': ['RUN OUT! {fielder} catches {out} short of the crease.', 'A mix-up, and {out} is run out by {fielder}.'],
  stumped: ['STUMPED! {out} is out of the crease and {fielder} is quick.', '{out} is beaten by {bowler}, and {fielder} whips off the bails.'],
};

// Words that claim something happened, and the moments that make the claim true.
const CLAIMS = [
  [/\bhat[- ]?trick/i, ['hat', 'onhat']],
  [/\b(fifty|half[- ]century|century|hundred|ton)\b/i, ['bat', 'near', 'team', 'stand']],
  [/\b(fifer|five[- ]?for|haul)\b/i, ['haul']],
  [/\bmaiden\b/i, ['maiden']],
  [/\bduck\b/i, ['duck']],
  [/\bretire/i, ['retired']],
  [/\bpartnership\b/i, ['stand']],
  [/\b(won|victory)\b/i, ['result']],
];
// Things only someone watching could know: the delivery, the shot, and where the ball went.
const UNSEEN = new RegExp(`\\b(${[
  'full[- ]toss', 'yorkers?', 'bouncers?', 'half[- ]volley', 'long[- ]hop', 'slower (ball|one)', 'googly', 'doosra', 'leg[- ]?break', 'off[- ]?(break|cutter|spin)',
  'leg[- ]?(cutter|spin)', 'in[- ]?swing\\w*', 'out[- ]?swing\\w*', '(good|short|full|back of a) length', '(short|full|overpitched) (ball|delivery|one)', 'short[- ]pitched',
  '(drops?|dropped|drags?|bangs?|digs?) (it |one )?(in )?short', 'pitch(es|ed)? (it |one )?(up|short|full)',
  'mid[- ]?wicket', 'mid[- ]?o(n|ff)', 'long[- ]?(on|off|leg)', 'fine[- ]leg', 'square[- ]leg', 'third[- ]man', 'cover point', '(extra|deep|short|through|over|past|to) (the )?covers?',
  '(backward|deep|short|to|past|through) point', '(at|to|past|through|in the) slips?', 'gully', 'silly (point|mid)', 'cow corner', '(off|on|leg)[- ]?side', '(off|leg|middle) stump',
  '(cover|straight|square|off|on) driv\\w+', '(drives?|drove|driven|driving|pulls?|pulled|pulling|hooks?|hooked|hooking|flicks?|flicked|flicking|glances?|glanced|glancing|sweeps?|swept|sweeping|cuts?|cutting|scoops?|scooped|slog\\w*|reverse[- ]sw\\w+)',
  '(lands?|landed|landing|bowls?|bowled|pitche[sd]) (it |one |that )?(too )?(short|full|wide of)', '(leaves?|left|leaving) (it|that|this|the ball|one)( well)? ?(alone|go)?', 'shoulders? arms',
  '(plays?|played) and miss\\w*', 'near the pitch', 'down the ground', 'straight back', 'through the gate', 'outside edge', 'inside edge',
].join('|')})\\b`, 'i');

/** A line that calls a single a dot ball, or a wide a no-ball, or the other way round. */
const contradicts = (text, { runs, extraType }) => (extraType !== 'noball' && /\b(overstep\w*|no[- ]ball)\b/i.test(text)) || (runs > 0 && /\b(dot ball|another dot|no runs?)\b/i.test(text)) || ((runs !== 1 || extraType) && /\bsingles?\b/i.test(text));

// The state of the match, which a line may only mention when the ball data says the same.
const STATE = /\b(off the mark|open(s|ed|ing)? (his |her |their |the )?account|(at|before|into|after) the (break|interval)|(end|close|finish|start) (of|to) the innings|(final|last) (ball|over|delivery)|new (batter|batsman|man)|settl(es?|ed|ing) in)\b/gi;
const OVER_STARTS = /\b((starts?|begins?|opens?|to start|to begin|to open) (the|a new|this|his|her|their) over|first ball of the over)\b/i;
const OVER_ENDS = /\b((ends?|ending|closes?|closing|finish(es|ing)?|completes?|completing|to end|to close) (the|this|that|his|her|their) over|(end|close) of the over)\b/i;
/** A line that gives the score to the side in the field. */
function wrongSide(text, { sides, score }) {
  if (!sides?.batting || !sides.bowling) return false;
  const words = (name) => name.toLowerCase().match(/[\p{L}\p{M}\d]+/gu) || [];
  const theirs = words(sides.bowling).filter((w) => w.length > 1 && !words(sides.batting).includes(w));
  const total = new RegExp(`(?<!\\d)${score.runs} ?(/|-|for) ?${score.wickets}(?!\\d)`, 'i');
  return text.split(/(?<=[.!?;])\s+/).some((part) => total.test(part) && words(part).some((w) => theirs.includes(w)));
}

function misreadsMatch(text, ball) {
  const facts = ballFacts(ball).toLowerCase();
  return [...text.matchAll(STATE)].some(([phrase]) => !facts.includes(phrase.toLowerCase()))
    || (OVER_STARTS.test(text) && !/\.1$/.test(ball.label))
    || (OVER_ENDS.test(text) && !facts.includes('end of the over'));
}

function claimsTooMuch(text, moments = []) {
  if (UNSEEN.test(text)) return true;
  // Two in two is only the chance of a hat-trick.
  if (moments.some((m) => m.kind === 'onhat') && /hat[- ]?trick/i.test(text) && !ON_HAT_TRICK.test(text)) return true;
  return CLAIMS.some(([words, kinds]) => words.test(text) && !moments.some((m) => kinds.includes(m.kind)));
}

const ON_HAT_TRICK = /\bon a hat[- ]?trick|\bhat[- ]?trick (ball|chance)/i;
const SAID = { onhat: new RegExp(`${ON_HAT_TRICK.source}|\\b2 wickets in 2 balls`, 'i'), result: /\b(won|wins?|victory|tied?)\b/i, hat: /\bhat[- ]?trick/i, maiden: /\bmaiden\b/i, duck: /\bduck\b/i, retired: /\bretire/i, change: /\btakes? over|\bfinish|\breplace/i };

/** Whether a line tells fans about this moment. The team score does not count as a player's number. */
function says(text, moment) {
  if (SAID[moment.kind] && !SAID[moment.kind].test(text)) return false;
  const plain = moment.who ? text.replace(/\d+\/\d+/g, ' ') : text;
  if (moment.nums.length && !numbersIn(plain).some((n) => moment.nums.includes(n))) return false;
  const parts = (moment.who || '').toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) || [];
  return !parts.length || parts.some((p) => text.toLowerCase().includes(p));
}

/** A milestone must never go unmentioned, so whatever the line leaves out is added to it. */
export function withMoments(text, ball) {
  return [text, ...bigMoments(ball).filter((m) => !says(text, m)).map((m) => m.text)].join(' ');
}

/** A line written by code, for when no LLM is available or its line failed the guard. */
export function builtInLine(ball) {
  let key = 'many';
  if (ball.wicket) key = ball.wicket.kind;
  else if (ball.extraType) key = ball.extraType;
  else if (ball.boundary) key = ball.boundary === 4 ? 'four' : 'six';
  else if (ball.runs === 0) key = 'dot';
  else if (ball.runs === 1) key = 'one';
  const options = LINES[key];
  const values = {
    striker: ball.striker.name,
    bowler: ball.bowler.name,
    out: ball.wicket?.playerOut.name,
    fielder: ball.wicket?.fielder,
    runs: ball.runs,
    total: `${ball.score.runs}/${ball.score.wickets}`,
  };
  return withMoments(options[ball.seq % options.length].replace(/\{(\w+)\}/g, (_, k) => values[k]), ball);
}

const SYSTEM = `You are a lively cricket commentator. For each ball below, write exactly one line of commentary: at most 22 words, or at most 40 if the ball has a KEY MOMENT.
Rules:
- Sound like live television: react to what happened, with energy for boundaries and wickets. Do not just read the data back, and give the score only when a wicket falls.
- A KEY MOMENT is the story of the ball. Always say it, with its number and the player or team it belongs to, and celebrate it: a 50 or 100, a wicket haul, a hat-trick, a big partnership, a win.
- "background" is there to add colour. Use it only when it makes the line better, and not on every ball.
- The batter hits the ball and scores the runs. The bowler only bowls it, and takes the wicket unless it is a run out. Never say the bowler hit a FOUR or SIX.
- A FOUR runs away to the rope along the ground; only a SIX goes over it. Do not say who is on strike next.
- Never use he, she, his or her for a player: use the name.
- The score belongs to the team named beside it, which is the one batting. Never give it to the other team.
- Use only what the ball data says. Do not mention any other number, player, record, crowd size, speed or shot distance.
- You cannot see the ball. Never say what kind of delivery it was (full toss, yorker, short, full), which shot was played (drive, pull, flick, sweep) or where it went (mid-wicket, long-on, cover, off side).
- Write numbers exactly as given, as digits.
- A ball with 0 runs is a dot ball; one with 1 run is a single. Never call one the other.
- Say a batter is off the mark, or that an over, innings or break has come, only if the ball data says exactly that.
- Do not repeat the ball number or "seq".
- Vary the wording between balls.
Reply with JSON only: {"lines":[{"seq":<seq>,"text":"<line>"}]}`;

/**
 * Writes one line per ball, off to the side of the live feed: balls wait here, never the other
 * way round. Balls that arrive while a request is in flight share the next one, so a slow or
 * rate-limited model means later commentary, not more requests.
 */
export class CommentaryQueue {
  constructor({ llm, save, intervalMs = 10_000, maxBatch = 12, live = false, useLlm = () => true, firstLineMs = live ? 500 : 0 }) {
    this.llm = llm;
    this.save = save; // (ball, { text, source })
    this.intervalMs = intervalMs;
    this.maxBatch = maxBatch;
    this.live = live; // an operator's match: fans are waiting for the line
    this.useLlm = useLlm;
    this.firstLineMs = firstLineMs; // how long a ball may go without a line
    this.first = new WeakMap(); // ball -> { timer, saved } for its built-in line
    this.pending = [];
    this.running = false;
  }

  /**
   * Nobody waits for the AI: a ball without a line by `firstLineMs` gets its built-in one, and the
   * AI's line replaces that if it comes.
   */
  push(ball) {
    this.first.set(ball, { timer: setTimeout(() => this.saveBuiltIn(ball), this.firstLineMs) });
    this.pending.push(ball);
    if (!this.running) this.run();
  }

  /** A ball the operator took back needs no line. */
  drop(matchId, seq) {
    const taken = (b) => b.matchId === matchId && b.seq === seq;
    this.pending.filter(taken).forEach((b) => clearTimeout(this.first.get(b)?.timer));
    this.pending = this.pending.filter((b) => !taken(b));
  }

  /** Saves the built-in line, once. */
  saveBuiltIn(ball) {
    const first = this.first.get(ball) || {};
    this.first.set(ball, first);
    clearTimeout(first.timer);
    first.saved ||= Promise.resolve(this.save(ball, { text: builtInLine(ball), source: 'built-in' }))
      .catch((err) => console.error('[commentary]', err.message));
    return first.saved;
  }

  /** Saves the AI's line, after the built-in one if that is already on its way. */
  async saveAi(ball, text) {
    const first = this.first.get(ball);
    clearTimeout(first?.timer);
    await first?.saved;
    await this.save(ball, { text, source: 'ai' });
  }

  async run() {
    this.running = true;
    while (this.pending.length && !this.closed) {
      const started = Date.now();
      const batch = this.pending.splice(0, this.maxBatch);
      const withLlm = this.llm.available && batch.some((b) => this.useLlm(b.matchId));
      try {
        await this.write(batch, withLlm);
      } catch (err) {
        console.error('[commentary]', err.message);
      }
      const wait = withLlm ? this.intervalMs - (Date.now() - started) : 0;
      if (wait > 0) await new Promise((r) => { this.wake = r; setTimeout(r, wait).unref(); });
    }
    this.running = false;
  }

  async write(batch, withLlm) {
    // seq repeats across matches, so each request covers one match, and none waits for another.
    const matches = [...new Set(batch.map((b) => b.matchId))];
    const results = await Promise.allSettled(matches.map(async (matchId) => {
      const balls = batch.filter((b) => b.matchId === matchId);
      const lines = withLlm && this.useLlm(matchId) ? await this.ask(balls) : new Map();
      for (const ball of balls) {
        const text = lines.get(ball.seq);
        await (text ? this.saveAi(ball, text) : this.saveBuiltIn(ball));
      }
    }));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** One request for the balls of one match. Resolves to the lines that passed the guard, by seq. */
  async ask(balls) {
    const good = new Map();
    const names = balls.flatMap((b) => [
      ...Object.values(b.sides || {}).filter(Boolean),
      ...[b.striker, b.nonStriker, b.bowler, b.wicket?.playerOut].filter(Boolean).map((p) => p.name),
      ...(b.moments || []).filter((m) => m.kind === 'retired' || m.kind === 'change').map((m) => m.who),
    ]);
    const reply = await this.llm.json({
      system: SYSTEM,
      user: balls.map(ballFacts).join('\n'),
      maxTokens: 60 + balls.length * 90,
      thinkTokens: 240,
      ...(this.live ? { live: true, timeoutMs: 5000, attemptMs: 2500 } : { background: true, timeoutMs: 12_000 }),
    });
    for (const line of Array.isArray(reply?.lines) ? reply.lines : []) {
      const ball = balls.find((b) => b.seq === Number(line?.seq));
      const text = cleanLine(line?.text, 300)?.replace(/^key moment[^:]{0,12}: */i, '');
      if (!ball || !text || guessesGender(text) || claimsTooMuch(text, ball.moments) || contradicts(text, ball) || misreadsMatch(text, ball) || wrongSide(text, ball)) continue;
      if (!findUngrounded(text, ballFacts(ball), names)) good.set(ball.seq, withMoments(text, ball));
    }
    return good;
  }

  close() {
    this.closed = true;
    this.wake?.();
  }
}
