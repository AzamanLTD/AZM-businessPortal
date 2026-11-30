/**
 * Home: the business today, in the figures the server really sends.
 *
 * Every figure is asked for only for someone the server answers, and each
 * one is shown in one of four ways: loading, refused (the server said 403;
 * the right it needs is named), failed (any other error, or an answer this
 * page cannot read), or the server's own number. A figure that did not
 * arrive is never drawn as 0, $0 or "none".
 *
 * Money is shown in the currency the server sent it in, and two currencies
 * are never added together.
 *
 * The routes, as they are on backend main:
 *   GET /api/business/orders/stats, /orders   the owner or staff with orders.view / orders.manage
 *       (an admin looking in is refused: the business is found from the caller)
 *   GET /api/business/reservations/stats, /checkin/stats, /reviews/stats
 *       the owner, staff with a reservation (or review) right, or an admin
 *       scoped to the business; anyone else 403
 *   GET /api/business-os/invoices/stats        invoices.view (a scoped admin is answered)
 *   GET /api/business-os/dashboard/employee-stats, /dashboard/at-risk   analytics.view
 *   GET /api/business-os/finance/dashboard     finance.view (a scoped admin is answered); USDC only
 * Their shapes are read in components/home/homeFigures.js.
 */
import { m } from 'motion/react';
import { useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ShoppingBag, TrendingUp, Clock, CheckCircle2, AlertTriangle,
  ArrowRight, Package, FileCheck, Receipt, DollarSign, Bus,
  Users, CalendarCheck, QrCode, Star, Utensils, Hotel,
} from 'lucide-react';

import { orders as ordersApi, request } from '@/lib/api';
import { transit as transitApi, financeApi } from '@/lib/marketplaceApi';
import { askUpcomingTrips, countText } from '@/lib/todayFeeds';
import { useAuth } from '@/lib/AuthContext';
import { KYB_STATUS_META } from '@/lib/utils';
import { getTypeConfig } from '@/lib/businessTypes';
import { fmtCedi, fmtCount, fmtDollar, orderMoney, showMoney, toNumber } from '@/lib/commerceMoney';
import { ORDER_READ, buyerOf, readStats, revenueTiles, statusOf } from '@/lib/ordersModel';

import { Card, CardHead, CardBody, Tag, Button, Skel, Empty, Failed, PageHead, StatCard } from '@/components/instrument';
import { ContainerV, ItemV } from '@/lib/motion';
import { usePermission } from '@/hooks/usePermission';
import { refusalWords } from '@/lib/refusal';
import MoneyHero, { readMoney } from '@/components/home/MoneyHero';
import { alertPage } from '@/lib/statsShapes';
import ActionTiles, { tilesFor } from '@/components/home/ActionTiles';
import TodayStrip from '@/components/home/TodayStrip';
import {
  REVIEW_COUNTS, RESERVATION_COUNTS, checkInFigures, feedOf, funnelOf, invoiceFigures, ordersOf,
  reservationFigures, revenueByDay, reviewFigures, rightsText, teamFigures,
} from '@/components/home/homeFigures';

// ── At-Risk Widget ───────────────────────────────────────────────────────────
const RISK_ICONS = {
  HOUSEKEEPING_OVERDUE: Hotel, KITCHEN_AGING: Utensils, VEHICLE_MAINTENANCE: Bus,
  SHIFT_SWAP_PENDING: Users, TIME_OFF_PENDING: CalendarCheck, NEGATIVE_REVIEW: Star,
  RESERVATION_PENDING: CalendarCheck, LOW_STOCK: Package,
};

function AtRiskWidget() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['at-risk'],
    queryFn: () => request('/api/business-os/dashboard/at-risk'),
    refetchInterval: 60_000,
  });
  const items = Array.isArray(data?.items) ? data.items : null;

  if (isLoading) return <Skel h={120} />;
  const refusal = isError ? refusalWords(error, { right: 'analytics.view' }) : null;
  if (refusal) return (
    <Card>
      <CardBody>
        <div data-testid={refusal.kind === 'right' ? 'at-risk-refused' : `at-risk-${refusal.kind}`} role="status" style={{ padding: '4px 0' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
            {refusal.kind === 'right' ? 'What needs attention is not open to you' : refusal.title}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>
            {refusal.body}
            {refusal.to && <> <Link to={refusal.to} style={{ color: 'var(--accent-ink)' }}>Open verification</Link></>}
          </div>
        </div>
      </CardBody>
    </Card>
  );
  // Not having an answer is not the same as having nothing to do: "All clear"
  // is said only when the server said so.
  if (isError || !items) return (
    <Card>
      <CardBody>
        <div data-testid="at-risk-failed" role="status" style={{ padding: '4px 0' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Could not check what needs attention</div>
          <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>This list did not load just now. Refresh to try again.</div>
        </div>
      </CardBody>
    </Card>
  );
  if (!items.length) return (
    <Card>
      <CardBody>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '4px 0' }}>
          <div className="i-tag i-tag--go" style={{ flex: 'none' }}><i /></div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>All clear</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)' }}>No urgent items need your attention.</div>
          </div>
        </div>
      </CardBody>
    </Card>
  );

  const urgent = items.filter(i => i.severity === 'urgent').length;
  const warnings = items.length - urgent;

  return (
    <Card>
      <CardHead>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Needs attention</span>
        <div style={{ display: 'flex', gap: 6 }}>
          {urgent > 0 && <Tag tone="stop">{urgent} urgent</Tag>}
          {warnings > 0 && <Tag tone="hold">{warnings} warning{warnings > 1 ? 's' : ''}</Tag>}
        </div>
      </CardHead>
      <CardBody>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {items.map((item, i) => {
            const Icon = RISK_ICONS[item.type] || AlertTriangle;
            // The alert's type decides the page; the server's own link is
            // often an address this portal does not have. With nowhere to
            // go, the row is information, not a link back to this page.
            const to = alertPage(item);
            const Row = to ? Link : 'div';
            return (
              <Row key={i} {...(to ? { to } : {})} data-testid={`at-risk-${item.type}`}
                style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 10px',
                  borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', textDecoration: 'none' }}>
                <div style={{
                  width: 26, height: 26, borderRadius: 'var(--r2)',
                  display: 'grid', placeItems: 'center', flex: 'none',
                  background: item.severity === 'urgent' ? 'var(--stop-bg)' : 'var(--hold-bg)',
                }}>
                  <Icon size={13} strokeWidth={1.75}
                    color={item.severity === 'urgent' ? 'var(--stop)' : 'var(--hold)'} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.title}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.subtitle}</div>
                </div>
                {to && <ArrowRight size={13} color="var(--text-3)" />}
              </Row>
            );
          })}
        </div>
      </CardBody>
    </Card>
  );
}

// ── Saying what happened ────────────────────────────────────────────────────
const slug = (text) => String(text || 'feed').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// The order and trip feeds are found from the caller's own identity, so an
// admin looking in is refused them. Showing zeros or "No orders yet" would be
// fake empty success: say what actually happens.
function OwnerOnlyNotice({ label }) {
  return (
    <div data-testid={`admin-owner-only-${slug(label)}`}
      style={{ padding: '10px 14px', borderRadius: 'var(--r3)', border: '1px solid color-mix(in oklch, var(--hold) 35%, transparent)', background: 'color-mix(in oklch, var(--hold) 6%, transparent)', fontSize: 12, color: 'var(--text-2)' }}>
      <strong style={{ color: 'var(--text)' }}>{label}:</strong> owner-only data feed. The server
      finds it from the business's own people and refuses it in admin view — this is a
      refusal, not an empty business.
    </div>
  );
}

// A feed that did not load is said not to have loaded. Zeros in its place
// would read as "nothing happened", which is a different statement and
// usually a false one.
function FeedFailed({ what }) {
  return (
    <div data-testid={`feed-failed-${slug(what)}`} role="status"
      style={{ padding: '10px 14px', borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 12, color: 'var(--text-2)' }}>
      <strong style={{ color: 'var(--text)' }}>{what}</strong> could not be loaded just now. Refresh to try again.
    </div>
  );
}

// A refusal whose error was not handed on is taken to be about a right.
const REFUSED = { statusCode: 403 };

// The server refused: say why (src/lib/refusal.js). A business not verified
// yet points to verification; a missing right is named.
function FeedRefused({ what, right, error }) {
  const refusal = refusalWords(error ?? REFUSED, { right });
  const box = { padding: '10px 14px', borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 12, color: 'var(--text-2)' };
  if (refusal.kind !== 'right') {
    return (
      <div data-testid={`feed-${refusal.kind}-${slug(what)}`} role="status" style={box}>
        <strong style={{ color: 'var(--text)' }}>{what}</strong> are not shown: {refusal.title.charAt(0).toLowerCase()}{refusal.title.slice(1)}{' '}
        {refusal.body}
        {refusal.to && <> <Link to={refusal.to} style={{ color: 'var(--accent-ink)' }}>Open verification</Link></>}
      </div>
    );
  }
  return (
    <div data-testid={`feed-refused-${slug(what)}`} role="status" style={box}>
      <strong style={{ color: 'var(--text)' }}>{what}</strong> are not open to you. They need the {rightsText(right)} right;
      the owner can add it in Settings, under Team Access.
    </div>
  );
}

/** A feed's whole section when it is not ready: refused or failed, else nothing. */
function NotReady({ feed, what, right }) {
  if (feed.state === 'refused') return <div style={{ marginBottom: 16 }}><FeedRefused what={what} right={right} error={feed.error} /></div>;
  if (feed.state === 'failed') return <div style={{ marginBottom: 16 }}><FeedFailed what={what} /></div>;
  return null;
}

// The home page's stat tiles, drawn as the kit's tile. A figure marked 'down'
// is one to look at. `state` is the feed's: a refused figure says why (the
// business not verified, or the right it needs) and shows no number; a failed
// one says so.
function KpiCard({ label, value, hint, deltaTone, icon, state = 'ready', right, error, testId }) {
  if (state === 'refused') {
    return <StatCard label={label} value="—" hint={refusalWords(error ?? REFUSED, { right }).line} icon={icon} testId={testId} />;
  }
  return (
    <StatCard
      label={label}
      value={value}
      hint={hint}
      tone={deltaTone === 'down' ? 'hold' : 'neutral'}
      icon={icon}
      loading={state === 'loading'}
      failed={state === 'failed'}
      testId={testId}
    />
  );
}

const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12, marginBottom: 16 });
const title = { fontSize: 13, fontWeight: 600, color: 'var(--text)' };
const muted = { fontSize: 11, color: 'var(--text-3)' };

// ── Main Dashboard ──────────────────────────────────────────────────────────
export default function Dashboard() {
  const { isAdminView, bizProfile } = useAuth();
  const typeConfig = getTypeConfig(bizProfile?.business_type);

  // ── Who is looking, and what they may be shown ─────────────────────────
  // The owner sees every figure. Staff are asked a figure only with the right
  // the server checks for it: asking anyway gets a refusal, and a refusal drawn
  // as "0" tells them something false about the business. When the rights
  // themselves could not be fetched they are unknown, not refused, so the page
  // asks and each section says so if the server declines. An admin looking in
  // holds every right here; only the feeds found from the caller's own
  // identity (orders, trips) are refused to them.
  const { hasPermission, isOwner, status: rightsStatus } = usePermission();
  const may = (keys) => isOwner || rightsStatus === 'unavailable' || hasPermission(keys);
  const isTheOwner = isOwner && !isAdminView;
  // The business's money: the ledger and revenue. GET /finance/dashboard is
  // requirePermission('finance.view'), which answers an admin scoped to the
  // business too (businessOSFinanceRoutes.js:81), so admin view shows it.
  const canSeeMoney = isOwner || hasPermission('finance.view');
  const canSeeOrders = !isAdminView && may(ORDER_READ);
  const canSeeInvoices = may('invoices.view');
  const canSeeTrips = !isAdminView && may(['transit.trips.view', 'transit.trips.manage']);
  // The reservation row is for the kinds of business that take bookings.
  const takesBookings = ['RESTAURANT', 'HOTEL', 'SERVICES'].includes(typeConfig.type) && typeConfig.navItems.includes('reservations');
  const canSeeReservations = takesBookings && may(RESERVATION_COUNTS);
  // The check-in count is of reservations checked in (not transit passengers).
  const canSeeCheckIns = canSeeReservations && typeConfig.navItems.includes('checkin');
  const canSeeReviews = may(REVIEW_COUNTS);
  const canSeeTeam = may('analytics.view');
  const canSeeAlerts = may('analytics.view');

  // ── What the server is asked ─────────────────────────────────────────────
  const statsQ = useQuery({ queryKey: ['biz-stats'], queryFn: () => ordersApi.stats(), refetchInterval: 60_000, enabled: canSeeOrders });
  const recentQ = useQuery({ queryKey: ['recent-orders'], queryFn: () => ordersApi.list({ limit: 5 }), refetchInterval: 30_000, enabled: canSeeOrders });
  const latestQ = useQuery({ queryKey: ['dashboard-analytics-orders'], queryFn: () => ordersApi.list({ limit: 50 }), refetchInterval: 60_000, enabled: canSeeOrders });
  // The counts are read raw here (homeFigures.js), so an answer in a shape the
  // page does not know is a failure, not a row of zeros.
  const invoiceQ = useQuery({ queryKey: ['home-figures', 'invoices'], queryFn: () => request('/api/business-os/invoices/stats'), refetchInterval: 60_000, enabled: canSeeInvoices });
  const reservationQ = useQuery({ queryKey: ['home-figures', 'reservations'], queryFn: () => request('/api/business/reservations/stats'), enabled: canSeeReservations });
  const checkInQ = useQuery({ queryKey: ['home-figures', 'check-ins'], queryFn: () => request('/api/business/checkin/stats'), enabled: canSeeCheckIns });
  const reviewQ = useQuery({ queryKey: ['home-figures', 'reviews'], queryFn: () => request('/api/business/reviews/stats'), enabled: canSeeReviews });
  const teamQ = useQuery({ queryKey: ['home-figures', 'team'], queryFn: () => request('/api/business-os/dashboard/employee-stats'), refetchInterval: 60_000, enabled: canSeeTeam });
  const tripsQ = useQuery({
    // The same key as the "today" strip's departures, so the trips are asked for once.
    queryKey: ['home-today', 'trips'], queryFn: () => askUpcomingTrips(transitApi.list),
    enabled: canSeeTrips && typeConfig.type === 'TRANSIT',
  });

  // ── Money (the first card) ──────────────────────────────────────────────
  // Asked for only when this person may see the business's money: the
  // server refuses it otherwise, and a refusal is not shown as zeros.
  const { data: moneyData, isLoading: moneyLoading, isError: moneyError } = useQuery({
    queryKey: ['home-money'],
    queryFn: () => financeApi.getDashboard({ days: 30 }),
    enabled: canSeeMoney, refetchInterval: 60_000, retry: 1,
  });
  const { data: escrowData } = useQuery({
    queryKey: ['home-escrow-held'],
    queryFn: () => financeApi.getEscrowHeld(),
    enabled: canSeeMoney, refetchInterval: 60_000, retry: false,
  });
  const money = useMemo(() => readMoney(moneyData, escrowData), [moneyData, escrowData]);
  // An answer with no revenue figure in it is a failure to read, not "$0 earned".
  const moneyFailed = moneyError || (moneyData !== undefined && toNumber((moneyData?.data ?? moneyData)?.revenue) === null);

  // ── The feeds, each loading / refused / failed / ready ──────────────────
  const orders = feedOf(statsQ, readStats, canSeeOrders);
  const recent = feedOf(recentQ, ordersOf, canSeeOrders);
  const funnel = feedOf(latestQ, funnelOf, canSeeOrders);
  const invoices = feedOf(invoiceQ, invoiceFigures, canSeeInvoices);
  const reservations = feedOf(reservationQ, reservationFigures, canSeeReservations);
  const checkIns = feedOf(checkInQ, checkInFigures, canSeeCheckIns);
  const reviews = feedOf(reviewQ, reviewFigures, canSeeReviews);
  const team = feedOf(teamQ, teamFigures, canSeeTeam);
  const trips = feedOf(tripsQ, (a) => (Array.isArray(a?.trips) ? a.trips : null), canSeeTrips && typeConfig.type === 'TRANSIT');
  const tripsCapped = Boolean(tripsQ.data?.capped);

  const stats = orders.data;
  const revenue = useMemo(() => (stats ? revenueTiles(stats) : null), [stats]);
  const daily = useMemo(() => (stats ? revenueByDay(stats) : null), [stats]);
  const kybMeta = KYB_STATUS_META[bizProfile?.kybStatus || 'UNVERIFIED'];
  const needsKyb = bizProfile?.kybStatus !== 'VERIFIED';

  // ── Jump to: this person's places, by business type and by right ───────
  const tiles = tilesFor(typeConfig.type, hasPermission, isTheOwner);
  const heroActions = [
    // Not the till: the server refuses every new till sale today, so the
    // card does not lead with a payment that cannot be taken. Where there
    // is a counter (table tabs, closed with cash or paid in the app), that
    // is the first thing to do.
    ['RESTAURANT', 'HOTEL'].includes(typeConfig.type) && (isOwner || hasPermission('restaurant.dinein.manage')) && { to: '/dine-in', label: 'Open the counter' },
    isOwner && { to: '/invoices', label: 'Send an invoice' },
    canSeeMoney && { to: '/finance', label: 'Money' },
    !canSeeMoney && (isOwner || hasPermission(ORDER_READ)) && { to: '/orders', label: 'Orders' },
  ].filter(Boolean);
  // Someone on the team whose rights are known and open nothing on this page.
  const nothingOpen = !isOwner && !isAdminView && rightsStatus === 'resolved'
    && tiles.length === 0 && heroActions.length === 0
    && !canSeeOrders && !canSeeInvoices && !canSeeTrips && !canSeeTeam && !canSeeReservations && !canSeeReviews;

  const tripList = trips.data || [];
  const funnelMax = Math.max(funnel.data?.stages[0]?.count || 0, 1);

  return (
    <div>
      <PageHead title={bizProfile?.businessName || bizProfile?.business_name || 'Home'}
        lede={typeConfig.label}
        actions={(isAdminView || canSeeOrders) && (
          <Link to="/orders">
            <Button variant="ghost" size="sm" icon={ArrowRight}>View all orders</Button>
          </Link>
        )}
      />

      {/* KYB banner (owner call-to-action; KYB is owner-only) */}
      {needsKyb && isTheOwner && (
        <Link to="/kyb" style={{ display: 'block', marginBottom: 16, textDecoration: 'none' }}>
          <Card>
            <CardBody>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '4px 0' }}>
                <div style={{ width: 28, height: 28, borderRadius: 'var(--r2)', background: 'var(--hold-bg)', display: 'grid', placeItems: 'center', flex: 'none' }}>
                  <FileCheck size={14} strokeWidth={1.75} color="var(--hold)" />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={title}>
                    {bizProfile?.kybStatus === 'UNVERIFIED' && 'Complete your business verification'}
                    {bizProfile?.kybStatus === 'PENDING' && 'Verification is under review'}
                    {bizProfile?.kybStatus === 'REJECTED' && 'Verification rejected — resubmit'}
                  </div>
                  <div style={{ ...muted, marginTop: 2 }}>
                    {bizProfile?.kybStatus === 'UNVERIFIED' && 'Upload documents to receive orders publicly.'}
                    {bizProfile?.kybStatus === 'PENDING' && 'Usually takes 24–48 hours.'}
                    {bizProfile?.kybStatus === 'REJECTED' && 'Review feedback and upload corrected documents.'}
                  </div>
                </div>
                <Tag tone={bizProfile?.kybStatus === 'REJECTED' ? 'stop' : 'hold'}>
                  {kybMeta?.label || bizProfile?.kybStatus}
                </Tag>
              </div>
            </CardBody>
          </Card>
        </Link>
      )}

      {/* Money first, and beside it what needs someone today */}
      {/* Flex, not a grid with a spanning cell: once the two wrap (a phone),
          a span would leave the second card a gap narrower than the first. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 16, alignItems: 'stretch' }}>
        <div style={{ flex: '2 1 420px', minWidth: 0 }}>
          <MoneyHero
            view={canSeeMoney ? 'figures' : 'staff'}
            loading={moneyLoading}
            failed={moneyFailed}
            money={money}
            // Unknown until the invoice count has really arrived: null draws
            // no figure, where 0 would claim every invoice is paid.
            unpaidInvoices={invoices.state === 'ready' ? invoices.data.sent : null}
            actions={isAdminView ? [] : heroActions}
            businessName={bizProfile?.businessName || bizProfile?.business_name}
            nothingOpen={nothingOpen}
          />
        </div>
        {canSeeAlerts && <div style={{ flex: '1 1 280px', minWidth: 0 }}><AtRiskWidget /></div>}
      </div>

      {/* Today, by the kind of business. Not in admin view: several of its
          feeds are found from the business's own people. */}
      {!isAdminView && <TodayStrip type={typeConfig.type} may={may} />}

      {/* Jump to */}
      {!isAdminView && tiles.length > 0 && (
        <div style={{ marginBottom: 16 }}><ActionTiles tiles={tiles} /></div>
      )}

      {/* Orders */}
      {isAdminView && <div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Order KPIs" /></div>}
      <NotReady feed={orders} what="Order figures" right={ORDER_READ} />
      {(orders.state === 'loading' || orders.state === 'ready') && (
        <m.div data-tour="dashboard-kpis" data-testid="home-order-kpis" variants={ContainerV} initial="hidden" animate="visible" style={grid(140)}>
          <m.div variants={ItemV}><KpiCard label="Total orders" value={fmtCount(stats?.totalOrders)} hint="All time" icon={ShoppingBag} state={orders.state} /></m.div>
          {/* Revenue per currency, from completed orders: cedis and USDC are never added. */}
          {canSeeMoney && (revenue
            ? revenue.map((t) => (
              <m.div key={t.key} variants={ItemV}><KpiCard label={t.label} value={t.value} hint={t.hint} icon={TrendingUp} testId={`home-revenue-${t.key}`} /></m.div>
            ))
            : <m.div variants={ItemV}><KpiCard label="Revenue" icon={TrendingUp} state={orders.state === 'loading' ? 'loading' : 'failed'} testId="home-revenue-failed" /></m.div>)}
          <m.div variants={ItemV}><KpiCard label="Pending" value={fmtCount(stats?.pendingOrders)} hint="Awaiting payment, hand-over or the buyer" icon={Clock} state={orders.state} /></m.div>
          <m.div variants={ItemV}><KpiCard label="Completed" value={fmtCount(stats?.completedOrders)} hint="All time" icon={CheckCircle2} state={orders.state} /></m.div>
        </m.div>
      )}

      {/* Trips (transit) */}
      {typeConfig.type === 'TRANSIT' && isAdminView && (<div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Trip KPIs" /></div>)}
      {typeConfig.type === 'TRANSIT' && <NotReady feed={trips} what="Trip figures" right={['transit.trips.view', 'transit.trips.manage']} />}
      {typeConfig.type === 'TRANSIT' && (trips.state === 'loading' || trips.state === 'ready') && (
        <div data-testid="home-trip-kpis" style={grid(140)}>
          {/* Both from the scheduled and boarding trips, asked by status. A full
              answer from the server (100 trips) may not be all of them: the
              figure is then "at least" and says so, never shown as exact. */}
          <KpiCard label="Active Trips" testId="home-active-trips"
            value={countText(tripList.length, tripsCapped)}
            hint={tripsCapped ? 'Scheduled + boarding · at least: the server sent 100' : 'Scheduled + boarding'} icon={Bus} state={trips.state} />
          <KpiCard label="Seats taken" testId="home-seats-taken"
            value={`${tripsCapped ? 'At least ' : ''}${fmtCount(tripList.reduce((s, t) => s + (Number(t._count?.seats) || 0), 0))}`}
            hint="On scheduled and boarding trips" icon={Users} state={trips.state} />
          {/* No revenue card here: seats times the base fare is not what was paid (seat tiers, discounts).
              No check-in card either: the check-in count is of reservations, not of passengers. */}
        </div>
      )}

      {/* Reservations and check-ins */}
      {canSeeReservations && <NotReady feed={reservations} what="Reservation figures" right={RESERVATION_COUNTS} />}
      {canSeeReservations && (reservations.state === 'loading' || reservations.state === 'ready') && (
        <div data-testid="home-reservation-kpis" style={grid(140)}>
          <KpiCard label="Reservations" value={fmtCount(reservations.data?.total)} hint="All bookings" icon={CalendarCheck} state={reservations.state} />
          <KpiCard label="Pending" value={fmtCount(reservations.data?.pending)} hint="Awaiting confirmation" icon={Clock} state={reservations.state} />
          {canSeeCheckIns && (
            <KpiCard label="Checked In" value={fmtCount(checkIns.data?.today)} hint={checkIns.data ? `Today · ${fmtCount(checkIns.data.week)} in 7 days` : 'Today'}
              icon={QrCode} state={checkIns.state} right={RESERVATION_COUNTS} error={checkIns.error} testId="home-check-ins" />
          )}
          <KpiCard label="No-shows" value={fmtCount(reservations.data?.noShows)} hint="Did not come"
            deltaTone={reservations.data?.noShows > 0 ? 'down' : undefined} icon={AlertTriangle} state={reservations.state} />
        </div>
      )}

      {/* Invoices */}
      <NotReady feed={invoices} what="Invoice figures" right="invoices.view" />
      {(invoices.state === 'loading' || invoices.state === 'ready') && (
        <div data-testid="home-invoice-kpis" style={grid(160)}>
          <KpiCard label="Invoices sent" value={fmtCount(invoices.data?.sent)} hint="Awaiting payment" icon={Receipt} state={invoices.state} />
          <KpiCard label="Invoices paid" value={fmtCount(invoices.data?.paid)} hint="Settled" icon={CheckCircle2} state={invoices.state} />
          {/* The server sums billTotalUsdc: a cedi invoice adds nothing to it, so it is USDC only and says so. */}
          {canSeeMoney && (
            <KpiCard label="Paid invoices in USDC" value={fmtDollar(invoices.data?.paidUsdc)} hint="Cedi invoices are not in this figure"
              icon={DollarSign} testId="home-invoice-usdc"
              state={invoices.state === 'ready' && invoices.data.paidUsdc === null ? 'failed' : invoices.state} />
          )}
        </div>
      )}

      {/* Revenue by day, one chart per currency */}
      {canSeeMoney && orders.state === 'ready' && <RevenueByDay daily={daily} />}

      {/* Order funnel */}
      {isAdminView && <div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Order funnel" /></div>}
      {canSeeOrders && (
        <div style={{ marginBottom: 16 }}>
          <Card data-testid="home-funnel">
            <CardHead>
              <span style={title}>Order funnel</span>
              {funnel.state === 'ready' && funnel.data.shown > 0 && (
                <span style={muted} data-testid="home-funnel-scope">
                  {funnel.data.of !== null && funnel.data.of > funnel.data.shown
                    ? `The latest ${fmtCount(funnel.data.shown)} of ${fmtCount(funnel.data.of)} orders`
                    : `All ${fmtCount(funnel.data.shown)} orders`}
                </span>
              )}
            </CardHead>
            <CardBody>
              {funnel.state === 'loading' ? <Skel h={120} />
                : funnel.state === 'refused' ? <FeedRefused what="Orders" right={ORDER_READ} error={funnel.error} />
                  : funnel.state === 'failed' ? <FeedFailed what="Order funnel" />
                    : funnel.data.shown === 0 ? <Empty title="No orders yet" body="Orders will appear here once customers start buying." />
                      : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {funnel.data.stages.map((stage) => (
                            <div key={stage.label}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                                <span style={{ color: 'var(--text-2)' }}>{stage.label}</span>
                                <span className="i-num" style={{ color: 'var(--text)' }}>{fmtCount(stage.count)}</span>
                              </div>
                              <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-sunk)', overflow: 'hidden' }}>
                                <div style={{
                                  height: '100%', borderRadius: 3,
                                  width: `${(stage.count / funnelMax) * 100}%`,
                                  background: 'var(--accent)',
                                  transition: 'width 0.5s var(--e-io)',
                                }} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
            </CardBody>
          </Card>
        </div>
      )}

      {/* Recent orders + rating */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
        {(isAdminView || canSeeOrders) && (
        <Card data-testid="home-recent-orders">
          <CardHead>
            <span style={title}>Recent orders</span>
            <Link to="/orders"><Button variant="ghost" size="xs" icon={ArrowRight}>All</Button></Link>
          </CardHead>
          <CardBody>
            {isAdminView ? <OwnerOnlyNotice label="Recent orders" />
              : recent.state === 'loading' ? <Skel h={120} />
                : recent.state === 'refused' ? <FeedRefused what="Orders" right={ORDER_READ} error={recent.error} />
                  : recent.state === 'failed' ? <FeedFailed what="Recent orders" />
                    : recent.data.length === 0 ? (
                      <Empty title="No orders yet" body="Orders will appear here once customers start buying." />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {recent.data.map((o) => <RecentOrder key={o.id} order={o} />)}
                      </div>
                    )}
          </CardBody>
        </Card>
        )}

        {canSeeReviews && (
        <Card data-testid="home-rating">
          <CardHead><span style={title}>Customer rating</span></CardHead>
          <CardBody>
            {reviews.state === 'loading' ? <Skel h={56} />
              : reviews.state === 'refused' ? <FeedRefused what="Review figures" right={REVIEW_COUNTS} error={reviews.error} />
                : reviews.state === 'failed' ? <FeedFailed what="Review figures" />
                  : reviews.data.total === 0 ? (
                    <Empty title="No reviews yet" body="A customer's rating appears here once they leave one." />
                  ) : (<>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                      <span className="i-num i-num--metric">{reviews.data.average.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>
                      <div style={{ display: 'flex' }}>
                        {[1, 2, 3, 4, 5].map(s => (
                          <Star key={s} size={14}
                            fill={s <= Math.round(reviews.data.average) ? 'var(--accent)' : 'none'}
                            color={s <= Math.round(reviews.data.average) ? 'var(--accent-ink)' : 'var(--line-firm)'} />
                        ))}
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8 }}>{fmtCount(reviews.data.total)} review{reviews.data.total === 1 ? '' : 's'}</div>
                  </>)}
          </CardBody>
        </Card>
        )}
      </div>

      {/* Team */}
      {canSeeTeam && (<>
        <div className="i-eyebrow" style={{ margin: '20px 0 8px' }}>Team</div>
        <NotReady feed={team} what="Team figures" right="analytics.view" />
        {(team.state === 'loading' || team.state === 'ready') && (
          <m.div data-testid="home-team-kpis" variants={ContainerV} initial="hidden" animate="visible" style={grid(140)}>
            <m.div variants={ItemV}>
              <KpiCard label="Working here" value={fmtCount(team.data?.employees)} state={team.state}
                hint="Active employees" icon={Users} />
            </m.div>
            <m.div variants={ItemV}>
              <KpiCard label="On duty now" value={fmtCount(team.data?.onDuty)} state={team.state}
                hint={team.data?.onDuty > 0 ? 'Clocked in to a shift right now' : 'No one is clocked in right now'} icon={Clock} />
            </m.div>
            <m.div variants={ItemV}>
              <KpiCard label="Time off requests" value={fmtCount(team.data?.timeOffWaiting)} state={team.state}
                hint={team.data?.timeOffWaiting > 0 ? 'Waiting for an answer' : 'None waiting'}
                deltaTone={team.data?.timeOffWaiting > 0 ? 'down' : undefined} icon={CalendarCheck} />
            </m.div>
            <m.div variants={ItemV}>
              <KpiCard label="Payroll paid this month (USDC)" value={fmtDollar(team.data?.paidThisMonth)} state={team.state}
                hint="Net pay of payroll runs paid out this month" icon={DollarSign} />
            </m.div>
          </m.div>
        )}
      </>)}
    </div>
  );
}

// ── One recent order: what the server sends for it ──────────────────────────
function RecentOrder({ order }) {
  const status = statusOf(order.status);
  const what = order.title || order.product?.name || 'Order';
  const who = buyerOf(order);
  return (
    <Link to={`/orders/${order.id}`} data-testid={`recent-order-${order.id}`}
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        padding: '8px 10px', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', textDecoration: 'none' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{what}</div>
        <div style={{ ...muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {[order.orderRef, who].filter(Boolean).join(' · ') || 'No reference'}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flex: 'none' }}>
        <span className="i-num" style={{ fontSize: 12, color: 'var(--text)' }} data-testid={`recent-order-${order.id}-money`}>{showMoney(orderMoney(order))}</span>
        <Tag tone={status.tone}>{status.label}</Tag>
      </div>
    </Link>
  );
}

// ── Revenue by day: one chart per currency ──────────────────────────────────
const CURRENCY = {
  GHS: { title: 'Revenue in cedis', show: fmtCedi, axis: (v) => `GH₵${compact(v)}`, stroke: 'var(--accent-ink)', fill: 'var(--accent)' },
  USDC: { title: 'Revenue in USDC', show: fmtDollar, axis: (v) => `$${compact(v)}`, stroke: 'var(--cool)', fill: 'var(--cool)' },
};
const compact = (v) => Number(v).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function RevenueByDay({ daily }) {
  return (
    <Card data-tour="dashboard-revenue" data-testid="home-revenue-by-day" style={{ marginBottom: 16 }}>
      <CardHead>
        <span style={title}>Revenue · last 30 days</span>
        <span style={muted}>Completed orders, by the day they were placed</span>
      </CardHead>
      <CardBody>
        {!daily ? (
          <Failed inline title="The revenue by day could not be read just now." testId="home-revenue-by-day-failed" />
        ) : daily.currencies.length === 0 ? (
          <Empty title="No completed orders in the last 30 days" body="Revenue appears here, in the currency each order was paid in, once orders are completed." />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {daily.currencies.map((currency) => {
              const c = CURRENCY[currency];
              return (
                <div key={currency} data-testid={`home-revenue-by-day-${currency}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-2)' }}>{c.title}</span>
                    <span className="i-num" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{c.show(daily.totals[currency])}</span>
                  </div>
                  <div style={{ height: 160 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      {/* No negative left margin: it pushed half the axis out of view. */}
                      <AreaChart data={daily.days} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                        <defs>
                          <linearGradient id={`revGrad-${currency}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={c.fill} stopOpacity={0.2} />
                            <stop offset="100%" stopColor={c.fill} stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <XAxis dataKey="label" tick={{ fill: 'var(--text-3)', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: 'var(--text-3)', fontSize: 11 }} axisLine={false} tickLine={false} width={52} tickFormatter={c.axis} />
                        <Tooltip formatter={(value) => [c.show(value), c.title]}
                          contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line-firm)', borderRadius: 'var(--r3)', fontSize: 12 }} />
                        <Area type="monotone" dataKey={currency} stroke={c.stroke} strokeWidth={2} fill={`url(#revGrad-${currency})`} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
