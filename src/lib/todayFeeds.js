/**
 * "Today" on the home page: what is happening in this business right now,
 * by the kind of business it is. Each reader takes one server answer as the
 * server really sends it (the route is named beside it) and gives the few
 * figures the home page shows. None can tell "nothing" from "not asked":
 * the page asks only for a person who may read the feed, and shows a failed
 * feed as failed.
 *
 * Each reader answers null for an answer not in the route's shape (an empty
 * body, an error page served as 200): that is a failure to read, and the
 * page shows it as one. It is never read as zero.
 */

import { openTabsFrom } from './counterModel';
import { isSentBack } from './housekeepingState';
import { kitchenSummary, ticketsFrom } from './kitchenBoard';

/** Today's date where the business is being run, as the server's `date` parameter: YYYY-MM-DD. */
export function localDate(now = new Date()) {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// GET /api/business-os/restaurant/kds → { success, board: { allOrders, ... } } (tickets being cooked)
export function kitchenToday(response, now = Date.now()) {
  if (!Array.isArray(response?.board?.allOrders)) return null;
  const { activeCount, longestWait } = kitchenSummary(null, ticketsFrom(response), now);
  return { cooking: activeCount, longestWait };
}

// GET /api/dine-in/tabs → { success, tabs } (OPEN and FINALIZED)
export function tabsToday(response) {
  if (!Array.isArray(response?.tabs)) return null;
  const tabs = openTabsFrom(response);
  return {
    open: tabs.length,
    askedForBill: tabs.filter((t) => t.billRequestedAt && t.status === 'OPEN').length,
    awaitingPayment: tabs.filter((t) => t.status === 'FINALIZED').length,
  };
}

// GET /api/business-os/restaurant/86ed-items → { success, items }
// GET /api/business-os/retail/low-stock      → { success, items }
export function itemsToday(response) {
  if (!Array.isArray(response?.items)) return null;
  const { items } = response;
  return { count: items.length, names: items.map((i) => i?.name).filter(Boolean).slice(0, 3) };
}

/** A count the server sent (a whole number of 0 or more), else null. */
const countOf = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

// GET /api/business-os/hotel/front-desk?date=YYYY-MM-DD → { success, overview: { arrivals, departures, inHouse, availableRooms, ... } }
// Every count must be there: one missing is an answer this page cannot read, not 0.
export function frontDeskToday(response) {
  const o = response?.overview;
  if (!o || typeof o !== 'object') return null;
  const out = { arrivals: countOf(o.arrivals), departures: countOf(o.departures), inHouse: countOf(o.inHouse), availableRooms: countOf(o.availableRooms) };
  if (Object.values(out).some((v) => v === null)) return null;
  if (Array.isArray(o.arrivalList) && o.arrivalList.length === out.arrivals) {
    out.roomsToCheck = o.arrivalList.filter((stay) => stay?.room?.status !== 'AVAILABLE').length;
  }
  return out;
}

// GET /api/business-os/hotel/housekeeping → { success, board: { pending, inProgress, completed, inspected, failed } } (each a list of tasks)
// `failed` here counts the tasks that FAILED INSPECTION and are to be cleaned
// again. The server reopens those as in progress, so they are looked for there
// as well as in the board's own `failed` list. It is a count of rooms, not a sign that the feed failed;
// a feed that failed (an error, or a board without its lists) is null, as with
// every reader in this file.
export function housekeepingToday(response) {
  const b = response?.board;
  if (!b || typeof b !== 'object') return null;
  const lists = ['pending', 'inProgress', 'completed', 'failed'];
  if (!lists.every((k) => Array.isArray(b[k]))) return null;
  return { toClean: b.pending.length + b.inProgress.length, toInspect: b.completed.length, failed: b.failed.length + b.inProgress.filter(isSentBack).length };
}

/**
 * The most trips GET /api/marketplace/business/trips sends in one answer
 * (controllers/marketplaceController.js listMyTransitTrips: take 100). A list
 * that comes back this long may have more trips the server did not send, so a
 * count made from it is "at least", never exact.
 */
export const TRIP_ANSWER_CAP = 100;

/** The trips still to leave, as nextDepartures reads them. */
export const UPCOMING_TRIP_STATUSES = ['SCHEDULED', 'BOARDING'];

/** How many answers are read one after another for a long timetable: 500 trips. */
export const TRIP_PAGES = 5;

/** Every trip of one question, following the server's nextCursor: { trips, capped }, or null when unreadable. */
async function wholeAnswer(list, params) {
  const trips = [];
  let cursor = null;
  for (let page = 0; page < TRIP_PAGES; page += 1) {
    const answer = await list(cursor ? { ...params, cursor } : params);
    if (!Array.isArray(answer?.trips)) return null;
    trips.push(...answer.trips);
    // An older server sends no cursor: a full answer may then not be all.
    if (!answer.nextCursor) return { trips, capped: answer.hasMore !== false && answer.trips.length >= TRIP_ANSWER_CAP };
    cursor = answer.nextCursor;
  }
  return { trips, capped: true };
}

/**
 * The trips in these statuses, one request per status (the route filters on
 * ?status=), merged into { success, trips, capped, cappedIn }. A long timetable is read to
 * its end, answer after answer (TRIP_PAGES). `capped` is true when there are
 * more trips than were read and `cappedIn` names the statuses
 * that did: two weeks of timetable fill the scheduled answer and say nothing
 * about how many are boarding. Each answer is also filtered
 * to its own status here, so a server that ignores the filter (and sends all
 * trips) still gives the right list, capped when it is full. An answer not in
 * the route's shape makes the whole result unreadable ({ trips: null }),
 * never a partial list.
 *
 * @param {(params: object) => Promise<any>} list   transit.list from marketplaceApi
 */
export async function tripsByStatus(list, statuses = UPCOMING_TRIP_STATUSES) {
  const answers = await Promise.all(statuses.map((status) => wholeAnswer(list, { status })));
  const byId = new Map();
  const cappedIn = [];
  for (let i = 0; i < answers.length; i += 1) {
    const rows = answers[i]?.trips;
    if (!Array.isArray(rows)) return { success: false, trips: null, capped: false, cappedIn: [] };
    if (answers[i].capped) cappedIn.push(statuses[i]);
    for (const t of rows) {
      if (t && String(t.status || '').toUpperCase() === statuses[i]) byId.set(t.id, t);
    }
  }
  return { success: true, trips: [...byId.values()], capped: cappedIn.length > 0, cappedIn };
}

/** The upcoming trips (scheduled and boarding): the home page, its tab and the trip figures share this answer. */
export const askUpcomingTrips = (list) => tripsByStatus(list, UPCOMING_TRIP_STATUSES);

/**
 * How many trips are still to leave and the first of them, from an
 * askUpcomingTrips answer: { count, capped, first } (null when unreadable).
 * With `capped` the count is "at least" (the server sent a full answer).
 */
export function upcomingSummary(response, now = Date.now()) {
  const all = nextDepartures(response, now, Infinity);
  if (!all) return null;
  return { count: all.length, capped: Boolean(response.capped), first: all[0] || null };
}

/** A count from a list that may be capped: '100+' when it may be more, else the number. */
export const countText = (n, capped) => `${Number(n).toLocaleString('en-US')}${capped ? '+' : ''}`;

/**
 * The next departures, soonest first.
 * GET /api/marketplace/business/trips → { success, trips: [{ origin, destination, departureAt, status,
 *                                                            vehicle: { capacity }, _count: { seats } }] }
 * `_count.seats` is seats a booking holds. `fill` is null when the vehicle's
 * capacity is not known: a bar is not drawn from a guess.
 */
export function nextDepartures(response, now = Date.now(), limit = 3) {
  if (!Array.isArray(response?.trips)) return null;
  const { trips } = response;
  return trips
    .filter((t) => ['SCHEDULED', 'BOARDING'].includes(t.status))
    .map((t) => ({ t, at: new Date(t.departureAt).getTime() }))
    // Still "next" after its time: a trip that is boarding, and a scheduled
    // one up to three hours late (it has not left; it should not vanish).
    .filter(({ t, at }) => Number.isFinite(at) && (at >= now || t.status === 'BOARDING' || now - at <= 3 * 3600_000))
    .sort((a, b) => a.at - b.at)
    .slice(0, limit)
    .map(({ t, at }) => {
      // Seats the server did not count are unknown (null), never 0 taken.
      const raw = t._count?.seats;
      const taken = raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw)) ? null : Number(raw);
      const capacity = Number(t.vehicle?.capacity) > 0 ? Number(t.vehicle.capacity) : null;
      return {
        id: t.id,
        title: t.origin && t.destination ? `${t.origin} → ${t.destination}` : (t.routeName || 'Trip'),
        departsAt: at,
        boarding: t.status === 'BOARDING',
        late: t.status === 'SCHEDULED' && at < now,
        taken,
        capacity,
        fill: capacity && taken !== null ? Math.min(1, taken / capacity) : null,
      };
    });
}
