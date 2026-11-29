/**
 * What a spine says about its page right now.
 *
 * A folded page still tells you its one figure: tickets cooking, tabs open,
 * rooms to clean. Each figure is the same request the home page's "today"
 * strip makes (same key, so the two share one answer), made only for someone
 * with the right the server asks for, and only while that page is on the desk.
 * A figure that did not load says so; it is never shown as 0.
 */
import { useQueries } from '@tanstack/react-query';
import {
  hotelOpsApi, marketplaceApi, restaurantOpsApi, retailApi, transit as transitApi,
} from '@/lib/marketplaceApi';
import {
  frontDeskToday, housekeepingToday, itemsToday, kitchenToday, localDate, nextDepartures, tabsToday,
} from '@/lib/todayFeeds';

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const s = (n) => (n === 1 ? '' : 's');

export const SPINE_FEEDS = {
  '/restaurant-kitchen': {
    id: 'kitchen',
    perm: ['restaurant.kitchen.view', 'restaurant.kitchen.manage'],
    ask: () => restaurantOpsApi.kitchenOrders({}),
    show: (response) => {
      const d = kitchenToday(response);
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
    ask: () => transitApi.list(),
    show: (response) => {
      const trips = nextDepartures(response, Date.now(), 20);
      const first = trips[0];
      return {
        figure: trips.length,
        tone: first?.late ? 'hold' : null,
        line: !first ? 'No trips are scheduled.'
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
      return {
        figure: d.count,
        tone: d.count > 0 ? 'hold' : null,
        line: d.count === 0 ? 'Nothing is running low.' : `Running low: ${d.names.join(', ')}${d.count > d.names.length ? ` and ${d.count - d.names.length} more` : ''}.`,
      };
    },
  },
};

/**
 * @param {string[]} keys   pages folded on the desk
 * @param {(perm: string|string[]) => boolean} may   whether this person may read a feed
 * @returns {Record<string, {state:'loading'|'failed'|'ready', figure?:number, tone?:string|null, line:string}>}
 */
export function useSpineFigures(keys, may) {
  const wanted = keys.filter((key) => SPINE_FEEDS[key] && may(SPINE_FEEDS[key].perm));
  const answers = useQueries({
    queries: wanted.map((key) => ({
      queryKey: ['home-today', SPINE_FEEDS[key].id],
      queryFn: SPINE_FEEDS[key].ask,
      refetchInterval: 60_000,
      staleTime: 20_000,
      retry: 1,
    })),
  });
  const figures = {};
  wanted.forEach((key, i) => {
    const answer = answers[i];
    if (answer.data !== undefined) {
      try {
        figures[key] = { state: 'ready', ...SPINE_FEEDS[key].show(answer.data) };
        return;
      } catch {
        // An answer in a shape this page does not know is a failure, not a zero.
      }
      figures[key] = { state: 'failed', line: 'Could not be read just now.' };
    } else if (answer.isError) {
      figures[key] = { state: 'failed', line: 'Could not be loaded just now.' };
    } else {
      figures[key] = { state: 'loading', line: 'Loading…' };
    }
  });
  return figures;
}
