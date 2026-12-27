/**
 * What a tab says about its page right now.
 *
 * A page that is open but not on screen still tells you its one figure: tickets cooking, tabs open,
 * rooms to clean. Each figure is the same request the home page's "today"
 * strip makes (same key, so the two share one answer), made only for someone
 * with the right the page itself asks for (so a page someone is refused never
 * has its figure fetched), and only while that page is on the desk. A figure
 * that did not load, or came back in a shape the reader does not know, says
 * so; it is never shown as 0, and never as the last figure that did load.
 */
import { useQueries } from '@tanstack/react-query';
import { gateFor } from '@/lib/routeGates';
import { refusalWords } from '@/lib/refusal';
import {
  hotelOpsApi, marketplaceApi, restaurantOpsApi, retailApi, transit as transitApi,
} from '@/lib/marketplaceApi';
import {
  askUpcomingTrips, countText, frontDeskToday, housekeepingToday, itemsToday, kitchenToday, localDate, tabsToday, upcomingSummary,
} from '@/lib/todayFeeds';

const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const s = (n) => (n === 1 ? '' : 's');

export const TAB_FEEDS = {
  '/restaurant-kitchen': {
    id: 'kitchen',
    perm: ['restaurant.kitchen.view', 'restaurant.kitchen.manage'],
    ask: () => restaurantOpsApi.kitchenOrders({}),
    show: (response) => {
      const d = kitchenToday(response);
      if (!d) return null;
      return {
        figure: d.cooking,
        tone: d.longestWait != null && d.longestWait >= 20 ? 'stop' : null,
        line: d.cooking === 0 ? 'No tickets waiting.' : `${d.cooking} ticket${s(d.cooking)} cooking. Longest wait ${d.longestWait} min.`,
      };
    },
  },
  '/dine-in': {
    id: 'tabs',
    perm: 'restaurant.dinein.manage',
    ask: () => marketplaceApi.getOpenTabs(),
    show: (response) => {
      const d = tabsToday(response);
      if (!d) return null;
      return {
        figure: d.open,
        tone: d.askedForBill > 0 ? 'hold' : null,
        line: d.open === 0 ? 'No one is being served.'
          : d.askedForBill > 0 ? `${d.open} open tab${s(d.open)}. ${d.askedForBill} asked for the bill.`
            : `${d.open} open tab${s(d.open)}.`,
      };
    },
  },
  '/hotel-front-desk': {
    id: 'front-desk',
    perm: ['hotel.front_desk.manage', 'hotel.guests.view'],
    ask: () => hotelOpsApi.getFrontDesk({ date: localDate() }),
    show: (response) => {
      const d = frontDeskToday(response);
      if (!d) return null;
      return {
        figure: d.arrivals,
        tone: null,
        line: `${d.arrivals} still to check in, ${d.departures} to check out. ${d.inHouse} in house.`,
      };
    },
  },
  '/hotel-housekeeping': {
    id: 'housekeeping',
    perm: 'hotel.housekeeping.manage',
    ask: () => hotelOpsApi.getHousekeepingTasks(),
    show: (response) => {
      const d = housekeepingToday(response);
      if (!d) return null;
      return {
        figure: d.toClean,
        tone: d.failed > 0 ? 'stop' : null,
        line: d.failed > 0 ? `${d.toClean} to clean. ${d.failed} failed inspection.`
          : d.toClean === 0 ? 'All rooms are done.' : `${d.toClean} room${s(d.toClean)} to clean.`,
      };
    },
  },
  '/transit': {
    id: 'trips',
    perm: ['transit.trips.view', 'transit.trips.manage'],
    // Asked by status (scheduled, boarding): a count from the whole trip list
    // would be a count of its first 100 rows. A full answer is "100+".
    ask: () => askUpcomingTrips(transitApi.list),
    show: (response) => {
      const d = upcomingSummary(response, Date.now());
      if (!d) return null;
      const { first } = d;
      return {
        figure: countText(d.count, d.capped),
        tone: first?.late ? 'hold' : null,
        line: !first ? (d.capped ? 'None to leave among the first 100 trips Azaman sent.' : 'No trips are scheduled.')
          : first.boarding ? `${first.title} is boarding now.`
            : first.late ? `${first.title} was due at ${clock(first.departsAt)}.`
              : `Next: ${first.title} at ${clock(first.departsAt)}.`,
      };
    },
  },
  '/retail-inventory': {
    id: 'low-stock',
    perm: ['retail.view', 'retail.manage'],
    ask: () => retailApi.lowStock(),
    show: (response) => {
      const d = itemsToday(response);
      if (!d) return null;
      return {
        figure: d.count,
        tone: d.count > 0 ? 'hold' : null,
        line: d.count === 0 ? 'Nothing is running low.' : `Running low: ${d.names.join(', ')}${d.count > d.names.length ? ` and ${d.count - d.names.length} more` : ''}.`,
      };
    },
  },
};

/**
 * @param {string[]} keys   pages open and not on screen
 * @param {(perm: string|string[]) => boolean} may   whether this person may read a feed
 * @returns {Record<string, {state:'loading'|'failed'|'refused'|'ready', kind?:string, figure?:number, tone?:string|null, line:string}>}
 */
export function useTabFigures(keys, may) {
  // The page's own gate decides: a figure is not fetched for a page this person may not open.
  const wanted = keys.filter((key) => TAB_FEEDS[key] && may(gateFor(key)?.permission || TAB_FEEDS[key].perm));
  const answers = useQueries({
    queries: wanted.map((key) => ({
      queryKey: ['home-today', TAB_FEEDS[key].id],
      queryFn: TAB_FEEDS[key].ask,
      refetchInterval: 60_000,
      staleTime: 20_000,
      retry: 1,
    })),
  });
  const figures = {};
  wanted.forEach((key, i) => {
    const answer = answers[i];
    // A refusal is said as what it is (src/lib/refusal.js): a business not
    // verified yet, or the right this person lacks. Never "could not be loaded".
    const refusal = answer.isError ? refusalWords(answer.error, { right: gateFor(key)?.permission || TAB_FEEDS[key].perm }) : null;
    if (refusal) {
      figures[key] = { state: 'refused', kind: refusal.kind, line: refusal.line };
    } else if (answer.isError) {
      // Even when an earlier answer is still held: it is no longer true.
      figures[key] = { state: 'failed', line: 'Could not be loaded just now.' };
    } else if (answer.data !== undefined) {
      let shown = null;
      try { shown = TAB_FEEDS[key].show(answer.data); } catch { shown = null; }
      // An answer in a shape the reader does not know is a failure, not a zero.
      figures[key] = shown ? { state: 'ready', ...shown } : { state: 'failed', line: 'Could not be read just now.' };
    } else {
      figures[key] = { state: 'loading', line: 'Loading…' };
    }
  });
  return figures;
}
