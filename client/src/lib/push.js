import { api } from './api.js';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyToBytes(base64url) {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

const registration = () => navigator.serviceWorker.getRegistration();

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await registration();
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function enablePush(matchId) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in your browser settings.');
  const reg = await registration();
  if (!reg) throw new Error('Wicket alerts work in the installed or production app.');
  const { publicKey } = await api('/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) });
  await api(`/matches/${matchId}/push`, { method: 'POST', body: { subscription: sub.toJSON() } });
}

export async function disablePush(matchId) {
  const sub = await currentSubscription();
  if (sub) await api(`/matches/${matchId}/push`, { method: 'DELETE', body: { endpoint: sub.endpoint } });
}
