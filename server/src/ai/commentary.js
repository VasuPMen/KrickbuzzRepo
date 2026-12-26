import { cleanLine, findUngrounded } from './guard.js';

const EXTRA_NAMES = { wide: 'wide', noball: 'no-ball', bye: 'bye', legbye: 'leg-bye' };

/** What the model is told about a ball. Nothing outside the ball itself. */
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
    `score now ${ball.score.runs}/${ball.score.wickets}`,
  ].filter(Boolean).join('; ');
}

const LINES = {
  dot: ['{bowler} keeps it tight, no run for {striker}.', 'Dot ball. {striker} finds the fielder.', 'Nothing doing there, {striker} defends against {bowler}.', 'Good delivery from {bowler}, {striker} cannot get it away.'],
  one: ['{striker} works {bowler} away for a single.', 'Just a single as {striker} rotates the strike.', 'Pushed into the gap by {striker} and they take a single.'],
  many: ['{striker} finds the gap off {bowler} and they run {runs}.', 'Good running! {runs} more for {striker}.'],
  four: ['FOUR! {striker} beats the field off {bowler}.', 'FOUR! {striker} finds the rope, {bowler} can only watch.', 'Cracked away by {striker}, that races off for FOUR!'],
  six: ['SIX! {striker} launches {bowler} into the crowd!', 'SIX! {striker} has got hold of that one!', 'Up, up and away! {striker} goes big off {bowler} for SIX!'],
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
  return options[ball.seq % options.length].replace(/\{(\w+)\}/g, (_, k) => values[k]);
}

const SYSTEM = `You are a lively cricket commentator. For each ball below, write exactly one line of commentary, at most 22 words.
Rules:
- Sound like live television: react to what happened, with energy for boundaries and wickets. Do not just read the data back, and give the score only when a wicket falls.
- The batter hits the ball and scores the runs. The bowler only bowls it, and takes the wicket unless it is a run out. Never say the bowler hit a FOUR or SIX.
- Never use he, she, his or her for a player: use the name.
- Use only what the ball data says. Do not mention any other number, player, fielding position, part of the ground, record, milestone, crowd size, speed or shot distance.
- Write numbers exactly as given, as digits.
- Do not repeat the ball number or "seq".
- Vary the wording between balls.
Reply with JSON only: {"lines":[{"seq":<seq>,"text":"<line>"}]}`;

/**
 * Writes one line per ball, off to the side of the live feed: balls wait here, never the other
 * way round. Balls that arrive while a request is in flight share the next one, so a slow or
 * rate-limited model means later commentary, not more requests.
 */
export class CommentaryQueue {
  constructor({ llm, save, intervalMs = 10_000, maxBatch = 12, live = false, useLlm = () => true }) {
    this.llm = llm;
    this.save = save; // (ball, { text, source })
    this.intervalMs = intervalMs;
    this.maxBatch = maxBatch;
    this.live = live; // an operator's match: fans are waiting for the line
    this.useLlm = useLlm;
    this.pending = [];
    this.running = false;
  }

  push(ball) {
    this.pending.push(ball);
    if (!this.running) this.run();
  }

  /** A ball the operator took back needs no line. */
  drop(matchId, seq) {
    this.pending = this.pending.filter((b) => b.matchId !== matchId || b.seq !== seq);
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
        await this.save(ball, text ? { text, source: 'ai' } : { text: builtInLine(ball), source: 'built-in' });
      }
    }));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** One request for the balls of one match. Resolves to the lines that passed the guard, by seq. */
  async ask(balls) {
    const good = new Map();
    const names = balls.flatMap((b) => [b.striker, b.nonStriker, b.bowler, b.wicket?.playerOut].filter(Boolean).map((p) => p.name));
    const reply = await this.llm.json({
      system: SYSTEM,
      user: balls.map(ballFacts).join('\n'),
      maxTokens: 300 + balls.length * 90,
      ...(this.live ? { live: true, timeoutMs: 5000, attemptMs: 2500 } : { background: true, timeoutMs: 8000 }),
    });
    for (const line of Array.isArray(reply?.lines) ? reply.lines : []) {
      const ball = balls.find((b) => b.seq === Number(line?.seq));
      const text = cleanLine(line?.text, 220);
      if (ball && text && !findUngrounded(text, ballFacts(ball), names)) good.set(ball.seq, text);
    }
    return good;
  }

  close() {
    this.closed = true;
    this.wake?.();
  }
}
