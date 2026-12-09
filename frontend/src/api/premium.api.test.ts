import { describe, it, expect } from 'vitest';
import { formatVnd, computeYearlySavings } from './premium.api';

describe('premium.api helpers (single Premium plan)', () => {
  it('formats VND currency values cleanly', () => {
    expect(formatVnd(59000)).toContain('59');
    expect(formatVnd(59000)).toContain('₫');
    expect(formatVnd(0)).toBe('0 ₫');
    expect(formatVnd(null)).toBe('0 ₫');
  });

  it('computes yearly savings and effective monthly price accurately', () => {
    const result = computeYearlySavings(59000, 590000);
    expect(result.savedAmount).toBe(118000);
    expect(result.savedPercent).toBe(17);
    expect(result.effectiveMonthly).toBe(Math.round(590000 / 12));
  });

  it('returns zero savings when yearly price is not discounted', () => {
    const result = computeYearlySavings(59000, 708000);
    expect(result.savedAmount).toBe(0);
    expect(result.savedPercent).toBe(0);
  });
});
