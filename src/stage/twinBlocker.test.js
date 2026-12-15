import { describe, expect, it } from 'vitest';
import { isWeakDevice, twinBlocker } from './twinBlocker';
import { TIER_OVERRIDE_KEY } from './tier';

function win({ reduced = false, webgl = true, cores = 8, memory = 8, stored = null } = {}) {
  return {
    matchMedia: () => ({ matches: reduced }),
    navigator: { hardwareConcurrency: cores, deviceMemory: memory },
    document: { createElement: () => ({ getContext: () => (webgl ? {} : null) }) },
    localStorage: { getItem: (k) => (k === TIER_OVERRIDE_KEY ? stored : null) },
  };
}

describe('twinBlocker', () => {
  it('is off when the build switch is off, whatever the device', () => {
    expect(twinBlocker({ enabled: false, tier: 'full', win: win() })).toBe('off');
  });
  it('lets a capable device through', () => {
    expect(twinBlocker({ enabled: true, tier: 'full', win: win() })).toBeNull();
  });
  it('names reduced motion, no WebGL2 and a chosen Still', () => {
    expect(twinBlocker({ enabled: true, tier: 'still', win: win({ reduced: true }) })).toBe('reduced-motion');
    expect(twinBlocker({ enabled: true, tier: 'still', win: win({ webgl: false }) })).toBe('no-webgl');
    expect(twinBlocker({ enabled: true, tier: 'still', win: win() })).toBe('chosen');
  });
  it('sends a weak device to the flat view', () => {
    expect(isWeakDevice(win({ cores: 2 }))).toBe(true);
    expect(twinBlocker({ enabled: true, tier: 'lite', win: win({ cores: 2 }) })).toBe('weak-device');
    expect(twinBlocker({ enabled: true, tier: 'lite', win: win({ memory: 2 }) })).toBe('weak-device');
  });
  it('lets a weak device through only when the person chose a quality themselves', () => {
    expect(twinBlocker({ enabled: true, tier: 'lite', win: win({ cores: 2, stored: 'lite' }) })).toBeNull();
  });
  it('does not guess when the browser does not say', () => {
    expect(isWeakDevice({ navigator: {} })).toBe(false);
    expect(twinBlocker({ enabled: true, tier: 'full', win: {} })).toBeNull();
  });
});
