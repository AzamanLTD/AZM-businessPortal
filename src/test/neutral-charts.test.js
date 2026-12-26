// Design contract for the business portal's charts: neutral ink, one focus
// series carrying the accent, no area wash, no rating-star fill. recharts draws
// nothing at jsdom's zero size, so this reads the page sources.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (name) => readFileSync(resolve(__dirname, '..', 'pages', name), 'utf8');

describe('charts use neutral ink with one accent focus', () => {
  it('Analytics: line and forecast bars are ink; the accent marks only the latest point and the single busiest day', () => {
    const src = read('Analytics.jsx');
    expect(src).toMatch(/<Area [^>]*stroke="var\(--text-2\)"/);
    expect(src).not.toMatch(/<Area [^>]*stroke="var\(--accent\)"/);
    expect(src).not.toMatch(/<Bar [^>]*fill="var\(--accent\)"/);
    expect(src).toContain("i === uniqueMaxIndex(feed.dow, 'orders')");
    expect(src).not.toMatch(/background: 'var\(--accent\)'/);
  });

  it('Dashboard: the revenue area has no wash and the rating is a number and a word, not filled stars', () => {
    const src = read('Dashboard.jsx');
    expect(src).not.toContain('fillOpacity');
    expect(src).not.toMatch(/<Area [^>]*fill="var\(--accent\)"/);
    expect(src).toMatch(/<Area [^>]*stroke="var\(--text-2\)"/);
    expect(src).not.toMatch(/<Star key=/);
    expect(src).toContain('out of 5 stars');
  });

  it('Storefront analytics: views carry the accent, taps are ink and dashed', () => {
    const src = read('StorefrontAnalytics.jsx');
    expect(src).toContain("const SECOND = 'var(--text-2)'");
    expect(src).toMatch(/stroke=\{SECOND\}[^>]*strokeDasharray/);
    expect(src).not.toMatch(/<Area [^>]*fill="var\(--accent\)"/);
  });

  it('Business groups: bars are ink, the accent marks only a single leader', () => {
    const src = read('BusinessGroups.jsx');
    expect(src).not.toMatch(/<Bar [^>]*fill="var\(--accent\)"/);
    expect(src).toContain("i === leader ? 'var(--accent)'");
  });

  it('Today: the days are drawn in ink on the colour of their box, with one tag on one day, no accent and no stars', () => {
    const src = readFileSync(resolve(__dirname, '..', 'components', 'today', 'MoneyDays.jsx'), 'utf8');
    const drawing = readFileSync(resolve(__dirname, '..', 'components', 'board', 'Board.jsx'), 'utf8');
    const css = readFileSync(resolve(__dirname, '..', 'styles', 'board.css'), 'utf8');
    expect(src).toContain('<UsualDay');
    for (const text of [src, drawing, css]) expect(text).not.toMatch(/var\(--accent\)|linearGradient|<Star /);
    expect(css).toMatch(/\.bd-usual__line \{ fill: none; stroke: var\(--tone-ink\)/);
    expect(drawing.match(/className="bd-usual__tag"/g)).toHaveLength(1);
  });
});
