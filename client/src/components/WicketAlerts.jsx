import { useEffect, useState } from 'react';
import { storage } from '../lib/api.js';
import { currentSubscription, disablePush, enablePush, pushSupported } from '../lib/push.js';
import { Icon } from './Icon.jsx';

export function WicketAlerts({ matchId, notify }) {
  const key = `kb:alerts:${matchId}`;
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stale = false;
    currentSubscription().then((sub) => { if (!stale) setOn(Boolean(sub) && storage.get(key) === true); }).catch(() => {});
    return () => { stale = true; };
  }, [key]);

  if (!pushSupported()) return null;
  const toggle = async () => {
    setBusy(true);
    try {
      if (on) await disablePush(matchId);
      else await enablePush(matchId);
      storage.set(key, !on);
      setOn(!on);
      notify(on ? 'Wicket alerts are off.' : "Wicket alerts are on. We'll tell you, even with the app closed.");
    } catch (err) {
      notify(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="alerts" aria-pressed={on} disabled={busy} onClick={toggle}>
      <Icon name="bell" size={17} /> {on ? 'Wicket alerts on' : 'Get wicket alerts'}
    </button>
  );
}
