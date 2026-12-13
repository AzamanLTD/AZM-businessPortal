import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p) => readFileSync(resolve(__dirname, '..', p), 'utf8');

describe('calm floating surfaces', () => {
  it('uses a short, light shadow on floating surfaces in both themes', () => {
    const css = read('styles/instrument.css');
    const tokens = [...css.matchAll(/--shadow-float:\s*([^;]+);/g)].map((x) => x[1]);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toBe('0 4px 12px oklch(0.2 0.01 var(--n-h) / 0.08)');
    expect(tokens[1]).toContain('0 8px 20px oklch(0 0 0 / 0.4)');
    for (const t of tokens) expect(t).not.toMatch(/32px/);
  });

  it('toasts fade in place, with no slide or scale', () => {
    const src = read('lib/toast.jsx');
    expect(src).toContain('initial={{ opacity: 0 }}');
    expect(src).not.toMatch(/scale:\s*0\.9/);
    expect(src).not.toMatch(/type:\s*'spring'/);
  });

  it('the shared toast preset only fades', () => {
    const src = read('lib/motion.js');
    const block = src.slice(src.indexOf('  toast: {'), src.indexOf('  toast: {') + 260);
    expect(block).toContain('duration: 0.15');
    expect(block).not.toMatch(/\bx:|scale:/);
  });

  it('has no thumb shadow on the switch and no drop shadow on cut-outs', () => {
    expect(read('components/instrument/Switch.jsx')).not.toContain('boxShadow');
    expect(read('styles/counter.css')).not.toMatch(/data-cutout\][^}]*drop-shadow/);
  });
});
