// The counting endpoints, read as the server really sends them. Each example
// below is the server's own answer, copied from its route; the pages used to
// read fields that are not in any of them, and showed zeros.

import { describe, expect, it } from 'vitest';

import {
  ALERT_PAGES, alertPage,
  readCheckInStats, readInvoiceStats, readReservationStats, readReviewStats,
} from './statsShapes';

describe('reservation counts', () => {
  it('reads the bare answer, and the server\'s `noShow` as no-shows', () => {
    expect(readReservationStats({ total: 41, pending: 3, confirmed: 20, cancelled: 4, checkedIn: 2, completed: 10, noShow: 2 }))
      .toEqual({ total: 41, pending: 3, confirmed: 20, cancelled: 4, checkedIn: 2, completed: 10, noShows: 2 });
  });

  it('an empty, missing or partial answer is unrecognised (null), never zeros', () => {
    expect(readReservationStats({})).toBeNull();
    expect(readReservationStats(undefined)).toBeNull();
    expect(readReservationStats(null)).toBeNull();
    expect(readReservationStats({ total: 41, pending: 3 })).toBeNull();
  });

  it('a real zero stays zero', () => {
    expect(readReservationStats({ total: 0, pending: 0, confirmed: 0, cancelled: 0, checkedIn: 0, completed: 0, noShow: 0 }))
      .toEqual({ total: 0, pending: 0, confirmed: 0, cancelled: 0, checkedIn: 0, completed: 0, noShows: 0 });
  });
});

describe('check-in counts', () => {
  it('reads today, this week and this month', () => {
    expect(readCheckInStats({ today: 14, week: 60, month: 212 })).toEqual({ todayCount: 14, weekCount: 60, monthCount: 212 });
  });
});

describe('review counts', () => {
  it('reads the average as the rating', () => {
    const distribution = { 5: 30, 4: 20, 3: 5, 2: 2, 1: 1 };
    expect(readReviewStats({ total: 58, average: 4.31, distribution })).toEqual({ total: 58, avgRating: 4.31, distribution });
  });

  it('a business with no reviews has none, and no rating', () => {
    expect(readReviewStats({ total: 0, average: 0, distribution: {} })).toEqual({ total: 0, avgRating: 0, distribution: {} });
  });
});

describe('invoice counts', () => {
  it('reads them from inside `stats`, with the money as a number', () => {
    expect(readInvoiceStats({ success: true, stats: { draft: 1, sent: 2, paid: 11, voided: 0, totalRevenueUsdc: '1840.5' } }))
      .toEqual({ draft: 1, sent: 2, paid: 11, voided: 0, totalRevenueUsdc: 1840.5 });
  });

  it('says what is still to be paid and what is late, and leaves it out when any of it is missing', () => {
    const base = { draft: 1, sent: 2, paid: 11, voided: 0, totalRevenueUsdc: '0' };
    expect(readInvoiceStats({ stats: { ...base, waiting: { count: 2, ghs: '300.50', late: 1, lateGhs: '100.00' } } }).waiting)
      .toEqual({ count: 2, ghs: 300.5, late: 1, lateGhs: 100 });
    expect(readInvoiceStats({ stats: { ...base, waiting: { count: 2 } } })).not.toHaveProperty('waiting');
  });

  it('an answer without its figures is unrecognised, as are check-ins and reviews without theirs', () => {
    expect(readInvoiceStats({ success: true, stats: { sent: 2 } })).toBeNull();
    expect(readCheckInStats({ today: 3 })).toBeNull();
    expect(readReviewStats({ distribution: {} })).toBeNull();
  });
});

describe('where an alert leads', () => {
  it('sends each kind to a page this portal has, whatever link the server attached', () => {
    // The server's own links for these two are /restaurant/kitchen and
    // /hotel/housekeeping, which are not pages here.
    expect(alertPage({ type: 'KITCHEN_AGING', link: '/restaurant/kitchen' })).toBe('/restaurant-kitchen');
    expect(alertPage({ type: 'HOUSEKEEPING_OVERDUE', link: '/hotel/housekeeping' })).toBe('/hotel-housekeeping');
    expect(alertPage({ type: 'LOW_STOCK', link: '/restaurant/inventory' })).toBe('/restaurant-inventory');
    expect(alertPage({ type: 'VEHICLE_MAINTENANCE', link: '/transit/fleet' })).toBe('/transit-fleet');
    expect(alertPage({ type: 'TIME_OFF_PENDING', link: '/employees' })).toBe('/time-off');
  });

  it('has nowhere to send a kind it does not know, rather than guessing', () => {
    expect(alertPage({ type: 'SOMETHING_NEW', link: '/somewhere/else' })).toBeNull();
    expect(alertPage(undefined)).toBeNull();
  });

  it('every page it names is a route of this portal', async () => {
    const fs = await import('node:fs');
    const app = fs.readFileSync('src/App.jsx', 'utf8');
    for (const page of Object.values(ALERT_PAGES)) {
      expect(app, `${page} is not a route in App.jsx`).toContain(`path="${page}"`);
    }
  });
});
