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
import { useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ShoppingBag, TrendingUp, Clock, CheckCircle2, AlertTriangle,
  ChevronRight, Package, FileCheck, Receipt, DollarSign, Bus,
  Users, CalendarCheck, QrCode, Star, Utensils, Hotel, Lock, ShieldAlert,
} from 'lucide-react';

import { orders as ordersApi, request } from '@/lib/api';
import { transit as transitApi, financeApi } from '@/lib/marketplaceApi';
import { askUpcomingTrips, countText } from '@/lib/todayFeeds';
import { useAuth } from '@/lib/AuthContext';
import { KYB_STATUS_META } from '@/lib/utils';
import { getTypeConfig } from '@/lib/businessTypes';
import { fmtCedi, fmtCount, fmtDollar, orderMoney, showMoney, toNumber } from '@/lib/commerceMoney';
import { ORDER_READ, buyerOf, readStats, revenueTiles, statusOf } from '@/lib/ordersModel';

import { Card, CardHead, CardBody, Tag, Skel, Empty, Failed, PageHead, StatCard } from '@/components/instrument';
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

  // Every state is the same card, so the column beside the money card keeps
  // its shape while the list loads, fails or comes back empty.
  const shell = (children, end) => (
    <Card style={{ flex: 1, minWidth: 0 }}>
      <CardHead><span>Needs attention</span>{end}</CardHead>
      {children}
    </Card>
  );

  if (isLoading) return shell(
    <CardBody><div style={{ display: 'grid', gap: 12 }}><Skel h={44} /><Skel h={44} /><Skel h={44} /></div></CardBody>,
  );
  const refusal = isError ? refusalWords(error, { right: 'analytics.view' }) : null;
  if (refusal) return shell(
    <div data-testid={refusal.kind === 'right' ? 'at-risk-refused' : `at-risk-${refusal.kind}`} role="status">
      <Empty icon={Lock}
        title={refusal.kind === 'right' ? 'What needs attention is not open to you' : refusal.title}
        body={refusal.body}
        action={refusal.to && <Link to={refusal.to} className="i-link">Open verification</Link>} />
    </div>,
  );
  // Not having an answer is not the same as having nothing to do: "All clear"
  // is said only when the server said so.
  if (isError || !items) return shell(
    <Failed testId="at-risk-failed" title="Could not check what needs attention"
      body="This list did not load just now. Refresh to try again." />,
  );
  if (!items.length) return shell(
    <Empty icon={CheckCircle2} title="All clear" body="No urgent items need your attention." />,
  );

  const urgent = items.filter(i => i.severity === 'urgent').length;
  const warnings = items.length - urgent;

  return shell(
    <CardBody>
      <div className="i-rows">
        {items.map((item, i) => {
          const Icon = RISK_ICONS[item.type] || AlertTriangle;
          const isUrgent = item.severity === 'urgent';
          // The alert's type decides the page; the server's own link is
          // often an address this portal does not have. With nowhere to
          // go, the row is information, not a link back to this page.
          const to = alertPage(item);
          const Row = to ? Link : 'div';
          return (
            <Row key={i} {...(to ? { to } : {})} data-testid={`at-risk-${item.type}`} className="i-row"
              style={{ justifyContent: 'flex-start', textDecoration: 'none', color: 'inherit' }}>
              <span aria-hidden style={{
                width: 32, height: 32, borderRadius: 'var(--r2)', flex: 'none',
                display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)',
              }}>
                <Icon size={16} strokeWidth={1.75} />
              </span>
              <div className="i-row__main">
                <div className="i-row__title">{item.title}</div>
                {item.subtitle && <div className="i-row__meta">{item.subtitle}</div>}
              </div>
              <div className="i-row__end">
                <Tag tone={isUrgent ? 'stop' : 'hold'}>{isUrgent ? 'Urgent' : 'Warning'}</Tag>
                {to && <ChevronRight size={16} strokeWidth={1.75} color="var(--text-3)" aria-hidden />}
              </div>
            </Row>
          );
        })}
      </div>
    </CardBody>,
    <div style={{ display: 'flex', gap: 6 }}>
      {urgent > 0 && <Tag tone="stop">{urgent} urgent</Tag>}
      {warnings > 0 && <Tag tone="hold">{warnings} warning{warnings > 1 ? 's' : ''}</Tag>}
    </div>,
  );
}

// ── Saying what happened ────────────────────────────────────────────────────
const slug = (text) => String(text || 'feed').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// A label or a server value ("Under Review", "PENDING") in sentence case.
const sentence = (text) => {
  if (!text) return text;
  const words = String(text).replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// The order and trip feeds are found from the caller's own identity, so an
// admin looking in is refused them. Showing zeros or "No orders yet" would be
// fake empty success: say what actually happens.
function OwnerOnlyNotice({ label }) {
  return (
    <div data-testid={`admin-owner-only-${slug(label)}`} className="i-banner">
      <ShieldAlert size={18} strokeWidth={1.75} color="var(--hold)" aria-hidden />
      <div className="i-banner__body">
        <div className="i-banner__title">{label}: owner-only data feed</div>
        <div>
          The server finds it from the business's own people and refuses it in admin view — this is a
          refusal, not an empty business.
        </div>
      </div>
    </div>
  );
}

// A feed that did not load is said not to have loaded. Zeros in its place
// would read as "nothing happened", which is a different statement and
// usually a false one.
function FeedFailed({ what }) {
  return (
    <Failed inline testId={`feed-failed-${slug(what)}`}
      title={<><span className="i-strong">{what}</span> could not be loaded just now. Refresh to try again.</>} />
  );
}

// A refusal whose error was not handed on is taken to be about a right.
const REFUSED = { statusCode: 403 };

// The server refused: say why (src/lib/refusal.js). A business not verified
// yet points to verification; a missing right is named.
function FeedRefused({ what, right, error }) {
  const refusal = refusalWords(error ?? REFUSED, { right });
  if (refusal.kind !== 'right') {
    return (
      <div data-testid={`feed-${refusal.kind}-${slug(what)}`} role="status" className="i-banner">
        <Lock size={18} strokeWidth={1.75} color="var(--text-3)" aria-hidden />
        <div className="i-banner__body">
          <div className="i-banner__title">{what} are not shown</div>
          <div>
            {refusal.title} {refusal.body}
            {refusal.to && <> <Link to={refusal.to} className="i-link">Open verification</Link></>}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div data-testid={`feed-refused-${slug(what)}`} role="status" className="i-banner">
      <Lock size={18} strokeWidth={1.75} color="var(--text-3)" aria-hidden />
      <div className="i-banner__body">
        <div className="i-banner__title">{what} are not open to you</div>
        <div>They need the {rightsText(right)} right; the owner can add it in Settings, under Team Access.</div>
      </div>
    </div>
  );
}

/** A feed's whole section when it is not ready: refused or failed, else nothing. */
function NotReady({ feed, what, right }) {
  if (feed.state === 'refused') return <FeedRefused what={what} right={right} error={feed.error} />;
  if (feed.state === 'failed') return <FeedFailed what={what} />;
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
          <Link to="/orders" className="i-btn i-btn--sm">View all orders</Link>
        )}
      />

      <div className="i-stack">
      {/* KYB banner (owner call-to-action; KYB is owner-only) */}
      {needsKyb && isTheOwner && (
        <Link to="/kyb" className="i-banner" style={{ alignItems: 'center', textDecoration: 'none' }}>
          <FileCheck size={18} strokeWidth={1.75} color="var(--hold)" aria-hidden style={{ marginTop: 0 }} />
          <div className="i-banner__body">
            <div className="i-banner__title">
              {bizProfile?.kybStatus === 'UNVERIFIED' && 'Complete your business verification'}
              {bizProfile?.kybStatus === 'PENDING' && 'Verification is under review'}
              {bizProfile?.kybStatus === 'REJECTED' && 'Verification rejected — resubmit'}
            </div>
            <div className="i-small">
              {bizProfile?.kybStatus === 'UNVERIFIED' && 'Upload documents to receive orders publicly.'}
              {bizProfile?.kybStatus === 'PENDING' && 'Usually takes 24–48 hours.'}
              {bizProfile?.kybStatus === 'REJECTED' && 'Review feedback and upload corrected documents.'}
            </div>
          </div>
          <Tag tone={bizProfile?.kybStatus === 'REJECTED' ? 'stop' : 'hold'}>
            {sentence(kybMeta?.label || bizProfile?.kybStatus)}
          </Tag>
          <ChevronRight size={16} strokeWidth={1.75} color="var(--text-3)" aria-hidden style={{ marginTop: 0 }} />
        </Link>
      )}

      {/* Money first, and beside it what needs someone today */}
      {/* Flex, not a grid with a spanning cell: once the two wrap (a phone),
          a span would leave the second card a gap narrower than the first. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'stretch' }}>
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
        {canSeeAlerts && <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column' }}><AtRiskWidget /></div>}
      </div>

      {/* Today, by the kind of business. Not in admin view: several of its
          feeds are found from the business's own people. */}
      {!isAdminView && <TodayStrip type={typeConfig.type} may={may} />}

      {/* Jump to */}
      {!isAdminView && tiles.length > 0 && <ActionTiles tiles={tiles} />}

      {/* Orders */}
      {isAdminView && <OwnerOnlyNotice label="Order KPIs" />}
      <NotReady feed={orders} what="Order figures" right={ORDER_READ} />
      {(orders.state === 'loading' || orders.state === 'ready') && (
        <div data-tour="dashboard-kpis" data-testid="home-order-kpis" className="i-stat-row">
          <KpiCard label="Total orders" value={fmtCount(stats?.totalOrders)} hint="All time" icon={ShoppingBag} state={orders.state} />
          {/* Revenue per currency, from completed orders: cedis and USDC are never added. */}
          {canSeeMoney && (revenue
            ? revenue.map((t) => (
              <KpiCard key={t.key} label={t.label} value={t.value} hint={t.hint} icon={TrendingUp} testId={`home-revenue-${t.key}`} />
            ))
            : <KpiCard label="Revenue" icon={TrendingUp} state={orders.state === 'loading' ? 'loading' : 'failed'} testId="home-revenue-failed" />)}
          <KpiCard label="Pending" value={fmtCount(stats?.pendingOrders)} hint="Awaiting payment, hand-over or the buyer" icon={Clock} state={orders.state} />
          <KpiCard label="Completed" value={fmtCount(stats?.completedOrders)} hint="All time" icon={CheckCircle2} state={orders.state} />
        </div>
      )}

      {/* Trips (transit) */}
      {typeConfig.type === 'TRANSIT' && isAdminView && <OwnerOnlyNotice label="Trip KPIs" />}
      {typeConfig.type === 'TRANSIT' && <NotReady feed={trips} what="Trip figures" right={['transit.trips.view', 'transit.trips.manage']} />}
      {typeConfig.type === 'TRANSIT' && (trips.state === 'loading' || trips.state === 'ready') && (
        <div data-testid="home-trip-kpis" className="i-stat-row">
          {/* Both from the scheduled and boarding trips, asked by status. A full
              answer from the server (100 trips) may not be all of them: the
              figure is then "at least" and says so, never shown as exact. */}
          <KpiCard label="Active trips" testId="home-active-trips"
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
        <div data-testid="home-reservation-kpis" className="i-stat-row">
          <KpiCard label="Reservations" value={fmtCount(reservations.data?.total)} hint="All bookings" icon={CalendarCheck} state={reservations.state} />
          <KpiCard label="Pending" value={fmtCount(reservations.data?.pending)} hint="Awaiting confirmation" icon={Clock} state={reservations.state} />
          {canSeeCheckIns && (
            <KpiCard label="Checked in" value={fmtCount(checkIns.data?.today)} hint={checkIns.data ? `Today · ${fmtCount(checkIns.data.week)} in 7 days` : 'Today'}
              icon={QrCode} state={checkIns.state} right={RESERVATION_COUNTS} error={checkIns.error} testId="home-check-ins" />
          )}
          <KpiCard label="No-shows" value={fmtCount(reservations.data?.noShows)} hint="Did not come"
            deltaTone={reservations.data?.noShows > 0 ? 'down' : undefined} icon={AlertTriangle} state={reservations.state} />
        </div>
      )}

      {/* Invoices */}
      <NotReady feed={invoices} what="Invoice figures" right="invoices.view" />
      {(invoices.state === 'loading' || invoices.state === 'ready') && (
        <div data-testid="home-invoice-kpis" className="i-stat-row">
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
      {isAdminView && <OwnerOnlyNotice label="Order funnel" />}
      {canSeeOrders && (
        <Card data-testid="home-funnel">
          <CardHead>
            <span>Order funnel</span>
            {funnel.state === 'ready' && funnel.data.shown > 0 && (
              <span className="i-small" data-testid="home-funnel-scope">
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
                      <div style={{ display: 'grid', gap: 14 }}>
                        {funnel.data.stages.map((stage) => (
                          <div key={stage.label}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                              <span className="i-text">{stage.label}</span>
                              <span className="i-num i-strong" style={{ fontSize: 14 }}>{fmtCount(stage.count)}</span>
                            </div>
                            <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-sunk)', overflow: 'hidden' }}>
                              <div style={{
                                height: '100%', borderRadius: 3,
                                width: `${(stage.count / funnelMax) * 100}%`,
                                background: 'var(--accent)',
                              }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
          </CardBody>
        </Card>
      )}

      {/* Recent orders + rating */}
      {(isAdminView || canSeeOrders || canSeeReviews) && (
      <div className="i-grid-2" style={{ alignItems: 'stretch' }}>
        {(isAdminView || canSeeOrders) && (
        <Card data-testid="home-recent-orders">
          <CardHead>
            <span>Recent orders</span>
            <Link to="/orders" className="i-btn i-btn--ghost i-btn--sm" style={{ marginRight: -10 }}>
              All orders <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
            </Link>
          </CardHead>
          <CardBody>
            {isAdminView ? <OwnerOnlyNotice label="Recent orders" />
              : recent.state === 'loading' ? <Skel h={120} />
                : recent.state === 'refused' ? <FeedRefused what="Orders" right={ORDER_READ} error={recent.error} />
                  : recent.state === 'failed' ? <FeedFailed what="Recent orders" />
                    : recent.data.length === 0 ? (
                      <Empty title="No orders yet" body="Orders will appear here once customers start buying." />
                    ) : (
                      <div className="i-rows">
                        {recent.data.map((o) => <RecentOrder key={o.id} order={o} />)}
                      </div>
                    )}
          </CardBody>
        </Card>
        )}

        {canSeeReviews && (
        <Card data-testid="home-rating">
          <CardHead><span>Customer rating</span></CardHead>
          <CardBody>
            {reviews.state === 'loading' ? <Skel h={56} />
              : reviews.state === 'refused' ? <FeedRefused what="Review figures" right={REVIEW_COUNTS} error={reviews.error} />
                : reviews.state === 'failed' ? <FeedFailed what="Review figures" />
                  : reviews.data.total === 0 ? (
                    <Empty title="No reviews yet" body="A customer's rating appears here once they leave one." />
                  ) : (<>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span className="i-num" style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.1, letterSpacing: '-0.025em', color: 'var(--text)' }}>
                        {reviews.data.average.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                      </span>
                      <div style={{ display: 'flex', gap: 2 }}>
                        {[1, 2, 3, 4, 5].map(s => (
                          <Star key={s} size={16} strokeWidth={1.75}
                            fill={s <= Math.round(reviews.data.average) ? 'var(--accent)' : 'none'}
                            color={s <= Math.round(reviews.data.average) ? 'var(--accent)' : 'var(--line-firm)'} />
                        ))}
                      </div>
                    </div>
                    <div className="i-small" style={{ marginTop: 8 }}>{fmtCount(reviews.data.total)} review{reviews.data.total === 1 ? '' : 's'}</div>
                  </>)}
          </CardBody>
        </Card>
        )}
      </div>
      )}

      {/* Team */}
      {canSeeTeam && (
        <section className="i-section" style={{ marginTop: 16 }}>
          <div className="i-section__head"><h2 className="i-h2">Team</h2></div>
          <NotReady feed={team} what="Team figures" right="analytics.view" />
          {(team.state === 'loading' || team.state === 'ready') && (
            <div data-testid="home-team-kpis" className="i-stat-row">
              <KpiCard label="Working here" value={fmtCount(team.data?.employees)} state={team.state}
                hint="Active employees" icon={Users} />
              <KpiCard label="On duty now" value={fmtCount(team.data?.onDuty)} state={team.state}
                hint={team.data?.onDuty > 0 ? 'Clocked in to a shift right now' : 'No one is clocked in right now'} icon={Clock} />
              <KpiCard label="Time off requests" value={fmtCount(team.data?.timeOffWaiting)} state={team.state}
                hint={team.data?.timeOffWaiting > 0 ? 'Waiting for an answer' : 'None waiting'}
                deltaTone={team.data?.timeOffWaiting > 0 ? 'down' : undefined} icon={CalendarCheck} />
              <KpiCard label="Payroll paid this month (USDC)" value={fmtDollar(team.data?.paidThisMonth)} state={team.state}
                hint="Net pay of payroll runs paid out this month" icon={DollarSign} />
            </div>
          )}
        </section>
      )}
      </div>
    </div>
  );
}

// ── One recent order: what the server sends for it ──────────────────────────
function RecentOrder({ order }) {
  const status = statusOf(order.status);
  const what = order.title || order.product?.name || 'Order';
  const who = buyerOf(order);
  return (
    <Link to={`/orders/${order.id}`} data-testid={`recent-order-${order.id}`} className="i-row"
      style={{ textDecoration: 'none', color: 'inherit' }}>
      <div className="i-row__main">
        <div className="i-row__title">{what}</div>
        <div className="i-row__meta">
          {order.orderRef || who ? (
            <>
              {order.orderRef && <span className="i-code" style={{ color: 'var(--text-2)' }}>{order.orderRef}</span>}
              {order.orderRef && who ? ' · ' : null}
              {who || null}
            </>
          ) : 'No reference'}
        </div>
      </div>
      <div className="i-row__end" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
        <span className="i-num" style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)' }} data-testid={`recent-order-${order.id}-money`}>{showMoney(orderMoney(order))}</span>
        <Tag tone={status.tone}>{status.label}</Tag>
      </div>
    </Link>
  );
}

// ── Revenue by day: one chart per currency ──────────────────────────────────
// Each currency has its own chart, so both are drawn in the business's colour.
const CURRENCY = {
  GHS: { title: 'Revenue in cedis', show: fmtCedi, axis: (v) => `GH₵${compact(v)}` },
  USDC: { title: 'Revenue in USDC', show: fmtDollar, axis: (v) => `$${compact(v)}` },
};
const compact = (v) => Number(v).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const TICK = { fill: 'var(--text-3)', fontSize: 13 };

function RevenueByDay({ daily }) {
  return (
    <Card data-tour="dashboard-revenue" data-testid="home-revenue-by-day">
      <CardHead>
        <span>Revenue · last 30 days</span>
        <span className="i-small">Completed orders, by the day they were placed</span>
      </CardHead>
      <CardBody>
        {!daily ? (
          <Failed inline title="The revenue by day could not be read just now." testId="home-revenue-by-day-failed" />
        ) : daily.currencies.length === 0 ? (
          <Empty title="No completed orders in the last 30 days" body="Revenue appears here, in the currency each order was paid in, once orders are completed." />
        ) : (
          <div style={{ display: 'grid', gap: 24 }}>
            {daily.currencies.map((currency) => {
              const c = CURRENCY[currency];
              return (
                <div key={currency} data-testid={`home-revenue-by-day-${currency}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
                    <span className="i-text">{c.title}</span>
                    <span className="i-num" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>{c.show(daily.totals[currency])}</span>
                  </div>
                  <div style={{ height: 160 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      {/* No negative left margin: it pushed half the axis out of view. */}
                      <AreaChart data={daily.days} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                        <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} minTickGap={16} />
                        <YAxis tick={TICK} axisLine={false} tickLine={false} width={60} tickFormatter={c.axis} />
                        <Tooltip formatter={(value) => [c.show(value), c.title]}
                          contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line-firm)', borderRadius: 'var(--r2)', fontSize: 13 }} />
                        <Area type="monotone" dataKey={currency} stroke="var(--accent)" strokeWidth={2}
                          fill="var(--accent)" fillOpacity={0.12} isAnimationActive={false} />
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
