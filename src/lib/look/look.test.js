import { describe, expect, it } from 'vitest';
import {
  cleanHex, contrast, hexToOklch, oklchToHex, parseHex, textOn, withContrast,
} from './color';
import {
  PRESETS, defaultLook, deriveLook, matchesPreset, normalizeComfort, normalizeLook, presetLook,
} from './looks';

// Every hue at several lightnesses and strengths: the colours a business might pick.
const anyColours = [];
for (let h = 0; h < 360; h += 20) {
  for (const l of [0.2, 0.35, 0.5, 0.62, 0.75, 0.88, 0.96]) {
    for (const c of [0, 0.06, 0.14, 0.24]) anyColours.push(oklchToHex({ l, c, h }));
  }
}

describe('colour arithmetic', () => {
  it('reads hex in the forms people type and refuses what is not a colour', () => {
    expect(parseHex('#fff')).toEqual([1, 1, 1]);
    expect(cleanHex('1F5FD0')).toBe('#1f5fd0');
    expect(cleanHex('#abc')).toBe('#aabbcc');
    expect(cleanHex('red')).toBe(null);
    expect(cleanHex('#12345')).toBe(null);
    expect(cleanHex(undefined)).toBe(null);
  });

  it('goes to OKLCH and back without moving the colour', () => {
    for (const hex of ['#d9622b', '#1f5fd0', '#1e8a5b', '#e0a100', '#000000', '#ffffff', '#7a3fb8']) {
      expect(oklchToHex(hexToOklch(hex))).toBe(hex);
    }
  });

  it('brings a colour no screen can show back into range, keeping its hue', () => {
    const hex = oklchToHex({ l: 0.6, c: 0.5, h: 145 });
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const back = hexToOklch(hex);
    expect(Math.abs(back.h - 145)).toBeLessThan(4);
    expect(Math.abs(back.l - 0.6)).toBeLessThan(0.02);
  });

  it('measures contrast as WCAG does', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBeCloseTo(1, 5);
  });

  it('whatever the fill, what is written on it can be read', () => {
    for (const fill of anyColours) {
      const on = textOn(fill);
      expect(contrast(fill, on.text), `text on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('writes white on a deep colour and black on a pale one', () => {
    expect(textOn('#1f5fd0').text).toBe('#ffffff');
    expect(textOn('#e0a100').text).toBe('#000000');
    expect(textOn('#ffe98a').text).toBe('#000000');
  });

  it('moves a colour only as far as it must to be read on a surface', () => {
    for (const ground of ['#ffffff', '#f2f0ed', '#1a1815', '#34312e']) {
      for (const colour of anyColours) {
        const readable = withContrast(colour, ground, 4.5);
        expect(contrast(readable, ground), `${colour} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Already readable: left exactly as it was.
    expect(withContrast('#1f5fd0', '#ffffff', 4.5)).toBe('#1f5fd0');
  });
});

describe('a look, as tokens', () => {
  it('every ready-made look is readable in light and in dark', () => {
    for (const preset of PRESETS) {
      for (const dark of [false, true]) {
        const { vars, report } = deriveLook(presetLook(preset.id), dark);
        const where = `${preset.id} ${dark ? 'dark' : 'light'}`;
        expect(contrast(vars['--accent'], vars['--accent-text']), `${where}: text on the colour`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(vars['--accent-ink'], report.ground), `${where}: the colour as text`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('whatever colour a business picks, the result is readable', () => {
    for (const accent of anyColours) {
      for (const dark of [false, true]) {
        for (const paper of ['warm', 'cool', 'stone', 'tinted']) {
          const look = normalizeLook({ accent, paper }, defaultLook());
          const { vars, report } = deriveLook(look, dark);
          expect(contrast(vars['--accent'], vars['--accent-text']), `${accent} text`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(vars['--accent-ink'], report.ground), `${accent} as text on ${paper}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('keeps the colour exactly as chosen when it can be seen', () => {
    const { vars, report } = deriveLook(presetLook('atlantic'), false);
    expect(vars['--accent']).toBe('#1f5fd0');
    expect(report.adjusted).toBe(false);
  });

  it('moves a colour that would vanish, and says it did', () => {
    // Near-white on a light surface.
    const pale = deriveLook(normalizeLook({ accent: '#fffbe6' }), false);
    expect(pale.report.adjusted).toBe(true);
    expect(contrast(pale.vars['--accent'], '#ffffff')).toBeGreaterThan(1.25);
    // A bright brand yellow is not "vanishing": it stays the yellow it is.
    const yellow = deriveLook(normalizeLook({ accent: '#ffd400' }), false);
    expect(yellow.vars['--accent']).toBe('#ffd400');
    expect(yellow.vars['--accent-text']).toBe('#000000');
    expect(yellow.report.adjusted).toBe(false);
    // Navy on a dark surface.
    const navy = deriveLook(normalizeLook({ accent: '#0a1a3a' }), true);
    expect(navy.report.adjusted).toBe(true);
    expect(hexToOklch(navy.vars['--accent']).l).toBeGreaterThan(0.55);
    // Black-and-white look in dark mode: the fill turns light, as it should.
    const ink = deriveLook(presetLook('ink'), true);
    expect(hexToOklch(ink.vars['--accent']).l).toBeGreaterThan(0.9);
  });

  it('tints the paper from the chosen colour only when asked to', () => {
    const blue = normalizeLook({ accent: '#1f5fd0', paper: 'tinted' });
    expect(Number(deriveLook(blue, false).vars['--n-h'])).toBeCloseTo(hexToOklch('#1f5fd0').h, 0);
    expect(deriveLook({ ...blue, paper: 'stone' }, false).vars['--n-c']).toBe('0');
    expect(deriveLook({ ...blue, paper: 'warm' }, false).vars['--n-h']).toBe('75');
  });

  it('draws nothing from the retired choices: a rail, corners, backdrop or band saved before change nothing', () => {
    const old = normalizeLook({ accent: '#c8245c', paper: 'warm', rail: 'tint', shape: 'round', backdrop: 'glow', weave: true });
    expect(deriveLook(old, false).attrs).toEqual({});
    expect(deriveLook(old, false).vars).toEqual(deriveLook({ ...old, rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false }, false).vars);
  });
});

describe('what was stored is never trusted', () => {
  it('keeps what it understands and replaces the rest', () => {
    const base = defaultLook('HOTEL');
    expect(normalizeLook(null, base)).toEqual(base);
    expect(normalizeLook('nonsense', base)).toEqual(base);
    const mixed = normalizeLook({ accent: 'javascript:alert(1)', paper: 'cool', rail: 'neon', shape: 'round', weave: 'yes', backdrop: 7 }, base);
    expect(mixed.accent).toBe(base.accent);
    expect(mixed.paper).toBe('cool');
    expect(mixed.rail).toBe(base.rail);
    expect(mixed.shape).toBe('round');
    expect(mixed.weave).toBe(base.weave);
    expect(mixed.backdrop).toBe(base.backdrop);
  });

  it('there is always a starting look, and it is one of the ready-made ones', () => {
    expect(matchesPreset(defaultLook())).toBe(true);
    expect(matchesPreset(defaultLook('SOMETHING_NOBODY_SELLS'))).toBe(true);
    expect(defaultLook().accent).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("a look is a preset only while it has that preset's colour and paper", () => {
    expect(matchesPreset(presetLook('kakum'))).toBe(true);
    expect(matchesPreset({ ...presetLook('kakum'), accent: '#123456' })).toBe(false);
    expect(matchesPreset({ ...presetLook('kakum'), paper: 'cool' })).toBe(false);
    expect(matchesPreset({ ...presetLook('kakum'), preset: null })).toBe(false);
    // A look saved before, with a retired choice in it, is still the preset it was.
    expect(matchesPreset({ ...presetLook('kakum'), shape: 'round', backdrop: 'weave', weave: true })).toBe(true);
  });

  it('comfort falls back to light, full movement, page names shown', () => {
    expect(normalizeComfort(undefined)).toEqual({ mode: 'light', motion: 'full', sidenav: 'open', tabs: 'top' });
    expect(normalizeComfort({ mode: 'auto', motion: 'calm', sidenav: 'collapsed', tabs: 'left' })).toEqual({ mode: 'auto', motion: 'calm', sidenav: 'collapsed', tabs: 'left' });
    expect(normalizeComfort({ mode: 'sepia', motion: 3, sidenav: {}, tabs: 'bottom' })).toEqual({ mode: 'light', motion: 'full', sidenav: 'open', tabs: 'top' });
    // The old menu choice is dropped, not carried.
    expect(normalizeComfort({ mode: 'dark', menu: 'pinned' })).toEqual({ mode: 'dark', motion: 'full', sidenav: 'open', tabs: 'top' });
  });
});

describe('movement is the visual tier', () => {
  it('Full, Lite and Calm (Still) map to the three tiers, and anything else is Full', async () => {
    const { tierOfMotion, MOTIONS } = await import('./looks');
    expect(Object.keys(MOTIONS)).toEqual(['full', 'lite', 'calm']);
    expect(tierOfMotion('full')).toBe('full');
    expect(tierOfMotion('lite')).toBe('lite');
    expect(tierOfMotion('calm')).toBe('still');
    expect(tierOfMotion('nonsense')).toBe('full');
    expect(normalizeComfort({ motion: 'lite' }).motion).toBe('lite');
  });
});
