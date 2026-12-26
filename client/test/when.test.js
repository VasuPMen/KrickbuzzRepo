import { describe, expect, it } from 'vitest';
import { fromInput, startTime, toInput } from '../src/lib/when.js';

describe('match start times', () => {
  it('survive the trip through the form', () => {
    expect(toInput(fromInput('2027-01-05T19:30'))).toBe('2027-01-05T19:30');
    expect(fromInput('')).toBeNull();
    expect(toInput(null)).toBe('');
  });

  it('show the year only when it is not this one', () => {
    const at = fromInput('2027-01-05T19:30');
    expect(startTime(at, new Date(2027, 0, 1))).toMatch(/5 Jan.*7:30/);
    expect(startTime(at, new Date(2027, 0, 1))).not.toMatch(/2027/);
    expect(startTime(at, new Date(2026, 11, 26))).toMatch(/2027/);
  });
});
