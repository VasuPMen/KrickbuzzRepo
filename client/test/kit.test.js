import { expect, it } from 'vitest';
import { kitOf, wearing } from '../src/lib/kit.js';

it('never gives both teams the same colour', () => {
  for (const other of ['Goa Gulls', 'Pune Panthers', 'India', 'Australia', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
    const teams = [{ id: '1', name: 'India' }, { id: '2', name: other }];
    expect(kitOf(teams, '1')).not.toEqual(kitOf(teams, '2'));
  }
});

it('dresses the page in the colour of the side batting now', () => {
  const teams = [{ id: '1', name: 'India' }, { id: '2', name: 'Australia' }];
  const team = (innings) => wearing({ teams, innings })['--team'];
  expect(team([])).toBe(kitOf(teams, '1')['--kit']);
  expect(team([{ battingTeam: '1' }, { battingTeam: '2' }])).toBe(kitOf(teams, '2')['--kit']);
});
