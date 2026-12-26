// The design contract of the today page, read from its sources: theme tokens
// only, Hugeicons only, nothing that glows or is raised at rest, no motion
// that ignores the tier, and every effect reduced under reduced motion.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p) => readFileSync(resolve(__dirname, '..', p), 'utf8');
const JSX = ['pages/TodayHome.jsx', 'pages/Home.jsx', 'components/today/Figure.jsx', 'components/today/Panes.jsx', 'components/today/Waiting.jsx', 'components/today/MoneyDays.jsx'];
const CSS = read('styles/today.css');

describe('the today page keeps to the theme', () => {
  it('has no pixel literals and no colour literals in its markup', () => {
    for (const file of JSX) {
      const src = read(file);
      // The only inline sizes are a meter's width in percent and the chart's dot radius.
      expect(src, file).not.toMatch(/\b\d+(\.\d+)?px\b/);
      expect(src, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src, file).not.toMatch(/\brgba?\(|\bhsla?\(/);
    }
  });

  it('draws its icons only through the shared Hugeicons set', () => {
    for (const file of JSX) {
      const src = read(file);
      expect(src, file).not.toMatch(/from 'lucide-react'/);
      expect(src, file).not.toMatch(/@hugeicons\//);
    }
  });

  it('has no glow, no decorative shadow, no blur and no gradient wash', () => {
    expect(CSS).not.toMatch(/box-shadow|text-shadow|drop-shadow|filter:|backdrop-filter|gradient\(/);
    for (const file of JSX) expect(read(file), file).not.toMatch(/boxShadow|textShadow|filter:|backdropFilter|gradient\(/);
  });

  it('styles with the kit tokens: no colour literals in the stylesheet', () => {
    expect(CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(CSS).not.toMatch(/\brgba?\(|\bhsla?\(|\boklch\(/);
  });

  it('has a Full, a Lite and a Still version of its entrance, and none under reduced motion', () => {
    expect(CSS).toContain(".td[data-tier='full'] .td-frame");
    expect(CSS).toContain(".td[data-tier='lite'] .td-frame");
    expect(CSS).toContain(".td[data-tier='still'] .td-frame { animation: none; }");
    expect(CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)[^}]*animation: none/);
  });

  it('draws avatars as squircles, not circles', () => {
    expect(CSS).toMatch(/\.td-avatar\s*\{[^}]*border-radius: 32%/);
    expect(CSS).not.toMatch(/\.td-avatar\s*\{[^}]*border-radius: 50%/);
  });

  it('puts every live figure in the shared state frame, and never draws a bare 0 for an unknown', () => {
    expect(read('components/today/Figure.jsx')).toContain('TwinStateFrame');
    expect(read('components/today/Panes.jsx')).not.toMatch(/\?\? 0\b|\|\| 0\b(?!\))/);
  });
});
