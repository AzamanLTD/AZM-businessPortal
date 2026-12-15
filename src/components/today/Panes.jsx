/**
 * The panes of the today page, top to bottom (the stack):
 *
 *   upper tone   who and where, the money card, and what needs you now
 *   today        the figures for this kind of business (Eat, Shop, Stay, Ride, Fuel)
 *   lower tone   recent orders, the revenue trend, the server's own alerts
 *
 * Every number comes from a feed the page already asks for; this file only
 * draws them. See src/components/today/verticals.js for how they are chosen.
 */
import { Link } from 'react-router-dom';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import {
  AlertTriangle, CheckCircle2, ChevronRight, Fuel, Lock, Package, Star, Users,
  Utensils, ConciergeBell, Hotel, Sparkles, Bus, Wallet,
} from '@/components/icons';
import { Card, CardBody, CardHead, Empty, Failed, Skel, Tag } from '@/components/instrument';
import { fmtCount, orderMoney, showMoney } from '@/lib/commerceMoney';
import { RATE_UNAVAILABLE, fmtGhs, showCedi } from '@/lib/cedi';
import { useCedi } from '@/lib/CediRate';
import { ORDER_READ, buyerOf, statusOf } from '@/lib/ordersModel';
import { refusalWords } from '@/lib/refusal';
import { alertPage } from '@/lib/statsShapes';
import { safeImageUrl } from '@/lib/safeUrl';
import { countText, nextDepartures } from '@/lib/todayFeeds';
import { hasWidget } from '@/lib/capabilities';
import { sumKnown, totalText } from '@/lib/transitView';
import { cediByDay, todayFigure } from '@/components/home/homeFigures';
import { FUEL_3D_ENABLED } from '@/components/fuel3d/fuelSupport';
import Figure from './Figure';
import { needsYouSummary, verticalOf } from './verticals';

const REFUSED = { statusCode: 403 };
/** What a feed says in the figure's own terms. */
const stateOf = (feed) => (feed.state === 'ready' ? 'ready' : feed.state === 'off' ? 'failed' : feed.state);

// ── What needs you now ──────────────────────────────────────────────────────
export function NeedsYou({ items, tier, note = null }) {
  const summary = needsYouSummary(items);
  if (summary.kind === 'none' && !note) return null;
  return (
    <section className="td-pane-section" aria-label="What needs you now" data-testid="td-needs">
      <h2 className="td-cap">
        <span>What needs you now</span>
        <span className="td-cap__say" data-kind={summary.kind} data-testid="td-needs-summary">{summary.text}</span>
      </h2>
      {items.length > 0 && (
        <div className="td-row">
          {items.map((it, i) => (
            <Figure key={it.id} id={it.id} kind="chip" to={it.to} label={it.label} state={it.state}
              value={fmtCount(it.value)} hint={it.hint} tone={it.tone} right={it.right} error={it.error} tier={tier} index={i} />
          ))}
        </div>
      )}
      {note}
    </section>
  );
}

// ── Today, by vertical ──────────────────────────────────────────────────────
const names = (d) => `${d.names.join(', ')}${d.count > d.names.length ? ` and ${d.count - d.names.length} more` : ''}`;

/**
 * The tiles for this kind of business. `feeds` are in the feedOf shape and
 * each is 'off' when this person may not ask for it.
 */
export function todayTiles({ type, feeds, cedi }) {
  const tiles = [];
  const { orders, today, reviews, kitchen, tabs, soldOut, frontDesk, housekeeping, trips, lowStock } = feeds;

  if (feeds.moneyToday) {
    const f = orders.state === 'ready' && !today ? { value: '—', hint: "Today's takings were not in the server's answer" } : todayFigure(today, cedi.rate);
    tiles.push({ id: 'money-today', to: '/finance', label: 'Money in today', icon: Wallet, state: stateOf(orders), value: f.value, hint: f.hint, error: orders.error, right: ORDER_READ });
  }

  if (hasWidget(type, 'kitchen')) {
    if (kitchen.state !== 'off') {
      tiles.push({ id: 'kitchen', to: '/restaurant-kitchen', label: 'In the kitchen', icon: Utensils, state: stateOf(kitchen), error: kitchen.error, right: 'restaurant.kitchen.view',
        value: kitchen.data && fmtCount(kitchen.data.cooking),
        tone: kitchen.data && kitchen.data.longestWait != null && kitchen.data.longestWait >= 20 ? 'stop' : null,
        hint: kitchen.data && (kitchen.data.cooking === 0 ? 'No tickets waiting.' : `Ticket${kitchen.data.cooking === 1 ? '' : 's'} cooking. Longest wait ${kitchen.data.longestWait} min.`) });
    }
    if (hasWidget(type, 'tabs') && tabs.state !== 'off') {
      tiles.push({ id: 'tabs', to: '/dine-in', label: 'Open tabs', icon: ConciergeBell, state: stateOf(tabs), error: tabs.error, right: 'restaurant.dinein.manage',
        value: tabs.data && fmtCount(tabs.data.open),
        tone: tabs.data && tabs.data.askedForBill > 0 ? 'hold' : null,
        hint: tabs.data && (tabs.data.open === 0 ? 'No one is being served.' : tabs.data.askedForBill > 0 ? `${tabs.data.askedForBill} asked for the bill.` : 'Being served.') });
    }
    if (hasWidget(type, 'sold-out') && soldOut.state !== 'off') {
      tiles.push({ id: 'sold-out', to: '/restaurant-kitchen', label: 'Sold out', icon: Package, state: stateOf(soldOut), error: soldOut.error, right: 'restaurant.menu.view',
        value: soldOut.data && fmtCount(soldOut.data.count),
        hint: soldOut.data && (soldOut.data.count === 0 ? 'Everything on the menu is available.' : `${names(soldOut.data)}.`) });
    }
  }

  if (hasWidget(type, 'shelf-low') && lowStock.state !== 'off') {
    tiles.push({ id: 'shelf-low', to: '/retail-inventory', label: 'Shelves running low', icon: Package, state: stateOf(lowStock), error: lowStock.error, right: 'retail.view',
      value: lowStock.data && fmtCount(lowStock.data.count), tone: lowStock.data && lowStock.data.count > 0 ? 'hold' : null,
      hint: lowStock.data && (lowStock.data.count === 0 ? 'Nothing is at or under its reorder level.' : `${names(lowStock.data)}.`) });
  }

  if (hasWidget(type, 'arrivals')) {
    if (frontDesk.state !== 'off') {
      const d = frontDesk.data;
      tiles.push(
        { id: 'arrivals', to: '/hotel-front-desk', label: 'Arriving today', icon: Hotel, state: stateOf(frontDesk), error: frontDesk.error, right: ['hotel.front_desk.manage', 'hotel.guests.view'],
          value: d && fmtCount(d.arrivals), hint: d && (d.arrivals === 0 ? 'No one is due in.' : 'Still to check in.') },
        { id: 'departures', to: '/hotel-front-desk', label: 'Leaving today', icon: Hotel, state: stateOf(frontDesk), error: frontDesk.error, right: ['hotel.front_desk.manage', 'hotel.guests.view'],
          value: d && fmtCount(d.departures), hint: d && (d.departures === 0 ? 'No one is due out.' : 'Still to check out.') },
        { id: 'in-house', to: '/hotel-front-desk', label: 'In house', icon: Users, state: stateOf(frontDesk), error: frontDesk.error, right: ['hotel.front_desk.manage', 'hotel.guests.view'],
          value: d && fmtCount(d.inHouse), hint: d && `${d.availableRooms} room${d.availableRooms === 1 ? '' : 's'} free.` },
      );
    }
    if (housekeeping.state !== 'off') {
      const d = housekeeping.data;
      tiles.push({ id: 'housekeeping', to: '/hotel-housekeeping', label: 'Rooms to clean', icon: Sparkles, state: stateOf(housekeeping), error: housekeeping.error, right: 'hotel.housekeeping.manage',
        value: d && fmtCount(d.toClean), tone: d && d.failed > 0 ? 'stop' : null,
        hint: d && (d.failed > 0 ? `${d.failed} failed inspection.` : d.toInspect > 0 ? `${d.toInspect} cleaned, waiting to be inspected.` : d.toClean === 0 ? 'All rooms are done.' : 'In the queue.') });
    }
  }

  if (hasWidget(type, 'active-trips') && trips.state !== 'off') {
    const list = trips.data || [];
    const capped = Boolean(feeds.tripsCapped);
    tiles.push(
      { id: 'active-trips', to: '/transit', label: 'Active trips', icon: Bus, state: stateOf(trips), error: trips.error, right: ['transit.trips.view', 'transit.trips.manage'],
        value: trips.data && countText(list.length, capped), hint: trips.data && (capped ? 'Scheduled and boarding. At least: the server sent 100.' : 'Scheduled and boarding.') },
      { id: 'seats-taken', to: '/transit', label: 'Seats taken', icon: Users, state: stateOf(trips), error: trips.error, right: ['transit.trips.view', 'transit.trips.manage'],
        value: trips.data && totalText(sumKnown(list, (t) => t._count?.seats), capped), hint: trips.data && 'On scheduled and boarding trips.' },
    );
  }

  if (feeds.reviewsAsked && reviews.state !== 'off') {
    const d = reviews.data;
    tiles.push({ id: 'rating', to: '/reviews', label: 'Customer rating', icon: Star, state: stateOf(reviews), error: reviews.error, right: ['marketing.view', 'reviews.view', 'reviews.respond'],
      value: d && (d.total === 0 ? 'None yet' : `${d.average.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} of 5`),
      hint: d && (d.total === 0 ? 'A rating appears once a customer leaves one.' : `${fmtCount(d.total)} review${d.total === 1 ? '' : 's'}`) });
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

// ── Revenue trend: neutral ink, the accent only on the latest point ────────
const compact = (v) => Number(v).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const TICK = { fill: 'var(--text-3)', fontSize: 'var(--t-xs)' };

export function RevenueTrend({ daily }) {
  const { rate } = useCedi();
  const series = cediByDay(daily, rate);
  const mark = series?.total.approx ? '≈ ' : '';
  return (
    <Card data-testid="td-revenue">
      <CardHead>
        <span>Revenue, last 30 days</span>
        <span className="td-small">Completed orders, by the day they completed</span>
      </CardHead>
      <CardBody>
        {!daily ? <Failed inline title="The revenue by day could not be read just now." testId="td-revenue-failed" />
          : daily.currencies.length === 0 ? <Empty title="No completed orders in the last 30 days" body="Revenue appears here, in cedis, once orders are completed." />
            : !series ? <p className="td-plain" data-testid="td-revenue-no-rate">{RATE_UNAVAILABLE}: the revenue by day is shown in cedis once the rate is back.</p>
              : (
                <div data-testid="td-revenue-chart">
                  <div className="td-total"><span>Revenue in cedis{mark ? ' (≈ part converted)' : ''}</span><strong>{showCedi(series.total)}</strong></div>
                  <div className="td-chart">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={series.days} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                        <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} minTickGap={16} />
                        <YAxis tick={TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `GH₵${compact(v)}`} />
                        <Tooltip formatter={(value) => [`${mark}${fmtGhs(value)}`, 'Revenue']}
                          contentStyle={{ background: 'var(--surface)', borderStyle: 'solid', borderWidth: 'thin', borderColor: 'var(--line-firm)', borderRadius: 'var(--r2)', fontSize: 'var(--t-sm)' }} />
                        <Area type="monotone" dataKey="value" stroke="var(--text-2)" strokeWidth={2} fill="none" isAnimationActive={false}
                          dot={({ cx, cy, index }) => (index === series.days.length - 1 && cx != null && cy != null
                            ? <circle key={`dot-${index}`} cx={cx} cy={cy} r={4} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />
                            : <g key={`dot-${index}`} />)}
                          activeDot={{ r: 4, fill: 'var(--accent)', stroke: 'var(--surface)' }} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
      </CardBody>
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

