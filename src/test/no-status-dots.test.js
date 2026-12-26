/**
 * No small coloured circle says how something stands: not beside a heading,
 * not in a label, not on a table or a menu line. A word on a tinted label, a
 * number, or a bar of steps does. This reads the styles and the pages and
 * names any small round mark that is not on the short list below.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const files = (dir, kind) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && kind.test(f.name) && !/\.test\./.test(f.name))
  .map((f) => join(f.parentPath ?? f.path, f.name));

/** Points of a chart's own line, never a state. */
const POINTS = ['.bd-lines__point', '.bd-usual__stem::before'];

const small = (w, h, r) => w >= 3 && w <= 13 && w === h && r >= w * 0.35;
const radius = (word, w) => (/%/.test(word) ? (w * parseFloat(word)) / 100 : parseFloat(word));

/** Every small round filled mark in a stylesheet, by its selector. */
export function marksInStyles(css) {
  const found = [];
  for (const [, selector, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const of = (name) => body.match(new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+)`))?.[1]?.trim();
    const w = parseFloat(of('width')); const h = parseFloat(of('height')); const r = of('border-radius');
    if (!r || !/^[\d.]+px/.test(of('width') || '') || !/background/.test(body)) continue;
    if (small(w, h, radius(r, w))) found.push(selector.trim().split('\n').pop().trim());
  }
  return found;
}

/** The same in a style written on the element itself, or in utility classes. */
export function marksInPages(code) {
  const found = [];
  for (const [whole, body] of code.matchAll(/style=\{\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}\}/g)) {
    const of = (name) => body.match(new RegExp(`\\b${name}: *'?([\\d.]+%?)`))?.[1];
    const w = parseFloat(of('width')); const h = parseFloat(of('height')); const r = of('borderRadius');
    if (r && /background/.test(body) && small(w, h, radius(r, w))) found.push(whole.slice(0, 120));
  }
  for (const [whole] of code.matchAll(/[^"'`]*\bw-(?:1|1\.5|2|2\.5|3) h-(?:1|1\.5|2|2\.5|3)\b[^"'`]*rounded-full[^"'`]*/g)) found.push(whole.slice(0, 120));
  return found;
}

describe('no status dots', () => {
  it('finds one when there is one', () => {
    expect(marksInStyles('.a > i { width: 6px; height: 6px; border-radius: 50%; background: red; }')).toEqual(['.a > i']);
    expect(marksInStyles('.a { width: 40px; height: 6px; border-radius: 3px; background: red; }')).toEqual([]);
    expect(marksInPages("<i style={{ width: 8, height: 8, borderRadius: 4, background: 'red' }} />")).toHaveLength(1);
    expect(marksInPages('<span className="w-1.5 h-1.5 rounded-full bg-ok" />')).toHaveLength(1);
  });

  it('there are none in the styles', () => {
    const found = files('src', /\.css$/).flatMap((f) => marksInStyles(readFileSync(f, 'utf8')).map((m) => `${f}: ${m}`));
    expect(found.filter((m) => !POINTS.some((p) => m.endsWith(p)))).toEqual([]);
  });

  it('there are none in the pages', () => {
    expect(files('src', /\.jsx$/).flatMap((f) => marksInPages(readFileSync(f, 'utf8')).map((m) => `${f}: ${m}`))).toEqual([]);
  });

  it('a label is words in ink: no ground, no edge, no colour of its own', () => {
    const css = readFileSync('src/styles/instrument.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /(^|[\s,+])\.i-tag(--\w+)?(?=[\s,{]|$)/.test(selector));
    expect(rules.length).toBeGreaterThan(2);
    for (const [, selector, body] of rules) {
      expect(body, selector).not.toMatch(/background|border(?!-radius)/);
      expect(body, selector).not.toMatch(/color:(?!\s*var\(--text(-[23])?\))/);
    }
    for (const name of ['go', 'hold', 'cool', 'flux']) {
      const said = [...css.matchAll(new RegExp(`--${name}:\\s*([^;]+);`, 'g'))].map(([, v]) => v.trim());
      expect(said.length, name).toBeGreaterThan(1);
      for (const v of said) expect(v, name).toMatch(/^var\(--text(-[23])?\)$/);
    }
  });
});
