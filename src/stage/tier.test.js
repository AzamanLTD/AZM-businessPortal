import { describe, it, expect } from 'vitest';
import { computeTier, readOverride, writeOverride, TIER_OVERRIDE_KEY, maxTierFor } from './tier';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

describe('computeTier', () => {
  it('full on a capable machine', () => expect(computeTier({ cores: 8, memory: 8 })).toBe('full'));
  it('lite on weak hardware', () => {
    expect(computeTier({ cores: 2, memory: 8 })).toBe('lite');
    expect(computeTier({ cores: 8, memory: 2 })).toBe('lite');
  });
  it('still without WebGL2 or with reduced motion, and no override lifts it', () => {
    expect(computeTier({ cores: 8, webgl2: false, override: 'full' })).toBe('still');
    expect(computeTier({ cores: 8, reducedMotion: true, override: 'full' })).toBe('still');
  });
  it('override can lower or raise within what the device can do', () => {
    expect(computeTier({ cores: 8, override: 'lite' })).toBe('lite');
    expect(computeTier({ cores: 8, override: 'still' })).toBe('still');
    expect(computeTier({ cores: 2, override: 'full' })).toBe('full');
  });
  it('ignores a bad override', () => expect(computeTier({ cores: 8, override: 'ultra' })).toBe('full'));
  it('unknown hardware numbers count as capable', () => expect(computeTier({})).toBe('full'));
  it('max tier', () => {
    expect(maxTierFor({ reducedMotion: true })).toBe('still');
    expect(maxTierFor({})).toBe('full');
  });
});

describe('override storage', () => {
  it('round-trips under the agreed key', () => {
    const s = mem();
    writeOverride(s, 'lite');
    expect(s.getItem(TIER_OVERRIDE_KEY)).toBe('lite');
    expect(TIER_OVERRIDE_KEY).toBe('azaman_visual_tier_override');
    expect(readOverride(s)).toBe('lite');
    writeOverride(s, null);
    expect(readOverride(s)).toBeNull();
  });
  it('survives blocked storage', () => {
    const bad = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
    expect(readOverride(bad)).toBeNull();
    expect(() => writeOverride(bad, 'lite')).not.toThrow();
  });
});
