/** A cricket ground from above. Decoration only; its colours come from the page it sits on. */
export function Ground({ ball = false }) {
  return (
    <svg className="ground" viewBox="0 0 1000 640" aria-hidden="true">
      <defs><clipPath id="field"><ellipse cx="500" cy="320" rx="478" ry="300" /></clipPath></defs>
      <ellipse cx="500" cy="320" rx="478" ry="300" fill="var(--turf)" />
      <g clipPath="url(#field)">
        <g transform="rotate(-14 500 320)">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <path key={i} d={`M${-60 + i * 160} -200h80v1040h-80z`} fill="var(--mown)" />)}
        </g>
      </g>
      <ellipse cx="500" cy="320" rx="456" ry="282" fill="none" stroke="var(--rope)" strokeWidth="6" />
      <ellipse className="inner" cx="500" cy="320" rx="236" ry="150" fill="none" stroke="var(--rope)" strokeWidth="3" strokeDasharray="14 14" />
      <g className="inner" transform="rotate(-14 500 320)">
        <path d="M474 218h52v204h-52z" fill="var(--pitch)" />
        <path d="M466 240h68M466 400h68M480 226h40M480 414h40" stroke="var(--crease)" strokeWidth="3" />
      </g>
      {ball && (
        <>
          <path d="M508 262C560 40 720 10 800 150" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="5" strokeLinecap="round" strokeDasharray="2 16" />
          <ellipse cx="846" cy="330" rx="92" ry="26" fill="#06281a" opacity=".45" />
          <circle cx="820" cy="222" r="92" fill="#c4281d" />
          <path d="M885 157a92 92 0 1 1-130 130 112 112 0 0 0 130-130z" fill="#92180f" />
          <path d="M762 151c50 24 94 70 118 140M786 137c48 28 88 74 110 134" fill="none" stroke="#fbeee0" strokeWidth="6" strokeDasharray="11 8" />
          <ellipse cx="780" cy="184" rx="18" ry="12" fill="#ff8d7d" opacity=".5" transform="rotate(-38 780 184)" />
        </>
      )}
    </svg>
  );
}
