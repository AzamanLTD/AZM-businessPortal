import { describe, expect, it } from 'vitest';
import { memberSince, openNow, ratingFigure } from './profileSocial';

const WEEK = { mon: '08:00-22:00', tue: '08:00-22:00', wed: '08:00-22:00', thu: '08:00-22:00', fri: '08:00-22:00', sat: '08:00-22:00', sun: 'closed' };
// Ghana is UTC+0 all year, so these UTC instants are the same clock in Accra.
const WED_NOON = new Date('2026-12-16T12:00:00Z');
const place = (over = {}) => [{ operatingHours: WEEK, upcomingHoursExceptions: [], ...over }];

describe('openNow', () => {
  it('is open inside the weekly window and says when it closes', () => {
    expect(openNow(place(), WED_NOON)).toEqual({ state: 'open', hint: 'Until 22:00' });
  });
  it('is closed before opening and says when it opens', () => {
    expect(openNow(place(), new Date('2026-12-16T06:30:00Z'))).toEqual({ state: 'closed', hint: 'Opens 08:00' });
  });
  it('is closed on a closed day', () => {
    expect(openNow(place(), new Date('2026-12-20T12:00:00Z'))).toEqual({ state: 'closed', hint: 'Closed today' });
  });
  it('is unknown, not closed, when the business has set no hours or no outlet is public', () => {
    expect(openNow(place({ operatingHours: null }), WED_NOON).state).toBe('unknown');
    expect(openNow([], WED_NOON).state).toBe('unknown');
    expect(openNow(undefined, WED_NOON).state).toBe('unknown');
    expect(openNow(place({ operatingHours: { mon: '08:00-22:00' } }), WED_NOON).state).toBe('unknown');
    expect(openNow(place({ operatingHours: { ...WEEK, wed: 'whenever' } }), WED_NOON).state).toBe('unknown');
  });
  it('a holiday closure today wins over the weekly hours', () => {
    const closed = place({ upcomingHoursExceptions: [{ date: '2026-12-16', isClosed: true, openTime: null, closeTime: null }] });
    expect(openNow(closed, WED_NOON)).toEqual({ state: 'closed', hint: 'Closed today' });
  });
  it('half-day special hours today win over the weekly hours', () => {
    const half = place({ upcomingHoursExceptions: [{ date: '2026-12-16', isClosed: false, openTime: '09:00', closeTime: '15:00' }] });
    expect(openNow(half, WED_NOON).state).toBe('open');
    expect(openNow(half, new Date('2026-12-16T16:00:00Z')).state).toBe('closed');
  });
  it('a night that runs past midnight is open after midnight and from the evening', () => {
    const bar = place({ operatingHours: { ...WEEK, tue: '18:00-02:00', wed: 'closed' } });
    expect(openNow(bar, new Date('2026-12-16T01:00:00Z')).state).toBe('open');
    expect(openNow(bar, new Date('2026-12-15T20:00:00Z')).state).toBe('open');
    expect(openNow(bar, new Date('2026-12-16T03:00:00Z')).state).toBe('closed');
  });
  it('uses the first outlet that has hours', () => {
    expect(openNow([{ operatingHours: null }, ...place()], WED_NOON).state).toBe('open');
  });
});

describe('ratingFigure', () => {
  it('shows the server rating with its review count', () => {
    expect(ratingFigure({ averageRating: '4.60', reviewCount: 58 })).toEqual({ value: '4.6', hint: '58 reviews' });
    expect(ratingFigure({ averageRating: 5, reviewCount: 1 })).toEqual({ value: '5.0', hint: '1 review' });
  });
  it('is a dash, never 0.0, with no reviews or when the server sent nothing', () => {
    expect(ratingFigure({ averageRating: '0.00', reviewCount: 0 })).toEqual({ value: '—', hint: 'No reviews yet' });
    expect(ratingFigure({})).toEqual({ value: '—', hint: '' });
    expect(ratingFigure(null)).toEqual({ value: '—', hint: '' });
  });
});

describe('memberSince', () => {
  it('is the month and year, or a dash', () => {
    expect(memberSince('2025-10-03T09:00:00Z')).toBe('Oct 2025');
    expect(memberSince(null)).toBe('—');
    expect(memberSince('not a date')).toBe('—');
  });
});
