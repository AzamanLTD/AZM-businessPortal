import { describe, expect, it } from 'vitest';
import { auditBrand, extractPalette, mayUsePrimary, proposeBrand, readablePrimary } from '@/lib/brandKit';
import { contrast } from '@/lib/look/color';

/** An ImageData-shaped picture made of [hex, count] runs. */
function picture(runs) {
  const px = [];
  for (const [hex, n, alpha = 255] of runs) {
    const v = parseInt(hex.slice(1), 16);
    for (let i = 0; i < n; i += 1) px.push((v >> 16) & 255, (v >> 8) & 255, v & 255, alpha);
  }
  return { data: Uint8ClampedArray.from(px), width: px.length / 4, height: 1 };
}

describe('extractPalette', () => {
  it('reports the small coloured mark before the large white field', () => {
    const palette = extractPalette(picture([['#ffffff', 800], ['#c8245c', 150], ['#1a1815', 50]]));
    expect(palette[0].hex).toBe('#c8245c');
    expect(palette.map((c) => c.hex)).toContain('#ffffff');
  });

  it('ignores see-through pixels and invents nothing from an empty picture', () => {
    expect(extractPalette(picture([['#ff0000', 100, 0]]))).toEqual([]);
    expect(extractPalette({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toEqual([]);
    expect(extractPalette(null)).toEqual([]);
  });

  it('merges near-identical shades instead of reporting a gradient six times', () => {
    const palette = extractPalette(picture([['#c8245c', 100], ['#c9255d', 100], ['#c7235b', 100]]));
    expect(palette).toHaveLength(1);
    expect(palette[0].share).toBeCloseTo(1, 5);
  });
});

describe('proposeBrand', () => {
  it('takes primary, a differently hued accent and a dark neutral from the logo', () => {
    const palette = extractPalette(picture([['#ffffff', 500], ['#1f5fd0', 300], ['#e0a100', 100], ['#2b2b2b', 100]]));
    const p = proposeBrand(palette);
    expect(p.primary).toBe('#1f5fd0');
    expect(p.accent).toBe('#e0a100');
    expect(p.neutral).toBe('#2b2b2b');
    expect(p.derived).toEqual({ accent: false, neutral: false });
  });

  it('works out an accent and a neutral, and says so, when the logo has one colour', () => {
    const p = proposeBrand(extractPalette(picture([['#ffffff', 700], ['#1e8a5b', 300]])));
    expect(p.primary).toBe('#1e8a5b');
    expect(p.derived).toEqual({ accent: true, neutral: true });
    expect(p.accent).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('proposes nothing for a black and white logo', () => {
    expect(proposeBrand(extractPalette(picture([['#ffffff', 700], ['#000000', 300]])))).toBeNull();
    expect(proposeBrand([])).toBeNull();
  });
});

describe('auditBrand', () => {
  it('passes a dark blue and names the checked pairs for both modes', () => {
    const rows = auditBrand({ primary: '#1f3a8a', accent: '#1f3a8a', neutral: '#222222' });
    expect(rows.find((r) => r.id === 'primary-text-light').pass).toBe(true);
    expect(rows.find((r) => r.id === 'primary-text-dark').pass).toBe(false);
    expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining(['primary-text-light', 'primary-text-dark', 'accent-text-light', 'accent-text-dark', 'neutral-text-light', 'neutral-text-dark', 'primary-button-label']));
  });

  it('flags a yellow as text on white and offers a shade that does pass', () => {
    const row = auditBrand({ primary: '#f5c400', accent: '#f5c400', neutral: '#222222' }).find((r) => r.id === 'primary-text-light');
    expect(row.pass).toBe(false);
    expect(row.ratio).toBeLessThan(4.5);
    expect(contrast(row.suggest, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(row.fix).toContain(row.suggest);
    expect(row.fix).toMatch(/light screens/);
  });

  it('gives unknown, not a pass, for a colour that is not there', () => {
    const rows = auditBrand({ primary: null, accent: 'nope', neutral: undefined });
    expect(rows.every((r) => r.ratio === null && r.pass === null)).toBe(true);
  });
});

describe('mayUsePrimary', () => {
  it('refuses nothing chosen', () => {
    expect(mayUsePrimary({ primary: null }).ok).toBe(false);
    expect(mayUsePrimary({ primary: 'zzz' }).ok).toBe(false);
  });

  it('allows a colour that reads on one side only', () => {
    expect(mayUsePrimary({ primary: '#1f3a8a' }).ok).toBe(true);
    expect(mayUsePrimary({ primary: '#f5c400' }).ok).toBe(true);
  });

  it('refuses a mid-grey that reads as text on neither a light nor a dark screen', () => {
    const verdict = mayUsePrimary({ primary: '#777777' });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/lighter or a darker/);
  });
});

describe('readablePrimary', () => {
  it('returns null when nothing needs fixing and a passing shade when it does', () => {
    expect(readablePrimary('#777777')).not.toBeNull();
    expect(contrast(readablePrimary('#f5c400'), '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(readablePrimary('not a colour')).toBeNull();
  });
});
