// The vertical colours are a thread, never a risk to legibility: whatever the
// mode, the colour as text reads on every surface it sits on, and what is
// written on the fill reads too.
import { describe, expect, it } from 'vitest';
import { PRESETS, deriveLook, presetLook } from '@/lib/look/looks';
import { contrast } from '@/lib/look/color';
import { VERTICAL_HUES, surfacesFor, verticalTokens } from './identity';

const KEYS = Object.keys(VERTICAL_HUES);

describe('the five vertical colours', () => {
  it('are the app\'s own, and only five', () => {
    expect(VERTICAL_HUES).toEqual({ eat: '#E4572E', shop: '#7B5CD6', stay: '#0E9AA7', ride: '#2F9E5B', fuel: '#E0A100' });
    expect(verticalTokens('real-estate', false)).toBeNull();
    expect(verticalTokens(undefined, true)).toBeNull();
  });

  it.each(KEYS.flatMap((k) => [[k, false], [k, true]]))('%s (dark: %s) reads as text on the card, the sunk tone and its own tint', (key, dark) => {
    const { report } = verticalTokens(key, dark);
    expect(report.inkOnSheet).toBeGreaterThanOrEqual(4.5);
    expect(report.inkOnSunk).toBeGreaterThanOrEqual(4.5);
    expect(report.inkOnSoft).toBeGreaterThanOrEqual(4.5);
    expect(report.onRatio).toBeGreaterThanOrEqual(3);
  });

  it('keeps the fill exactly the app\'s colour: only the text colour is moved', () => {
    KEYS.forEach((k) => expect(verticalTokens(k, false).vars['--v'].toLowerCase()).toBe(VERTICAL_HUES[k].toLowerCase()));
  });

  it('writes only vertical variables, and never the business\'s accent', () => {
    const names = Object.keys(verticalTokens('eat', false).vars);
    expect(names.sort()).toEqual(['--v', '--v-edge', '--v-ink', '--v-on', '--v-soft']);
  });
});

describe('the business\'s look, whatever it picks, stays readable beside a vertical', () => {
  it.each([false, true])('every ready-made look, dark: %s', (dark) => {
    const { sheet } = surfacesFor(dark);
    PRESETS.forEach((p) => {
      const { vars } = deriveLook(presetLook(p.id), dark);
      expect(contrast(vars['--accent-ink'], sheet), p.id).toBeGreaterThanOrEqual(4.5);
    });
  });
});
