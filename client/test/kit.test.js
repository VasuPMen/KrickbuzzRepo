import { expect, it } from 'vitest';
import { kitOf } from '../src/lib/kit.js';

it('never gives both teams the same colour', () => {
  for (const other of ['Goa Gulls', 'Pune Panthers', 'India', 'Australia', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
    const teams = [{ id: '1', name: 'India' }, { id: '2', name: other }];
    expect(kitOf(teams, '1')).not.toEqual(kitOf(teams, '2'));
  }
});
