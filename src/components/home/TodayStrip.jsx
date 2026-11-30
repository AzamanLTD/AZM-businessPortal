/**
 * "Today": what is happening in this business right now, by its kind.
 *
 *   restaurant  the kitchen queue, open tabs, sold-out items
 *   hotel       arriving, leaving, in house, rooms to clean
 *   transit     the next departures and how full each is
 *   retail      items running low
 *
 * Each figure is its own request, made only for someone with the right the
 * server asks for it, and a figure that did not load says so. A person with
 * none of the rights sees no strip at all.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

import { restaurantOpsApi, marketplaceApi, hotelOpsApi, retailApi, transit as transitApi } from '@/lib/marketplaceApi';
import {
  askUpcomingTrips, frontDeskToday, housekeepingToday, itemsToday, kitchenToday, localDate, nextDepartures, tabsToday,
} from '@/lib/todayFeeds';
import { refusalWords } from '@/lib/refusal';

const card = {
  display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, padding: 14, textDecoration: 'none',
  borderRadius: 'var(--r4)', background: 'var(--surface)', border: '1px solid var(--line)',
};
const eyebrow = { fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-3)', fontWeight: 600 };

function Tile({ id, to, label, query, read, value, hint, tone, right }) {
  // A feed that failed after it loaded is shown as failed, not as its last answer.
  const data = query.data && !query.isError ? read(query.data) : null;
  // A refusal (403) is said as what it is (src/lib/refusal.js): the business
  // not verified yet points to verification; a missing right is named.
  const refusal = query.isError ? refusalWords(query.error, { right }) : null;
  const unverified = refusal?.kind === 'unverified';
  const refused = Boolean(refusal) && !unverified;
  return (
    <Link to={refusal?.to || to} data-testid={`today-${id}`} className="i-home-tile" style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={eyebrow}>{label}</span>
        <ArrowUpRight size={14} color="var(--text-3)" />
      </div>
      {query.isLoading ? (
        <div className="i-skel" style={{ height: 28, width: 64, marginTop: 2 }} />
      ) : unverified ? (
        <div data-testid={`today-${id}-unverified`} role="status" style={{ fontSize: 12.5, color: 'var(--text-3)', lineHeight: 1.4 }}>{refusal.line}</div>
      ) : refused ? (
        <div data-testid={`today-${id}-refused`} role="status" style={{ fontSize: 12.5, color: 'var(--text-3)', lineHeight: 1.4 }}>
          {refusal.line}
        </div>
      ) : query.isError || !data ? (
        <div data-testid={`today-${id}-failed`} role="status" style={{ fontSize: 12.5, color: 'var(--text-3)', lineHeight: 1.4 }}>Could not be loaded just now.</div>
      ) : (
        <>
          <div className="i-num" style={{ fontSize: 24, fontWeight: 650, letterSpacing: '-0.02em', color: tone?.(data) || 'var(--text)', lineHeight: 1.1 }}>{value(data)}</div>
          <div style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.35 }}>{hint(data)}</div>
        </>
      )}
    </Link>
  );
}

const FRONT_DESK = ['hotel.front_desk.manage', 'hotel.guests.view'];
const TRIPS_READ = ['transit.trips.view', 'transit.trips.manage'];

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (ms, now) => {
  const a = new Date(ms); const b = new Date(now);
  if (a.toDateString() === b.toDateString()) return 'Today';
  const t = new Date(b); t.setDate(t.getDate() + 1);
  if (a.toDateString() === t.toDateString()) return 'Tomorrow';
  return a.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};

function Departures({ query }) {
  const now = Date.now();
  const trips = query.data ? nextDepartures(query.data, now) : null;
  // The server sent a full answer (100 trips of a status): there may be
  // departures it did not send, so "none" and "next" are said as far as known.
  const capped = Boolean(query.data?.capped);
  const refusal = query.isError ? refusalWords(query.error, { right: TRIPS_READ }) : null;
  return (
    <section data-testid="today-departures" aria-label="Next departures" style={{ ...card, gridColumn: '1 / -1' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={eyebrow}>Next departures</span>
        <Link to="/transit" style={{ fontSize: 12, color: 'var(--text-3)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>All trips <ArrowUpRight size={13} /></Link>
      </div>
      {query.isLoading ? (
        <div className="i-skel" style={{ height: 64 }} />
      ) : refusal?.kind === 'unverified' ? (
        <div data-testid="today-departures-unverified" role="status" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
          {refusal.title} The trips are shown once it is. <Link to={refusal.to} style={{ color: 'var(--accent-ink)' }}>Open verification</Link>
        </div>
      ) : refusal ? (
        <div data-testid="today-departures-refused" role="status" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>{refusal.line}</div>
      ) : query.isError || !trips ? (
        <div data-testid="today-departures-failed" role="status" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>The trips could not be loaded just now.</div>
      ) : trips.length === 0 ? (
        <div data-testid="today-departures-none" style={{ fontSize: 13, color: 'var(--text-3)' }}>
          {capped ? 'None to leave among the first 100 trips the server sent. Open all trips to see the rest.' : 'No trips are scheduled.'}
        </div>
      ) : (<>
        {capped && (
          <div data-testid="today-departures-capped" role="status" style={{ fontSize: 12, color: 'var(--text-3)' }}>
            From the first 100 trips the server sent; there are more it did not send.
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 14, marginTop: 4 }}>
          {trips.map((trip) => (
            <div key={trip.id} data-testid={`departure-${trip.id}`} style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{trip.title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>
                {trip.boarding ? 'Boarding now' : trip.late ? `Was due ${time(trip.departsAt)}, not boarding yet` : `${day(trip.departsAt, now)} ${time(trip.departsAt)}`}
              </div>
              {/* A bar only when the vehicle's capacity is known. */}
              {trip.fill != null && (
                <div role="img" aria-label={`${trip.taken} of ${trip.capacity} seats taken`}
                  style={{ height: 6, borderRadius: 3, background: 'var(--surface-sunk)', overflow: 'hidden', marginTop: 8 }}>
                  <div style={{ height: '100%', width: `${Math.round(trip.fill * 100)}%`, borderRadius: 3, background: trip.fill >= 1 ? 'var(--go)' : 'var(--accent)' }} />
                </div>
              )}
              <div className="i-num" style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 6 }}>
                {trip.capacity ? `${trip.taken} of ${trip.capacity} seats taken${trip.fill >= 1 ? ' · full' : ''}` : `${trip.taken} seat${trip.taken === 1 ? '' : 's'} taken`}
              </div>
            </div>
          ))}
        </div>
      </>)}
    </section>
  );
}

/**
 * @param {object} props
 * @param {string} props.type                         RESTAURANT | HOTEL | TRANSIT | RETAIL | …
 * @param {(keys: string|string[]) => boolean} props.may   whether this person may read a feed
 */
export default function TodayStrip({ type, may }) {
  const feed = (key, fn, enabled) => ({ queryKey: ['home-today', key], queryFn: fn, enabled, refetchInterval: 30_000, retry: 1 });

  // The exact rights the server checks (routes/businessOSRoutes.js:855, 891,
  // 1033, 1189, 5165; dineInRoutes.js:18). A manage right alone does not open
  // the kitchen queue, the sold-out list or low stock there.
  const can = {
    kitchen: type === 'RESTAURANT' && may('restaurant.kitchen.view'),
    tabs: (type === 'RESTAURANT' || type === 'HOTEL') && may('restaurant.dinein.manage'),
    soldOut: type === 'RESTAURANT' && may('restaurant.menu.view'),
    frontDesk: type === 'HOTEL' && may(FRONT_DESK),
    housekeeping: type === 'HOTEL' && may('hotel.housekeeping.manage'),
    trips: type === 'TRANSIT' && may(['transit.trips.view', 'transit.trips.manage']),
    lowStock: type === 'RETAIL' && may('retail.view'),
  };

  const kitchen = useQuery(feed('kitchen', () => restaurantOpsApi.kitchenOrders({}), can.kitchen));
  const tabs = useQuery(feed('tabs', () => marketplaceApi.getOpenTabs(), can.tabs));
  const soldOut = useQuery(feed('sold-out', () => restaurantOpsApi.get86edItems(), can.soldOut));
  const frontDesk = useQuery(feed('front-desk', () => hotelOpsApi.getFrontDesk({ date: localDate() }), can.frontDesk));
  const housekeeping = useQuery(feed('housekeeping', () => hotelOpsApi.getHousekeepingTasks(), can.housekeeping));
  // Asked by status, so the next departures are not looked for in the
  // first 100 trips of the business's whole history.
  const trips = useQuery(feed('trips', () => askUpcomingTrips(transitApi.list), can.trips));
  const lowStock = useQuery(feed('low-stock', () => retailApi.lowStock(), can.lowStock));

  if (!Object.values(can).some(Boolean)) return null;
  const stop = 'var(--stop)';

  return (
    <section data-testid="home-today" aria-label="Today"
      style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))', gap: 12, marginBottom: 16 }}>
      {can.kitchen && (
        <Tile id="kitchen" to="/restaurant-kitchen" label="In the kitchen" query={kitchen} read={kitchenToday} right="restaurant.kitchen.view"
          value={(d) => d.cooking}
          tone={(d) => (d.longestWait != null && d.longestWait >= 20 ? stop : null)}
          hint={(d) => (d.cooking === 0 ? 'No tickets waiting.' : `ticket${d.cooking === 1 ? '' : 's'} cooking. Longest wait ${d.longestWait} min.`)} />
      )}
      {can.tabs && (
        <Tile id="tabs" to="/dine-in" label="Open tabs" query={tabs} read={tabsToday} right="restaurant.dinein.manage"
          value={(d) => d.open}
          tone={(d) => (d.askedForBill > 0 ? 'var(--hold)' : null)}
          hint={(d) => (d.open === 0 ? 'No one is being served.'
            : d.askedForBill > 0 ? `${d.askedForBill} asked for the bill.`
              : d.awaitingPayment > 0 ? `${d.awaitingPayment} waiting to be paid in the app.` : 'Being served.')} />
      )}
      {can.soldOut && (
        <Tile id="sold-out" to="/restaurant-kitchen" label="Sold out" query={soldOut} read={itemsToday} right="restaurant.menu.view"
          value={(d) => d.count}
          hint={(d) => (d.count === 0 ? 'Everything on the menu is available.' : `${d.names.join(', ')}${d.count > d.names.length ? ` and ${d.count - d.names.length} more` : ''}.`)} />
      )}

      {can.frontDesk && (<>
        <Tile id="arrivals" to="/hotel-front-desk" label="Arriving today" query={frontDesk} read={frontDeskToday} right={FRONT_DESK}
          value={(d) => d.arrivals} hint={(d) => (d.arrivals === 0 ? 'No one is due in.' : 'still to check in.')} />
        <Tile id="departures" to="/hotel-front-desk" label="Leaving today" query={frontDesk} read={frontDeskToday} right={FRONT_DESK}
          value={(d) => d.departures} hint={(d) => (d.departures === 0 ? 'No one is due out.' : 'still to check out.')} />
        <Tile id="in-house" to="/hotel-front-desk" label="In house" query={frontDesk} read={frontDeskToday} right={FRONT_DESK}
          value={(d) => d.inHouse} hint={(d) => `${d.availableRooms} room${d.availableRooms === 1 ? '' : 's'} free.`} />
      </>)}
      {can.housekeeping && (
        <Tile id="housekeeping" to="/hotel-housekeeping" label="Rooms to clean" query={housekeeping} read={housekeepingToday} right="hotel.housekeeping.manage"
          value={(d) => d.toClean}
          tone={(d) => (d.failed > 0 ? stop : null)}
          hint={(d) => (d.failed > 0 ? `${d.failed} failed inspection.` : d.toInspect > 0 ? `${d.toInspect} cleaned, waiting to be inspected.` : d.toClean === 0 ? 'All rooms are done.' : 'in the queue.')} />
      )}

      {can.trips && <Departures query={trips} />}

      {can.lowStock && (
        <Tile id="low-stock" to="/retail-inventory" label="Running low" query={lowStock} read={itemsToday} right="retail.view"
          value={(d) => d.count}
          tone={(d) => (d.count > 0 ? 'var(--hold)' : null)}
          hint={(d) => (d.count === 0 ? 'Nothing is at or under its reorder level.' : `${d.names.join(', ')}${d.count > d.names.length ? ` and ${d.count - d.names.length} more` : ''}.`)} />
      )}
    </section>
  );
}
