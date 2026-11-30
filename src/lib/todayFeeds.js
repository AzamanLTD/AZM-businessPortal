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
  return Object.values(out).some((v) => v === null) ? null : out;
}

// GET /api/business-os/hotel/housekeeping → { success, board: { pending, inProgress, completed, inspected, failed } } (each a list of tasks)
// `failed` here is the board's own list: tasks that FAILED INSPECTION and are
// to be cleaned again. It is a count of rooms, not a sign that the feed failed;
// a feed that failed (an error, or a board without its lists) is null, as with
// every reader in this file.
export function housekeepingToday(response) {
  const b = response?.board;
  if (!b || typeof b !== 'object') return null;
  const lists = ['pending', 'inProgress', 'completed', 'failed'];
  if (!lists.every((k) => Array.isArray(b[k]))) return null;
  return { toClean: b.pending.length + b.inProgress.length, toInspect: b.completed.length, failed: b.failed.length };
}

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
      const taken = Number(t._count?.seats) || 0;
      const capacity = Number(t.vehicle?.capacity) > 0 ? Number(t.vehicle.capacity) : null;
      return {
        id: t.id,
        title: t.origin && t.destination ? `${t.origin} → ${t.destination}` : (t.routeName || 'Trip'),
        departsAt: at,
        boarding: t.status === 'BOARDING',
        late: t.status === 'SCHEDULED' && at < now,
        taken,
        capacity,
        fill: capacity ? Math.min(1, taken / capacity) : null,
      };
    });
}
