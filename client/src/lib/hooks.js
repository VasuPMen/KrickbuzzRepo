import { useEffect, useState } from 'react';

export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** A size from the 16px design in today's pixels: the stylesheet scales with the screen. */
export const px = (size) => (size * parseFloat(getComputedStyle(document.documentElement).fontSize)) / 16;

export function useTitle(title) {
  useEffect(() => { document.title = title; }, [title]);
}
