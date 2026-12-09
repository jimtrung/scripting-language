import { describe, it, expect } from 'vitest';
import { formatVnd, computeAnnualSavings } from './premium.api';

describe('premium.api helpers', () => {
  it('formats VND currency values cleanly', () => {
    expect(formatVnd(59000)).toContain('59');
    expect(formatVnd(59000)).toContain('₫');
    expect(formatVnd(0)).toBe('0 ₫');
    expect(formatVnd(null)).toBe('0 ₫');
  });

  it('computes annual savings and effective monthly price accurately', () => {
    const result = computeAnnualSavings({
      monthlyPrice: 59000,
      annualPrice: 590000,
    });
    expect(result.savedAmount).toBe(118000);
    expect(result.savedPercent).toBe(17);
    expect(result.effectiveMonthly).toBe(Math.round(590000 / 12));
  });

  it('returns zero savings when annual price is not discounted', () => {
    const result = computeAnnualSavings({
      monthlyPrice: 0,
      annualPrice: 0,
    });
    expect(result.savedAmount).toBe(0);
    expect(result.savedPercent).toBe(0);
  });
});
