// Solid colours carry white text; bright ones are for text and buttons on a dark page.
const KITS = [
  ['#c2302a', '#ff8a80'], ['#1c5fc0', '#74b4ff'], ['#7038b0', '#c9a2ff'], ['#a84e08', '#ffb768'],
  ['#0c7166', '#57dcc8'], ['#a31c5c', '#ff8fbf'], ['#3d4db3', '#a3b0ff'], ['#49730f', '#bde066'],
];

const pick = (name) => [...name].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 9973, 7) % KITS.length;

/** A team keeps its colour everywhere; if both sides land on the same one, the second changes. */
export function kitOf(teams, id) {
  const [first, second] = teams.map((t) => pick(t.name));
  const mine = teams[0].id === id ? first : second === first ? (second + 1) % KITS.length : second;
  return { '--kit': KITS[mine][0], '--kit-bright': KITS[mine][1] };
}

/** A match page wears the colour of the side batting now, or the first side before play. */
export function wearing({ teams, innings }) {
  const id = innings.at(-1)?.battingTeam ?? teams[0].id;
  const other = teams.find((t) => t.id !== id);
  const mine = kitOf(teams, id);
  return { '--team': mine['--kit'], '--team-bright': mine['--kit-bright'], '--rival': kitOf(teams, other.id)['--kit'] };
}
