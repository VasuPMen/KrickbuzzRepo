import mongoose from 'mongoose';
import { config } from './config.js';
import { DEMO_MATCH } from './engine/teams.js';
import { Ball, ChatMessage, InningsSummary, Match, Prediction, PushSubscription, RevokedToken, Setting, User } from './models.js';
import { hashPassword, verifyPassword, weakness } from './services/passwords.js';

let embedded = null;

export async function connectDb() {
  let uri = config.mongoUri;
  if (!uri) {
    if (config.production) throw new Error('MONGODB_URI must be set in production');
    const { startEmbeddedMongo } = await import('./embeddedMongo.js');
    console.log('[db] MONGODB_URI not set: starting embedded MongoDB (first run downloads it)');
    embedded = await startEmbeddedMongo({ persist: true });
    uri = embedded.uri;
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000, maxPoolSize: 30, dbName: config.mongoDb });
  // Unique indexes are part of correctness (one ball per seq, one prediction per over), so wait for them.
  await Promise.all([Ball, ChatMessage, InningsSummary, Match, Prediction, PushSubscription, RevokedToken, Setting, User].map((m) => m.init()));
  await seed();
  return uri;
}

export async function closeDb() {
  await mongoose.disconnect();
  if (embedded) await embedded.stop();
  embedded = null;
}

async function seed() {
  await Match.updateOne(
    { _id: DEMO_MATCH._id },
    { $setOnInsert: { ...DEMO_MATCH, oversPerInnings: config.oversPerInnings, open: { game: 1, innings: 1, over: 0 } } },
    { upsert: true },
  );
  // Earlier versions also seeded two simulated fixtures. They are no longer listed or played.
  await Match.updateMany({ _id: { $ne: DEMO_MATCH._id }, manual: { $ne: true }, running: true }, { $set: { running: false } });
  const { email, password } = config.admin;
  if (email && password) {
    const normalised = email.trim().toLowerCase();
    if (config.production && weakness(password, { email: normalised })) console.warn('[security] ADMIN_PASSWORD is easy to guess: choose a stronger one');
    const existing = await User.findOne({ email: normalised }).select('+passwordHash');
    if (!existing) {
      await User.create({ email: normalised, name: 'Match Admin', passwordHash: await hashPassword(password), role: 'admin' });
      console.log('[db] admin account created from ADMIN_EMAIL');
    } else if (existing.role !== 'admin' || !(await verifyPassword(password, existing.passwordHash))) {
      // Someone signed up with this address first, or ADMIN_PASSWORD was changed, perhaps because the
      // old one leaked. Either way the setting wins, and everyone using this account is logged out.
      existing.role = 'admin';
      existing.passwordHash = await hashPassword(password);
      existing.sessionsFrom = new Date();
      await existing.save();
      console.log('[db] admin account updated from ADMIN_PASSWORD');
    }
  }
}
