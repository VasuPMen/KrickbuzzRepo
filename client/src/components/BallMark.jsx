/** The coloured marker for one delivery. The text carries the meaning; colour only repeats it. */
export function BallMark({ label, large = false }) {
  let kind = 'run';
  if (label.startsWith('W')) kind = 'wicket';
  else if (label === '•') kind = 'dotball';
  else if (/[a-z]/.test(label)) kind = 'extra';
  else if (label === '4') kind = 'four';
  else if (label === '6') kind = 'six';
  const spoken = { '•': 'no run', W: 'wicket' }[label] || label
    .replace(/(\d+)wd/, '$1 wide').replace(/(\d+)nb/, '$1 no-ball').replace(/(\d+)lb/, '$1 leg-bye').replace(/(\d+)b$/, '$1 bye');
  return (
    <span className={`mark ${kind} ${large ? 'large' : ''}`}>
      <span aria-hidden="true">{label}</span>
      <span className="sr-only">{spoken}</span>
    </span>
  );
}
