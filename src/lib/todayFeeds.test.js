// The home page's "today" figures, read from the server's own answers.

import { describe, expect, it } from 'vitest';

import {
  askUpcomingTrips, countText, frontDeskToday, housekeepingToday, itemsToday, kitchenToday, localDate, nextDepartures, tabsToday,
  TRIP_ANSWER_CAP, tripsByStatus, upcomingSummary,
} from './todayFeeds';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();

describe('the day the business is in', () => {
  it('is the local calendar date, as the server\'s date parameter', () => {
    expect(localDate(new Date(2026, 10, 29, 23, 30))).toBe('2026-11-29');
    expect(localDate(new Date(2026, 0, 5, 0, 5))).toBe('2026-01-05');
  });
});

describe('the kitchen', () => {
  it('counts the tickets being cooked and the longest wait', () => {
    const board = { success: true, board: { allOrders: [
      { id: 'a', status: 'NEW', sentAt: at(-24), items: [] },
      { id: 'b', status: 'PREPARING', sentAt: at(-6), items: [] },
      { id: 'c', status: 'READY', sentAt: at(-40), items: [] },
    ] } };
    expect(kitchenToday(board, NOW)).toEqual({ cooking: 2, longestWait: 24 });
  });

  it('has no wait when nothing is cooking', () => {
    expect(kitchenToday({ success: true, board: { allOrders: [] } }, NOW)).toEqual({ cooking: 0, longestWait: null });
  });
});

describe('open tabs', () => {
  it('counts them, the ones that asked for the bill, and the ones waiting to be paid in the app', () => {
    const tabs = { success: true, tabs: [
      { status: 'OPEN', billRequestedAt: at(-3) }, { status: 'OPEN', billRequestedAt: null },
      { status: 'FINALIZED', billRequestedAt: at(-9) },   // its bill is out: it is waiting to be paid, not asking
    ] };
    expect(tabsToday(tabs)).toEqual({ open: 3, askedForBill: 1, awaitingPayment: 1 });
    expect(tabsToday({ success: true, tabs: [] })).toEqual({ open: 0, askedForBill: 0, awaitingPayment: 0 });
  });
});

describe("an answer not in the route's shape", () => {
  it('is read as nothing at all, never as zero', () => {
    for (const odd of [undefined, null, {}, { message: 'Request failed' }, { success: true, data: [] }]) {
      expect(kitchenToday(odd)).toBe(null);
      expect(tabsToday(odd)).toBe(null);
      expect(itemsToday(odd)).toBe(null);
      expect(frontDeskToday(odd)).toBe(null);
      expect(housekeepingToday(odd)).toBe(null);
      expect(nextDepartures(odd)).toBe(null);
    }
  });

  it('a board or an overview with its figures missing is not read as zeros', () => {
    // A board object without its lists: before, every count came out 0 ("All rooms are done").
    expect(housekeepingToday({ success: true, board: {} })).toBe(null);
    expect(housekeepingToday({ success: true, board: { pending: [], inProgress: [] } })).toBe(null);
    expect(housekeepingToday({ success: true, board: { pending: 'x', inProgress: [], completed: [], failed: [] } })).toBe(null);
    // An overview without its counts: before, "0 arriving, 0 in house".
    expect(frontDeskToday({ success: true, overview: {} })).toBe(null);
    expect(frontDeskToday({ success: true, overview: { arrivals: 5, departures: 3, inHouse: '12', availableRooms: 4 } })).toBe(null);
  });
});

describe('sold-out and low-stock items', () => {
  it('counts them and names the first three', () => {
    const items = [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }];
    expect(itemsToday({ success: true, items })).toEqual({ count: 4, names: ['A', 'B', 'C'] });
    expect(itemsToday({ success: true, items: [] })).toEqual({ count: 0, names: [] });
    // An answer not in the route's shape cannot be read, and is not read as zero.
    expect(itemsToday(undefined)).toBe(null);
    expect(itemsToday({ message: 'Bad gateway' })).toBe(null);
  });
});

describe('the front desk and housekeeping', () => {
  it('reads the day\'s counts from the overview', () => {
    expect(frontDeskToday({ success: true, overview: { arrivals: 5, departures: 3, inHouse: 12, availableRooms: 4, arrivalList: [] } }))
      .toEqual({ arrivals: 5, departures: 3, inHouse: 12, availableRooms: 4 });
  });

  it('rooms to clean are those waiting and those being cleaned; cleaned ones wait for inspection', () => {
    // `failed` is the board's list of rooms that failed inspection, not a failed feed.
    expect(housekeepingToday({ success: true, board: { pending: [{}, {}], inProgress: [{}], completed: [{}], inspected: [{}, {}], failed: [{}] } }))
      .toEqual({ toClean: 3, toInspect: 1, failed: 1 });
    // The server reopens a failed clean as in progress: still one to clean, and still failed.
    const inProgress = [{ status: 'IN_PROGRESS', inspectionPassed: false }, { status: 'IN_PROGRESS', inspectionPassed: null }];
    expect(housekeepingToday({ success: true, board: { pending: [], inProgress, completed: [{ status: 'COMPLETED', inspectionPassed: false }], inspected: [], failed: [] } }))
      .toEqual({ toClean: 2, toInspect: 1, failed: 1 });
    // A real empty board is a real nothing.
    expect(housekeepingToday({ success: true, board: { pending: [], inProgress: [], completed: [], inspected: [], failed: [] } }))
      .toEqual({ toClean: 0, toInspect: 0, failed: 0 });
  });
});

describe('the next departures', () => {
  const trip = (over) => ({ id: 'x', origin: 'Accra', destination: 'Kumasi', routeName: 'AK', status: 'SCHEDULED', departureAt: at(120), vehicle: { capacity: 45 }, _count: { seats: 31 }, ...over });

  it('are the scheduled trips still to leave, soonest first, with how full each is', () => {
    const out = nextDepartures({ trips: [
      trip({ id: 'later', departureAt: at(300) }),
      trip({ id: 'soon', departureAt: at(60) }),
      trip({ id: 'gone', departureAt: at(-600), status: 'COMPLETED' }),
      trip({ id: 'stale', departureAt: at(-600) }),                       // scheduled ten hours ago and never run
      trip({ id: 'cancelled', departureAt: at(30), status: 'CANCELLED' }),
    ] }, NOW);
    expect(out.map((t) => t.id)).toEqual(['soon', 'later']);
    expect(out[0]).toMatchObject({ title: 'Accra → Kumasi', taken: 31, capacity: 45, boarding: false, late: false });
    expect(out[0].fill).toBeCloseTo(31 / 45);
  });

  it('a scheduled trip that is late has not left: it stays, marked late', () => {
    const out = nextDepartures({ trips: [trip({ id: 'late', departureAt: at(-30) }), trip({ id: 'soon', departureAt: at(60) })] }, NOW);
    expect(out.map((t) => [t.id, t.late])).toEqual([['late', true], ['soon', false]]);
  });

  it('a trip that is boarding is still next, a little after its time', () => {
    const out = nextDepartures({ trips: [trip({ id: 'b', status: 'BOARDING', departureAt: at(-5) })] }, NOW);
    expect(out).toHaveLength(1);
    expect(out[0].boarding).toBe(true);
  });

  it('draws no fill for a trip whose vehicle is not known, and never more than full', () => {
    const [unknown, over] = nextDepartures({ trips: [
      trip({ id: 'u', departureAt: at(10), vehicle: null, _count: { seats: 6 } }),
      trip({ id: 'o', departureAt: at(20), vehicle: { capacity: 10 }, _count: { seats: 12 } }),
    ] }, NOW);
    expect(unknown).toMatchObject({ taken: 6, capacity: null, fill: null });
    expect(over.fill).toBe(1);
  });

  it('keeps to the first three', () => {
    const trips = [1, 2, 3, 4, 5].map((n) => trip({ id: `t${n}`, departureAt: at(n * 10) }));
    expect(nextDepartures({ trips }, NOW).map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  });
});

describe('the trips asked for by status', () => {
  const trip = (id, status, minutes = 60) => ({ id, status, origin: 'Accra', destination: 'Kumasi', departureAt: at(minutes), _count: { seats: 2 } });

  it('asks the server once per status and keeps each answer to its own status', async () => {
    const asked = [];
    // A server that ignores ?status= and sends every trip: the list is still right.
    const all = [trip('s1', 'SCHEDULED'), trip('b1', 'BOARDING', -5), trip('c1', 'COMPLETED', -600)];
    const list = async (params) => { asked.push(params); return { success: true, trips: all }; };
    const answer = await tripsByStatus(list, ['SCHEDULED', 'BOARDING']);
    expect(asked).toEqual([{ status: 'SCHEDULED' }, { status: 'BOARDING' }]);
    expect(answer.trips.map((t) => t.id).sort()).toEqual(['b1', 's1']);
    expect(answer.capped).toBe(false);
  });

  it('reads a long timetable to its end, so the count is exact', async () => {
    const page = (from, n) => Array.from({ length: n }, (_, i) => trip(`s${from + i}`, 'SCHEDULED', 60 + from + i));
    const asked = [];
    const answer = await tripsByStatus(async (params) => {
      asked.push(params);
      if (params.status !== 'SCHEDULED') return { success: true, trips: [], hasMore: false, nextCursor: null };
      return params.cursor ? { success: true, trips: page(100, 12), hasMore: false, nextCursor: null } : { success: true, trips: page(0, 100), hasMore: true, nextCursor: 'next' };
    });
    expect(asked).toContainEqual({ status: 'SCHEDULED', cursor: 'next' });
    expect(answer).toMatchObject({ capped: false, cappedIn: [] });
    expect(answer.trips).toHaveLength(112);
  });

  it('stops after five answers and says there may be more', async () => {
    let asked = 0;
    const answer = await tripsByStatus(async () => { asked += 1; return { success: true, trips: [trip(`s${asked}`, 'SCHEDULED')], hasMore: true, nextCursor: `c${asked}` }; }, ['SCHEDULED']);
    expect(asked).toBe(5);
    expect(answer).toMatchObject({ capped: true, cappedIn: ['SCHEDULED'] });
  });

  it('marks a full answer (100 rows) as capped, so counts from it read "at least"', async () => {
    const hundred = Array.from({ length: TRIP_ANSWER_CAP }, (_, i) => trip(`s${i}`, 'SCHEDULED', 60 + i));
    const answer = await tripsByStatus(async ({ status }) => ({ success: true, trips: status === 'SCHEDULED' ? hundred : [] }));
    expect(answer.capped).toBe(true);
    expect(answer.cappedIn).toEqual(['SCHEDULED']);
    const summary = upcomingSummary(answer, NOW);
    expect(summary).toMatchObject({ count: 100, capped: true });
    expect(countText(summary.count, summary.capped)).toBe('100+');
    expect(countText(12, false)).toBe('12');
  });

  it('an answer not in the route\'s shape is unreadable, not a shorter list', async () => {
    const answer = await askUpcomingTrips(async ({ status }) => (status === 'SCHEDULED' ? { success: true, trips: [trip('s1', 'SCHEDULED')] } : { success: true }));
    expect(answer.trips).toBeNull();
    expect(upcomingSummary(answer, NOW)).toBeNull();
  });
});
