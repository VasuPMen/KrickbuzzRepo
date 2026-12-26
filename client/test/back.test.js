import { expect, it } from 'vitest';
import { backFrom } from '../src/lib/back.js';

it('goes to the page above, never outside the site', () => {
  expect(backFrom('/')).toBeNull();
  expect(backFrom('/match/demo')).toBe('/');
  expect(backFrom('/operate/new')).toBe('/');
  expect(backFrom('/operate/ind-aus')).toBe('/');
  expect(backFrom('/operate/ind-aus/edit')).toBe('/operate/ind-aus');
  expect(backFrom('/login', { from: '/match/demo' })).toBe('/match/demo');
  expect(backFrom('/signup', null)).toBe('/');
});
