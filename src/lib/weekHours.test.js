import { describe, expect, it } from 'vitest';
import { parseWeek, sameWeek, serializeWeek, weekProblem, weekSummary } from './weekHours';

describe('the week of a branch', () => {
  it('keeps a day nobody spoke about unsaid, and never makes it closed', () => {
    const week = parseWeek({ mon: '08:00-17:00', sun: 'closed' });
    expect(week.tue.mode).toBe('unsaid');
    expect(serializeWeek(week)).toEqual({ mon: '08:00-17:00', sun: 'closed' });
    expect(weekSummary({ mon: '08:00-17:00', sun: 'closed' })).toBe('Open 1 day a week, 5 days not said');
  });
  it('a branch without hours has none after opening and saving the form', () => {
    expect(serializeWeek(parseWeek(null))).toBeNull();
    expect(weekSummary(null)).toBe('Hours not set');
  });
  it('knows the whole day, and a day that ends at midnight', () => {
    const week = parseWeek({ mon: '00:00-24:00', tue: '8:00-24:00' });
    expect(week.mon.mode).toBe('all');
    expect(week.tue).toEqual({ mode: 'times', open: '08:00', close: '00:00' });
    expect(serializeWeek(week)).toEqual({ mon: '00:00-24:00', tue: '08:00-00:00' });
  });
  it('hours it cannot read are unsaid, not a guess', () => {
    expect(parseWeek({ mon: 'morning till late', tue: '24:00-08:00', wed: 5 }).mon.mode).toBe('unsaid');
    expect(serializeWeek(parseWeek({ mon: '25:00-26:00', tue: '24:00-08:00', wed: 5 }))).toBeNull();
  });
  it('names the day whose times cannot be saved', () => {
    const week = parseWeek({ fri: '09:00-17:00' });
    expect(weekProblem(week)).toBeNull();
    expect(weekProblem({ ...week, fri: { mode: 'times', open: '09:00', close: '09:00' } })).toMatch(/On Friday/);
    expect(weekProblem({ ...week, sat: { mode: 'times', open: '', close: '09:00' } })).toMatch(/Saturday/);
  });
  it('tells a touched week from an untouched one', () => {
    const raw = { mon: '08:00-22:00' };
    expect(sameWeek(parseWeek(raw), parseWeek(raw))).toBe(true);
    expect(sameWeek(parseWeek(raw), parseWeek({ mon: 'closed' }))).toBe(false);
  });
});
