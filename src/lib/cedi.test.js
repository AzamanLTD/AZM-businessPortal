import { describe, expect, it } from 'vitest';
import {
  DASH, RATE_MAX_AGE_MS, cediFigure, cediText, fmtGhs, fromUsdc, inCurrency, showCedi, sumFigures, toAmount, usableRate,
} from './cedi';

const NOW = Date.parse('2026-12-07T12:00:00Z');

describe('the cedi formatter', () => {
  it('writes cedis with the cedi sign, grouped, two places', () => {
    expect(fmtGhs(1234)).toBe('GH₵ 1,234.00');
    expect(fmtGhs('15.5')).toBe('GH₵ 15.50');
    expect(fmtGhs(-3)).toBe('-GH₵ 3.00');
    expect(fmtGhs(0)).toBe('GH₵ 0.00');
  });

  it('is a dash, never 0, when there is no figure', () => {
    expect(fmtGhs(null)).toBe(DASH);
    expect(fmtGhs(undefined)).toBe(DASH);
    expect(fmtGhs('')).toBe(DASH);
    expect(fmtGhs('abc')).toBe(DASH);
    expect(toAmount(true)).toBeNull();
  });
});

describe('the ≈ rule', () => {
  it('shows real cedis exactly', () => {
    expect(cediText({ ghs: '250.00' }, 12)).toBe('GH₵ 250.00');
    expect(cediText({ ghs: 250 }, null)).toBe('GH₵ 250.00');
    expect(inCurrency(40, 'GHS', null)).toBe('GH₵ 40.00');
  });

  it('converts a USDC-only figure at the rate and marks it approximate', () => {
    expect(fromUsdc(10, 12.5)).toBe('≈ GH₵ 125.00');
    expect(inCurrency(10, 'USDC', 12.5)).toBe('≈ GH₵ 125.00');
    expect(inCurrency(10, null, 12.5)).toBe('≈ GH₵ 125.00');
  });

  it('adds a real cedi part to a converted part, and the total is ≈', () => {
    expect(cediFigure({ ghs: 100, usdc: 10 }, 12.5)).toEqual({ amount: 225, approx: true, unavailable: false });
    expect(cediText({ ghs: 100, usdc: 10 }, 12.5)).toBe('≈ GH₵ 225.00');
  });

  it('a zero USDC part needs no rate and makes nothing approximate', () => {
    expect(cediText({ ghs: 100, usdc: 0 }, null)).toBe('GH₵ 100.00');
    expect(cediText({ usdc: 0 }, null)).toBe('GH₵ 0.00');
  });

  it('sums figures, ≈ when any part was converted', () => {
    const exact = cediFigure({ ghs: 5 }, 10);
    const converted = cediFigure({ usdc: 1 }, 10);
    expect(showCedi(sumFigures([exact, exact]))).toBe('GH₵ 10.00');
    expect(showCedi(sumFigures([exact, converted]))).toBe('≈ GH₵ 15.00');
    expect(showCedi(sumFigures([]))).toBe(DASH);
  });
});

describe('the dash rule', () => {
  it('a figure that needs converting is a dash when there is no rate, never 0 and never USDC', () => {
    for (const rate of [null, undefined, 0, -1, 'x']) {
      const text = fromUsdc(10, rate);
      expect(text).toBe(DASH);
      expect(text).not.toMatch(/USDC|\$/);
    }
    expect(cediFigure({ ghs: 100, usdc: 10 }, null)).toEqual({ amount: null, approx: true, unavailable: true });
  });

  it('a sum with an unconvertible part is unavailable as a whole', () => {
    const f = sumFigures([cediFigure({ ghs: 5 }, null), cediFigure({ usdc: 1 }, null)]);
    expect(f.unavailable).toBe(true);
    expect(showCedi(f)).toBe(DASH);
  });

  it('uses the server rate only while it is fresh', () => {
    const fresh = new Date(NOW - 60_000).toISOString();
    const old = new Date(NOW - RATE_MAX_AGE_MS - 1).toISOString();
    expect(usableRate({ ghsPerUsdc: 12.4, lastSync: fresh }, NOW)).toBe(12.4);
    expect(usableRate({ ghsPerUsdc: 12.4, lastSync: old }, NOW)).toBeNull();
    expect(usableRate({ ghsPerUsdc: 12.4, lastSync: null }, NOW)).toBeNull();
    expect(usableRate({ ghsPerUsdc: 0, lastSync: fresh }, NOW)).toBeNull();
    expect(usableRate({ ghsPerUsdc: 12.4, lastSync: fresh, failed: true }, NOW)).toBeNull();
  });
});
