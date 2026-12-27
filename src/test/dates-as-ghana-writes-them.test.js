import { describe, expect, it } from 'vitest';
import { dateText } from '@/components/commerce/retailModel';

describe('dates', () => {
  it('are written the same on every computer, the day first and the month in words', () => {
    expect(dateText('2026-12-07T12:30:00Z')).toBe('7 Dec 2026');
    expect(dateText('2026-12-07T12:30:00Z', { time: true })).toMatch(/^7 Dec, \d\d:30$/);
    expect(dateText(null)).toBe('—');
    expect(dateText('not a date')).toBe('—');
  });
  it('no page leaves the way a date or a time is written to the computer it is read on', () => {
    const files = import.meta.glob(['/src/**/*.{js,jsx}', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });
    const loose = Object.entries(files).filter(([, text]) => /toLocale(Date|Time)String\((\)|\[\]|undefined)/.test(text)).map(([file]) => file);
    expect(loose).toEqual([]);
  });
});
