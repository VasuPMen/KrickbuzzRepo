import { kitOf } from '../lib/kit.js';

/** A shield in the team's colour with its short name. The full name is always written beside it. */
export function Crest({ teams, id, size = 44 }) {
  const { short } = teams.find((t) => t.id === id);
  return (
    <svg className="crest" style={kitOf(teams, id)} viewBox="0 0 48 54" width={`${size / 16}rem`} height={`${(size * 1.125) / 16}rem`} aria-hidden="true">
      <path d="M24 1.5 45 7v21c0 12.5-9 20.5-21 24.500C12 48.5 3 40.5 3 28V7z" fill="var(--kit)" />
      <path d="M24 1.5 45 7v21c0 12.5-9 20.5-21 24.500z" fill="#fff" opacity=".14" />
      <path d="M24 1.5 45 7v21c0 12.5-9 20.5-21 24.500C12 48.5 3 40.5 3 28V7z" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="1.5" />
      <text x="24" y="31" textAnchor="middle" fill="#fff" style={{ font: `700 ${{ 1: 22, 2: 20, 3: 17, 4: 14 }[short.length] || 11}px var(--num)` }}>{short}</text>
    </svg>
  );
}
