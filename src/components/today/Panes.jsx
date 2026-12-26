/**
 * The panes of the today page, top to bottom (the stack):
 *
 *   upper tone   who and where, what needs you now (./Waiting.jsx) and the money box (./MoneyDays.jsx)
 *   today        the figures for this kind of business (Eat, Shop, Stay, Ride, Fuel)
 *   lower tone   recent orders, the server's own alerts
 *
 * Every number comes from a feed the page already asks for; this file only
 * draws them. See src/components/today/verticals.js for how they are chosen.
 */
import { Link } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, ChevronRight, Fuel, Lock, Package, Star, Users,
  Utensils, ConciergeBell, Hotel, Sparkles, Bus, Wallet,
} from '@/components/icons';
import { Card, CardBody, CardHead, Empty, Failed, Skel, Tag } from '@/components/instrument';
import { fmtCount, orderMoney, showMoney } from '@/lib/commerceMoney';
import { useCedi } from '@/lib/CediRate';
import { ORDER_READ, buyerOf, statusOf } from '@/lib/ordersModel';
import { refusalWords } from '@/lib/refusal';
import { alertPage } from '@/lib/statsShapes';
import { safeImageUrl } from '@/lib/safeUrl';
import { countText, nextDepartures } from '@/lib/todayFeeds';
import { hasWidget } from '@/lib/capabilities';
import { sumKnown, totalText } from '@/lib/transitView';
import { todayFigure } from '@/components/home/homeFigures';
import { FUEL_3D_ENABLED } from '@/components/fuel3d/fuelSupport';
import { Ring, Share } from '@/components/board/Board';
import Figure from './Figure';
import { verticalOf } from './verticals';

const REFUSED = { statusCode: 403 };
/** What a feed says in the figure's own terms. */
const stateOf = (feed) => (feed.state === 'ready' ? 'ready' : feed.state === 'off' ? 'failed' : feed.state);

// ── Today, by vertical ──────────────────────────────────────────────────────
/** What a list names, as small marks: more is said at a glance than by a sentence. */
const Named = ({ d }) => <span className="td-named">{d.names.map((n) => <i key={n}>{n}</i>)}{d.count > d.names.length ? <i>+{d.count - d.names.length}</i> : null}</span>;
const percent = (part, whole) => `${Math.round((part / whole) * 100)}%`;
/** A wait this long is urgent (minutes); the kitchen's bar is full there. */
const LONG_WAIT = 20;

/**
 * The tiles for this kind of business. Each has the colour of what it is about
 * (`subject`, styles/desk.css) and, where the figure is a part of something, a
 * drawing of it. `feeds` are in the feedOf shape and
 * each is 'off' when this person may not ask for it.
 */
export function todayTiles({ type, feeds, cedi }) {
  const tiles = [];
  const { orders, today, reviews, kitchen, tabs, soldOut, frontDesk, housekeeping, trips, lowStock } = feeds;

  if (feeds.moneyToday) {
    const f = orders.state === 'ready' && !today ? { value: '—', hint: "Today's takings were not in the server's answer" } : todayFigure(today, cedi.rate);
    tiles.push({ id: 'money-today', to: '/finance', label: 'Money in today', icon: Wallet, subject: 'money', state: stateOf(orders), value: f.value, hint: f.hint, error: orders.error, right: ORDER_READ });
  }

  if (hasWidget(type, 'kitchen')) {
    if (kitchen.state !== 'off') {
      tiles.push({ id: 'kitchen', to: '/restaurant-kitchen', label: 'In the kitchen', icon: Utensils, subject: 'trade', state: stateOf(kitchen), error: kitchen.error, right: 'restaurant.kitchen.view',
        value: kitchen.data && fmtCount(kitchen.data.cooking),
        tone: kitchen.data && kitchen.data.longestWait != null && kitchen.data.longestWait >= LONG_WAIT ? 'stop' : null,
        hint: kitchen.data && (kitchen.data.cooking === 0 ? 'No tickets waiting.' : `Ticket${kitchen.data.cooking === 1 ? '' : 's'} cooking. Longest wait ${kitchen.data.longestWait} min.`),
        drawing: kitchen.data && kitchen.data.cooking > 0 && kitchen.data.longestWait != null ? <Share part={kitchen.data.longestWait} whole={LONG_WAIT} /> : null });
    }
    if (hasWidget(type, 'tabs') && tabs.state !== 'off') {
      tiles.push({ id: 'tabs', to: '/dine-in', label: 'Open tabs', icon: ConciergeBell, subject: 'people', state: stateOf(tabs), error: tabs.error, right: 'restaurant.dinein.manage',
        value: tabs.data && fmtCount(tabs.data.open),
        tone: tabs.data && tabs.data.askedForBill > 0 ? 'hold' : null,
        hint: tabs.data && (tabs.data.open === 0 ? 'No one is being served.' : tabs.data.askedForBill > 0 ? `${tabs.data.askedForBill} asked for the bill.` : 'Being served.'),
        drawing: tabs.data && tabs.data.open > 0 ? <Share part={tabs.data.askedForBill} whole={tabs.data.open} /> : null });
    }
    if (hasWidget(type, 'sold-out') && soldOut.state !== 'off') {
      tiles.push({ id: 'sold-out', to: '/restaurant-kitchen', label: 'Sold out', icon: Package, subject: 'ink', state: stateOf(soldOut), error: soldOut.error, right: 'restaurant.menu.view',
        value: soldOut.data && fmtCount(soldOut.data.count),
        hint: soldOut.data && (soldOut.data.count === 0 ? 'Everything on the menu is available.' : 'Off the menu until it is back.'),
        drawing: soldOut.data && soldOut.data.names.length > 0 ? <Named d={soldOut.data} /> : null });
    }
  }

  if (hasWidget(type, 'shelf-low') && lowStock.state !== 'off') {
    tiles.push({ id: 'shelf-low', to: '/retail-inventory', label: 'Shelves running low', icon: Package, subject: 'ink', state: stateOf(lowStock), error: lowStock.error, right: 'retail.view',
      value: lowStock.data && fmtCount(lowStock.data.count), tone: lowStock.data && lowStock.data.count > 0 ? 'hold' : null,
      hint: lowStock.data && (lowStock.data.count === 0 ? 'Nothing is at or under its reorder level.' : 'At or under the level you set.'),
      drawing: lowStock.data && lowStock.data.names.length > 0 ? <Named d={lowStock.data} /> : null });
  }

  if (hasWidget(type, 'arrivals')) {
    if (frontDesk.state !== 'off') {
      const d = frontDesk.data;
      tiles.push(
        { id: 'arrivals', to: '/hotel-front-desk', label: 'Arriving today', icon: Hotel, subject: 'growth', state: stateOf(frontDesk), error: frontDesk.error, right: ['hotel.front_desk.manage', 'hotel.guests.view'],
          value: d && fmtCount(d.arrivals), hint: d && (d.arrivals === 0 ? 'No one is due in.' : d.roomsToCheck == null ? 'Still to check in.' : `${d.arrivals - d.roomsToCheck} of their rooms ready.`),
          drawing: d && d.arrivals > 0 && d.roomsToCheck != null ? <Share part={d.arrivals - d.roomsToCheck} whole={d.arrivals} /> : null },
        { id: 'departures', to: '/hotel-front-desk', label: 'Leaving today', icon: Hotel, subject: 'wait', state: stateOf(frontDesk), error: frontDesk.error, right: ['hotel.front_desk.manage', 'hotel.guests.view'],
          value: d && fmtCount(d.departures), hint: d && (d.departures === 0 ? 'No one is due out.' : 'Still to check out.') },
        { id: 'in-house', to: '/hotel-front-desk', label: 'In house', icon: Users, subject: 'people', state: stateOf(frontDesk), error: frontDesk.error, right: ['hotel.front_desk.manage', 'hotel.guests.view'],
          value: d && fmtCount(d.inHouse), hint: d && `${d.availableRooms} room${d.availableRooms === 1 ? '' : 's'} free.`,
          drawing: d && d.inHouse + d.availableRooms > 0 ? <Ring part={d.inHouse} whole={d.inHouse + d.availableRooms}><b>{percent(d.inHouse, d.inHouse + d.availableRooms)}</b></Ring> : null },
      );
    }
    if (housekeeping.state !== 'off') {
      const d = housekeeping.data;
      tiles.push({ id: 'housekeeping', to: '/hotel-housekeeping', label: 'Rooms to clean', icon: Sparkles, subject: 'system', state: stateOf(housekeeping), error: housekeeping.error, right: 'hotel.housekeeping.manage',
        value: d && fmtCount(d.toClean), tone: d && d.failed > 0 ? 'stop' : null,
        hint: d && (d.failed > 0 ? `${d.failed} failed inspection.` : d.toInspect > 0 ? `${d.toInspect} cleaned, waiting to be inspected.` : d.toClean === 0 ? 'All rooms are done.' : 'In the queue.'),
        drawing: d && d.toClean + d.toInspect > 0 ? <Share part={d.toInspect} whole={d.toClean + d.toInspect} /> : null });
    }
  }

  if (hasWidget(type, 'active-trips') && trips.state !== 'off') {
    const list = trips.data || [];
    const capped = Boolean(feeds.tripsCapped);
    const taken = sumKnown(list, (t) => t._count?.seats);
    const seats = sumKnown(list, (t) => t.vehicle?.capacity);
    tiles.push(
      { id: 'active-trips', to: '/transit', label: 'Active trips', icon: Bus, subject: 'system', state: stateOf(trips), error: trips.error, right: ['transit.trips.view', 'transit.trips.manage'],
        value: trips.data && countText(list.length, capped), hint: trips.data && (capped ? 'Scheduled and boarding. At least: the server sent 100.' : 'Scheduled and boarding.') },
      { id: 'seats-taken', to: '/transit', label: 'Seats taken', icon: Users, subject: 'people', state: stateOf(trips), error: trips.error, right: ['transit.trips.view', 'transit.trips.manage'],
        value: trips.data && totalText(taken, capped), hint: trips.data && (seats > 0 && !capped ? `Of ${fmtCount(seats)} still to leave.` : 'On scheduled and boarding trips.'),
        drawing: !capped && taken !== null && seats > 0 ? <Ring part={taken} whole={seats}><b>{percent(taken, seats)}</b></Ring> : null },
    );
  }

  if (feeds.reviewsAsked && reviews.state !== 'off') {
    const d = reviews.data;
    tiles.push({ id: 'rating', to: '/reviews', label: 'Customer rating', icon: Star, state: stateOf(reviews), error: reviews.error, right: ['marketing.view', 'reviews.view', 'reviews.respond'],
      value: d && (d.total === 0 ? 'None yet' : `${d.average.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} of 5`),
      hint: d && (d.total === 0 ? 'A rating appears once a customer leaves one.' : `${fmtCount(d.total)} review${d.total === 1 ? '' : 's'}`),
      drawing: d && d.total > 0 ? <Ring part={d.average} whole={5}><Star size={20} strokeWidth={1.75} aria-hidden /></Ring> : null });
  }
  return tiles;
}

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function Departures({ feed, capped }) {
  if (feed.state !== 'ready') return null;
  const trips = nextDepartures({ trips: feed.data, capped }, Date.now());
  if (!trips || trips.length === 0) return null;
  return (
    <ul className="td-departures" aria-label="Next departures" data-testid="td-departures">
      {trips.map((trip) => (
        <li key={trip.id} data-testid={`td-departure-${trip.id}`}>
          <span className="td-departures__title">{trip.title}</span>
          <span className="td-departures__when">{trip.boarding ? 'Boarding now' : `${time(trip.departsAt)}${trip.late ? ', not boarding yet' : ''}`}</span>
          {trip.fill != null && (
            <span className="td-meter" role="img" aria-label={`${trip.taken} of ${trip.capacity} seats taken`}><i style={{ width: `${Math.round(trip.fill * 100)}%` }} /></span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function TodayPane({ type, feeds, tier, cedi }) {
  const vertical = verticalOf(type);
  const tiles = todayTiles({ type, feeds, cedi });
  if (tiles.length === 0 && !hasWidget(type, 'forecourt')) return null;
  return (
    <section className="td-pane-section" aria-label={vertical ? `${vertical.label} today` : 'Today'} data-testid="td-today" data-vertical={vertical?.key}>
      <h2 className="td-cap">
        <span>{vertical ? vertical.heading : 'Today'}</span>
        {vertical && <span className="td-chip" data-testid="td-vertical">{vertical.label}</span>}
      </h2>
      {tiles.length > 0 && (
        <div className="td-row td-row--tiles">
          {tiles.map((t, i) => <Figure key={t.id} {...t} tier={tier} index={i} />)}
        </div>
      )}
      {hasWidget(type, 'next-departures') && <Departures feed={feeds.trips} capped={feeds.tripsCapped} />}
      {hasWidget(type, 'forecourt') && !FUEL_3D_ENABLED && (
        <div className="td-note" data-testid="td-fuel-note">
          <Fuel size={18} strokeWidth={1.75} aria-hidden />
          <div>
            <div className="td-note__title">Pumps and tanks are not in the portal yet</div>
            <div className="td-note__body">The money and the orders above are the real ones. Pump, tank and shift figures appear here when they are.
              {' '}<Link to="/finance" className="i-link">Open money</Link></div>
          </div>
        </div>
      )}
    </section>
  );
}

// ── Recent orders ───────────────────────────────────────────────────────────
function OrderRow({ order }) {
  const { rate } = useCedi();
  const status = statusOf(order.status);
  const who = buyerOf(order);
  const photo = safeImageUrl(order.customer?.profilePictureUrl);
  const what = order.title || order.product?.name || 'Order';
  return (
    <Link to={`/orders/${order.id}`} className="td-order" data-testid={`td-order-${order.id}`}>
      <span className="td-avatar" aria-hidden>{photo ? <img src={photo} alt="" /> : (who || what)[who ? 1 : 0]?.toUpperCase() || '?'}</span>
      <span className="td-order__main">
        <span className="td-order__title" title={what}>{what}</span>
        <span className="td-order__meta">{[order.orderRef, who].filter(Boolean).join(' · ') || 'No reference'}</span>
      </span>
      <span className="td-order__end">
        <span className="td-order__amount" data-testid={`td-order-${order.id}-money`}>{showMoney(orderMoney(order), rate)}</span>
        <Tag tone={status.tone}>{status.label}</Tag>
      </span>
    </Link>
  );
}

export function RecentOrders({ feed, adminView }) {
  return (
    <Card data-testid="td-recent-orders">
      <CardHead>
        <span>Recent orders</span>
        <Link to="/orders" className="i-btn i-btn--ghost i-btn--xs">All orders <ChevronRight size={14} strokeWidth={1.75} aria-hidden /></Link>
      </CardHead>
      {adminView ? (
        <CardBody><p className="td-plain" data-testid="td-orders-owner-only">Orders are found from the business's own people, so the server does not show them in admin view. This is a refusal, not an empty business.</p></CardBody>
      ) : feed.state === 'loading' ? <CardBody><Skel h={120} /></CardBody>
        : feed.state === 'refused' ? <CardBody><p className="td-plain" data-testid="td-orders-refused"><Lock size={14} strokeWidth={1.75} aria-hidden /> {refusalWords(feed.error ?? REFUSED, { right: ORDER_READ }).line}</p></CardBody>
          : feed.state !== 'ready' ? <CardBody><Failed inline testId="td-orders-failed" title="Recent orders could not be loaded just now. Refresh to try again." /></CardBody>
            : feed.data.length === 0 ? <Empty title="No orders yet" body="Orders will appear here once customers start buying." />
              : <div className="td-orders" role="list" aria-label="Recent orders">{feed.data.map((o) => <OrderRow key={o.id} order={o} />)}</div>}
    </Card>
  );
}

// ── The server's own alerts ─────────────────────────────────────────────────
const ALERTS_SHOWN = 5;

export function Alerts({ feed }) {
  if (feed.state === 'off') return null;
  const list = feed.data || [];
  const urgent = list.filter((i) => i.severity === 'urgent').length;
  return (
    <Card data-testid="td-alerts">
      <CardHead>
        <span>Alerts from the server</span>
        {urgent > 0 && <Tag tone="stop">{urgent} urgent</Tag>}
      </CardHead>
      {feed.state === 'loading' ? <CardBody><Skel h={64} /></CardBody>
        : feed.state === 'refused' ? <CardBody><p className="td-plain" data-testid="td-alerts-refused"><Lock size={14} strokeWidth={1.75} aria-hidden /> {refusalWords(feed.error ?? REFUSED, { right: 'analytics.view' }).line}</p></CardBody>
          : feed.state !== 'ready' ? <CardBody><Failed inline testId="td-alerts-failed" title="Alerts could not be checked just now. Refresh to try again." /></CardBody>
            : list.length === 0 ? <Empty icon={CheckCircle2} title="All clear" body="The server has no alerts for this business." />
              : (
                <div className="td-alerts">
                  {list.slice(0, ALERTS_SHOWN).map((item, i) => {
                    const to = alertPage(item);
                    const Row = to ? Link : 'div';
                    return (
                      <Row key={`${item.type}-${i}`} {...(to ? { to } : {})} className="td-alert" data-testid={`td-alert-${item.type}`}>
                        <span className="td-alert__icon" aria-hidden><AlertTriangle size={14} strokeWidth={1.75} /></span>
                        <span className="td-alert__main"><span className="td-alert__title">{item.title}</span>{item.subtitle ? <span className="td-alert__meta">{item.subtitle}</span> : null}</span>
                        <Tag tone={item.severity === 'urgent' ? 'stop' : 'hold'}>{item.severity === 'urgent' ? 'Urgent' : 'Warning'}</Tag>
                      </Row>
                    );
                  })}
                  {list.length > ALERTS_SHOWN && <div className="td-small td-alerts__more">and {list.length - ALERTS_SHOWN} more</div>}
                </div>
              )}
    </Card>
  );
}

