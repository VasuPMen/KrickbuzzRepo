import { expect, it } from 'vitest';
import { backFrom, landingFor } from '../src/lib/back.js';

it('goes to the page above, never outside the site', () => {
  expect(backFrom('/')).toBeNull();
  expect(backFrom('/match/demo')).toBe('/');
  expect(backFrom('/operate/new')).toBe('/');
  expect(backFrom('/operate/ind-aus')).toBe('/');
  expect(backFrom('/operate/ind-aus/edit')).toBe('/operate/ind-aus');
  expect(backFrom('/login', { from: '/match/demo' })).toBe('/match/demo');
  expect(backFrom('/signup', null)).toBe('/');
});

it('never lands a fan on an admin page after logging in', () => {
  const [fan, admin] = [{ role: 'fan' }, { role: 'admin' }];
  expect(landingFor(fan, '/operate/ind-aus')).toBe('/');
  expect(landingFor(admin, '/operate/ind-aus')).toBe('/operate/ind-aus');
  expect(landingFor(fan, '/match/demo')).toBe('/match/demo');
  expect(landingFor(fan)).toBe('/');
});
