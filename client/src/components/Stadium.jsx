/** The ground at night, behind the score. Decoration only. The floodlight hangs from the top edge
    and the stands sit on the bottom one, so neither is cropped whatever shape the space is. */
export function Stadium() {
  return (
    <>
      <svg className="floodlight" viewBox="0 0 400 400" aria-hidden="true">
        <defs><radialGradient id="glow"><stop offset="0" stopColor="#f3f6d8" stopOpacity=".42" /><stop offset="1" stopColor="#f3f6d8" stopOpacity="0" /></radialGradient></defs>
        <circle cx="200" cy="110" r="200" fill="url(#glow)" />
        <path d="M195 130h10l9 270h-28z" fill="#0b2233" />
        <path d="M130 62l140 10v74l-140 12z" fill="#0e2a3d" />
        {[0, 1, 2].map((r) => [0, 1, 2, 3, 4].map((c) => <circle key={`${r}${c}`} cx={147 + c * 26.5} cy={82 + r * 25 - (r - 1) * c * 1.4} r="8" fill="#fdfbe6" />))}
      </svg>
      <svg className="stadium" viewBox="0 200 1600 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <defs>
          <linearGradient id="grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1c7447" /><stop offset="1" stopColor="#0d4a2e" /></linearGradient>
          <pattern id="crowd" width="22" height="14" patternUnits="userSpaceOnUse">
            <circle cx="4" cy="4" r="1.7" fill="#7fa9bd" /><circle cx="14" cy="6" r="1.7" fill="#c9d7da" /><circle cx="9" cy="11" r="1.7" fill="#d98c5f" /><circle cx="19" cy="12" r="1.7" fill="#5f8ba1" />
          </pattern>
        </defs>
        <path d="M0 214Q800 292 1600 214v120H0z" fill="#0d2b3e" />
        <path d="M0 226Q800 302 1600 226v84H0z" fill="url(#crowd)" opacity=".38" />
        <path d="M0 206Q800 284 1600 206v9Q800 293 0 215z" fill="#28566c" />
        <path d="M0 304Q800 340 1600 304v116H0z" fill="url(#grass)" />
        {[0, 2, 4, 6, 8].map((i) => <path key={i} d={`M${i * 178 - 20} 300h178l${(i - 3.5) * 46 + 20} 130h-220z`} fill="#fff" opacity=".045" />)}
        <path d="M0 304Q800 340 1600 304v6Q800 346 0 310z" fill="#eef3ea" opacity=".75" />
      </svg>
    </>
  );
}

/** The ball crashing into the stumps, for the home page. */
export function Bowled() {
  const stump = (x, turn) => (
    <g key={x} transform={`rotate(${turn} ${x + 13} 470)`}>
      <rect x={x} y="150" width="26" height="320" rx="9" fill="#e9c27c" />
      <path d={`M${x + 16} 150h1a9 9 0 0 1 9 9v302a9 9 0 0 1-9 9h-1z`} fill="#b98a45" />
      <path d={`M${x} 178h26v9h-26zM${x} 196h26v5h-26z`} fill="#8a5a24" />
    </g>
  );
  return (
    <svg className="bowled" viewBox="0 0 560 500" aria-hidden="true">
      <ellipse cx="300" cy="470" rx="230" ry="24" fill="#06281a" opacity=".55" />
      {stump(218, -7)}{stump(290, 2)}{stump(362, 15)}
      <rect x="236" y="92" width="86" height="15" rx="7.5" fill="#f0d096" transform="rotate(-28 279 99)" />
      <rect x="366" y="58" width="86" height="15" rx="7.5" fill="#f0d096" transform="rotate(34 409 65)" />
      <path d="M20 330 168 262M4 286l138-46M52 372l128-74" stroke="#fff" strokeOpacity=".3" strokeWidth="7" strokeLinecap="round" />
      <circle cx="214" cy="246" r="50" fill="#c4281d" />
      <path d="M249 211a50 50 0 1 1-70 70 62 62 0 0 0 70-70z" fill="#8c160f" />
      <path d="M182 210c26 14 50 40 62 74M194 201c26 16 48 42 58 72" fill="none" stroke="#fbeee0" strokeWidth="4" strokeDasharray="7 5" />
      <circle cx="194" cy="224" r="9" fill="#ff8d7d" opacity=".55" />
    </svg>
  );
}
