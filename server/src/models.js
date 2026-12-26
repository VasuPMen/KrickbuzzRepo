import mongoose from 'mongoose';
import { BUCKETS } from '@krikbuzz/shared';

const { Schema, model } = mongoose;
const { Mixed, ObjectId } = Schema.Types;

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['fan', 'admin'], default: 'fan' },
  sessionsFrom: { type: Date, default: null }, // logins from before this no longer count
}, { timestamps: true });
userSchema.methods.toPublic = function toPublic() {
  return { id: String(this._id), email: this.email, name: this.name, role: this.role };
};
export const User = model('User', userSchema);

/** Tokens that were logged out, by hash. MongoDB removes each one when it would have expired anyway. */
const revokedSchema = new Schema({ _id: String, expiresAt: Date }, { versionKey: false });
revokedSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const RevokedToken = model('RevokedToken', revokedSchema);

export const Match = model('Match', new Schema({
  _id: String,
  title: String,
  venue: String,
  teams: [String],
  oversPerInnings: { type: Number, default: 20 },
  loop: { type: Boolean, default: false },
  running: { type: Boolean, default: false },
  // --- scored by an operator instead of the simulator ---
  manual: { type: Boolean, default: false },
  squads: { type: Mixed, default: null }, // [{ id, name, short, players: [{ id, name }] }]
  startsAt: { type: Date, default: null }, // when play is planned to begin; null if not announced
  toss: { type: Mixed, default: null }, // { winner, decision }
  battingFirst: { type: String, default: null },
  lineup: { type: Mixed, default: null }, // who the operator has chosen for the ball after `after`
  askRuns: { type: Boolean, default: false }, // ask "Runs in the over?" before every over
  abandoned: { type: Boolean, default: false },
  rev: { type: Number, default: 0 }, // goes up with every undo, so a fan who missed one can tell
  intervalMs: { type: Number, default: null },
  // First seq of the game in progress, so a client can load just this scorecard.
  gameStartSeq: { type: Number, default: 1 },
  // The single over fans may predict. Moved on *before* that over's first ball is stored.
  open: { type: Mixed, default: null },
  // Which server instance is bowling, or saving an operator's change. Expires in case it crashes.
  lease: { owner: { type: String, default: null }, until: { type: Date, default: new Date(0) } },
}, { timestamps: true, minimize: false }));

const ballSchema = new Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true },
  game: Number,
  innings: Number,
  over: Number,
  ball: Number,
  label: String,
  legal: Boolean,
  battingTeam: String,
  bowlingTeam: String,
  striker: Mixed,
  nonStriker: Mixed,
  bowler: Mixed,
  retired: { type: Mixed, default: undefined }, // batters who went off hurt just before this ball
  runs: Number,
  batRuns: Number,
  extras: Number,
  extraType: String,
  boundary: Number,
  freeHit: Boolean,
  wicket: Mixed,
  score: Mixed,
  closes: Boolean, // the operator ended the innings after this ball
  overComplete: Boolean,
  inningsComplete: Boolean,
  matchComplete: Boolean,
  result: String,
  moments: { type: Mixed, default: undefined }, // milestones and the like, for the commentary
  ts: String,
  commentary: { type: Mixed, default: null },
}, { versionKey: false });
// Replay reads by this index; it is also the fence that stops two simulators writing one seq.
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
export const Ball = model('Ball', ballSchema);

const predictionSchema = new Schema({
  matchId: { type: String, required: true },
  game: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  user: { type: ObjectId, ref: 'User', required: true },
  name: String,
  bucket: { type: String, enum: BUCKETS, required: true },
  status: { type: String, enum: ['pending', 'scored', 'void'], default: 'pending' },
  points: { type: Number, default: 0 },
  overRuns: { type: Number, default: null },
}, { timestamps: true });
// The database, not a read-then-write check, enforces one prediction per fan per over.
predictionSchema.index({ matchId: 1, game: 1, innings: 1, over: 1, user: 1 }, { unique: true });
predictionSchema.index({ matchId: 1, status: 1, game: 1 });
predictionSchema.index({ user: 1, matchId: 1, createdAt: -1 });
export const Prediction = model('Prediction', predictionSchema);

// A prediction question an operator added.
const questionSchema = new Schema({
  matchId: { type: String, required: true },
  subject: { type: String, enum: ['custom', 'runs', 'wickets', 'fours', 'sixes'], required: true },
  text: { type: String, required: true },
  innings: { type: Number, default: null },
  over: { type: Number, default: null },
  options: [String],
  ranges: { type: Mixed, default: null }, // [{ min, max }] beside options, when scored from the balls
  points: { type: Number, default: 10 },
  status: { type: String, enum: ['open', 'settled', 'void'], default: 'open' },
  closed: { type: Boolean, default: false },
  answer: { type: Number, default: null },
  result: { type: Number, default: null },
}, { timestamps: true });
questionSchema.index({ matchId: 1, status: 1 });
export const Question = model('Question', questionSchema);

const answerSchema = new Schema({
  matchId: { type: String, required: true },
  question: { type: ObjectId, ref: 'Question', required: true },
  user: { type: ObjectId, ref: 'User', required: true },
  name: String,
  option: { type: Number, required: true },
  status: { type: String, enum: ['pending', 'scored', 'void'], default: 'pending' },
  points: { type: Number, default: 0 },
}, { timestamps: true });
answerSchema.index({ question: 1, user: 1 }, { unique: true });
answerSchema.index({ matchId: 1, status: 1 });
export const Answer = model('Answer', answerSchema);

const chatSchema = new Schema({
  matchId: { type: String, required: true },
  user: { type: ObjectId, ref: 'User', required: true },
  name: String,
  role: String,
  text: { type: String, required: true, maxlength: 300 },
}, { timestamps: { createdAt: true, updatedAt: false } });
chatSchema.index({ matchId: 1, _id: -1 });
export const ChatMessage = model('ChatMessage', chatSchema);

const summarySchema = new Schema({
  matchId: String,
  game: Number,
  innings: Number,
  battingTeam: String,
  headline: String,
  highlights: [String],
  source: String,
}, { timestamps: true });
summarySchema.index({ matchId: 1, game: 1, innings: 1 }, { unique: true });
export const InningsSummary = model('InningsSummary', summarySchema);

const pushSchema = new Schema({
  matchId: { type: String, required: true },
  endpoint: { type: String, required: true },
  keys: { p256dh: String, auth: String },
}, { timestamps: true });
pushSchema.index({ matchId: 1, endpoint: 1 }, { unique: true });
export const PushSubscription = model('PushSubscription', pushSchema);

export const Setting = model('Setting', new Schema({ _id: String, value: Mixed }));
