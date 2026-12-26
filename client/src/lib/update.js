import { useEffect, useRef, useState } from 'react';

const SCRIPT = /\/assets\/index-[\w-]+\.js/;
export const scriptIn = (html) => html.match(SCRIPT)?.[0] ?? null;

/**
 * True once the server has a newer version of the app than this tab is running. A tab left open would
 * otherwise stay on the old one. Moving to another page then loads the new version by itself.
 */
export function useNewVersion(pathname) {
  const [stale, setStale] = useState(false);
  const page = useRef(pathname);

  useEffect(() => {
    const running = [...document.scripts].map((s) => scriptIn(s.src)).find(Boolean);
    if (!running) return undefined; // development
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        // The query keeps the service worker from answering with its saved copy.
        const res = await fetch('/?version', { cache: 'no-store' });
        const latest = res.ok && scriptIn(await res.text());
        if (latest) setStale(latest !== running);
      } catch { /* offline: ask again later */ }
    };
    check();
    const timer = setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  useEffect(() => {
    if (page.current === pathname) return;
    page.current = pathname;
    if (stale) window.location.reload();
  }, [pathname, stale]);

  return stale;
}
