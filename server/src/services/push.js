import * as webpush from 'web-push';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { PushSubscription, Setting } from '../models.js';

// The endpoint in a subscription is a URL the browser hands us and we then call, so only real
// browser push services are accepted. Anything else could aim our server at private hosts.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/, /\.push\.apple\.com$/,
];

let publicKey = null;

export async function initPush() {
  let keys = process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
    ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY }
    : null;
  if (!keys) {
    // Generated once and kept in the database, so every instance and restart uses the same pair.
    await Setting.updateOne({ _id: 'vapid' }, { $setOnInsert: { value: webpush.generateVAPIDKeys() } }, { upsert: true });
    keys = (await Setting.findById('vapid').lean()).value;
  }
  webpush.setVapidDetails(config.vapidSubject, keys.publicKey, keys.privateKey);
  publicKey = keys.publicKey;
}

export const pushPublicKey = () => publicKey;

export async function subscribe(matchId, subscription) {
  const { endpoint, keys } = subscription || {};
  let url;
  try { url = new URL(endpoint); } catch { url = null; }
  if (!url || url.protocol !== 'https:' || !PUSH_HOSTS.some((h) => h.test(url.hostname))
    || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') {
    throw new HttpError(400, 'BAD_SUBSCRIPTION', 'That is not a valid push subscription.');
  }
  await PushSubscription.updateOne(
    { matchId, endpoint },
    { $set: { keys: { p256dh: keys.p256dh, auth: keys.auth } } },
    { upsert: true },
  );
}

export async function unsubscribe(matchId, endpoint) {
  if (typeof endpoint !== 'string') throw new HttpError(400, 'BAD_SUBSCRIPTION', 'endpoint is required.');
  await PushSubscription.deleteOne({ matchId, endpoint });
}

export async function pushWicket(matchId, ball, teamName) {
  const { score, wicket } = ball;
  const payload = JSON.stringify({
    title: `WICKET! ${wicket.playerOut.name} is out`,
    body: `${teamName} ${score.runs}/${score.wickets} after ${score.overs} overs. ${wicket.kind}, bowler ${ball.bowler.name}.`,
    url: `/match/${matchId}`,
    tag: `wicket-${matchId}`,
  });
  const dead = [];
  const batch = [];
  const send = async (sub) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, { TTL: 60, urgency: 'high', timeout: 5000 });
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) dead.push(sub._id);
    }
  };
  for await (const sub of PushSubscription.find({ matchId }).lean().cursor()) {
    batch.push(send(sub));
    if (batch.length >= 50) await Promise.all(batch.splice(0));
  }
  await Promise.all(batch);
  if (dead.length) await PushSubscription.deleteMany({ _id: { $in: dead } });
}
