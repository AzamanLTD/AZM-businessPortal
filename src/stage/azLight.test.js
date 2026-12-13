import { describe, it, expect } from 'vitest';
import { lightForTime } from './azLight';

const at = (h, m = 0) => new Date(Date.UTC(2026, 11, 13, h, m));

describe('lightForTime (Accra = UTC)', () => {
  it('morning light comes from the east, low', () => {
    const l = lightForTime(at(6, 30));
    expect(l.direction[0]).toBeGreaterThan(0.5);
    expect(l.direction[1]).toBeLessThan(0.7);
    expect(l.phase).toBe('day');
    expect(l.color).toBe('#ffffff');
  });
  it('noon light is overhead', () => {
    const l = lightForTime(at(12));
    expect(Math.abs(l.direction[0])).toBeLessThan(0.05);
    expect(l.direction[1]).toBeGreaterThan(0.9);
    expect(l.intensity).toBe(1);
  });
  it('turns warm from 16:30, not before', () => {
    expect(lightForTime(at(16, 29)).color).toBe('#ffffff');
    const warm = lightForTime(at(17, 30));
    expect(warm.phase).toBe('warm');
    expect(warm.color).toBe('#ffb866');
    expect(warm.direction[0]).toBeLessThan(0);
    expect(warm.direction[1]).toBeLessThan(0.6);
  });
  it('is cool and dim at night', () => {
    for (const t of [at(0), at(3), at(20), at(23, 59)]) {
      const l = lightForTime(t);
      expect(l.phase).toBe('night');
      expect(l.color).toBe('#8fa8ff');
      expect(l.intensity).toBeLessThan(0.5);
    }
  });
  it('direction is always a unit vector and never goes below the horizon', () => {
    for (let m = 0; m < 24 * 60; m += 7) {
      const { direction: d } = lightForTime(at(Math.floor(m / 60), m % 60));
      expect(Math.hypot(...d)).toBeCloseTo(1, 2);
      expect(d[1]).toBeGreaterThan(0);
    }
  });
  it('only reads the UTC clock', () => {
    expect(lightForTime(new Date('2026-12-13T12:00:00+05:00')).phase).toBe('day'); // 07:00 UTC
  });
});
