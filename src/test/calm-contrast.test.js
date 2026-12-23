// The calm pass keeps text readable: every written word in the neutral ink and
// every status word on its own tint meets WCAG AA (4.5:1) in light and dark.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(process.cwd(), 'src/styles/instrument.css'), 'utf8');
const primitives = css.slice(css.indexOf('--p-ink-00'), css.indexOf('--p-ink-99') + 80);
const lightTokens = css.slice(css.indexOf('2. SEMANTIC TOKENS'), css.indexOf('3. SEMANTIC TOKENS'));
const darkTokens = css.slice(css.indexOf('.dark {'), css.indexOf('Names older pages use'));

function declared(source, name) {
  const m = source.match(new RegExp(`${name}:\\s*([^;]+);`));
  return m ? m[1].trim() : null;
}
// oklch(L C H) -> linear sRGB luminance. n-c is 1 and n-h is 75, the defaults.
function toRgb(value, scope) {
  let v = value;
  for (let i = 0; i < 4 && v.startsWith('var('); i += 1) {
    const ref = v.match(/var\((--[\w-]+)\)/)[1];
    v = declared(scope, ref) || declared(primitives, ref) || declared(lightTokens, ref);
  }
  if (v.startsWith('#')) {
    const n = parseInt(v.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
  }
  const m = v.match(/oklch\(\s*([\d.]+)\s+(?:calc\(([\d.]+)\s*\*\s*var\(--n-c\)\)|([\d.]+))\s+(?:var\(--n-h\)|([\d.]+))/);
  expect(m, `cannot read ${value}`).not.toBeNull();
  const L = Number(m[1]); const C = Number(m[2] ?? m[3]); const h = ((m[4] ? Number(m[4]) : 75) * Math.PI) / 180;
  const a = C * Math.cos(h); const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.7076147010 * s];
  return lin.map((x) => { const c = Math.min(1, Math.max(0, x)); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; });
}
function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(fg, bg, scope) {
  const a = luminance(toRgb(fg, scope)); const b = luminance(toRgb(bg, scope));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const inks = ['--text', '--text-2', '--text-3'];
const grounds = ['--surface', '--surface-sunk', '--bg'];
const statuses = ['go', 'hold', 'stop', 'cool', 'flux'];

describe.each([['light', lightTokens], ['dark', darkTokens]])('%s theme contrast', (_name, scope) => {
  for (const ink of inks) {
    for (const ground of grounds) {
      it(`${ink} on ${ground} is at least 4.5:1`, () => {
        const fg = declared(scope, ink) || declared(lightTokens, ink);
        const bg = declared(scope, ground) || declared(lightTokens, ground);
        expect(ratio(fg, bg, scope) ).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
  for (const tone of statuses) {
    it(`status ${tone} words on their tint are at least 4.5:1`, () => {
      expect(ratio(declared(scope, `--${tone}`), declared(scope, `--${tone}-bg`), scope)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('the contrast measure itself', () => {
  it('reads black on white as 21:1 and a pale grey on white as under 4.5:1', () => {
    expect(ratio('#000000', '#ffffff', lightTokens)).toBeCloseTo(21, 0);
    expect(ratio('#b0b0b0', '#ffffff', lightTokens)).toBeLessThan(4.5);
  });
  it('reads the ink token as near black on the surface', () => {
    expect(ratio(declared(lightTokens, '--text'), declared(lightTokens, '--surface'), lightTokens)).toBeGreaterThan(14);
  });
});
