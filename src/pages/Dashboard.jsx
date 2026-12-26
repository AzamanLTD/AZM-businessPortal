import StationDesk from '@/components/home/StationDesk';
import { DailyTools, useDailyTools } from '@/components/home/DailyTools';
/**
 * Home: the business today, in the figures the server really sends.
 *
 * Every figure is asked for only for someone the server answers, and each
 * one is shown in one of four ways: loading, refused (the server said 403;
 * the right it needs is named), failed (any other error, or an answer this
 * page cannot read), or the server's own number. A figure that did not
 * arrive is never drawn as 0 or "none".
 *
 * Money is shown in cedis only (src/lib/cedi.js): cedi figures as they are,
 * figures the server still keeps in USDC at the current rate, marked "≈",
 * and a total with any converted part "≈" too. With no rate a figure that
 * needs converting is a dash, never 0.
 *
 * The routes, as they are on backend main:
 *   GET /api/business/orders/stats, /orders   the owner or staff with orders.view / orders.manage
 *       (an admin looking in is refused: the business is found from the caller)
 *   GET /api/business/reservations/stats, /checkin/stats, /reviews/stats
 *       the owner, staff with a reservation (or review) right, or an admin
 *       scoped to the business; anyone else 403
 *   GET /api/business-os/invoices/stats        invoices.view (a scoped admin is answered)
 *   GET /api/business-os/dashboard/employee-stats, /dashboard/at-risk   analytics.view
 *   GET /api/business-os/finance/dashboard     finance.view (a scoped admin is answered); USDC, with the cedi rows in `nativeGhs`
 * Their shapes are read in components/home/homeFigures.js.
 *
 * The layout (styles/home.css), for someone new to the business to read at a
 * glance: quick actions under the name; then the money card, "Today" (money in
 * today, orders waiting, and the live figures for the kind of business),
 * recent orders as a compact table, the running totals in one card, and the
 * trend; beside them a rail with what needs attention, the rating and the
 * team. On a phone it is one column, the attention list second.
 */
import { useMemo, useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ShoppingBag, TrendingUp, Clock, CheckCircle2, AlertTriangle,
  ChevronRight, Package, FileCheck, Receipt, DollarSign, Bus,
  Users, CalendarCheck, QrCode, Star, Utensils, Hotel, Lock, ShieldAlert, Wallet,
} from '@/components/icons';
import '@/styles/home.css';

import { orders as ordersApi, request } from '@/lib/api';
import { transit as transitApi, financeApi } from '@/lib/marketplaceApi';
import { askUpcomingTrips, countText } from '@/lib/todayFeeds';
import { sumKnown, totalText } from '@/lib/transitView';
import { useAuth } from '@/lib/AuthContext';
import { KYB_STATUS_META } from '@/lib/utils';
import { getTypeConfig } from '@/lib/businessTypes';
import { hasWidget } from '@/lib/capabilities';
import { fmtCount, orderMoney, showMoney, toNumber } from '@/lib/commerceMoney';
import { RATE_UNAVAILABLE, fmtGhs, showCedi } from '@/lib/cedi';
import { useCedi } from '@/lib/CediRate';
import { ORDER_READ, buyerOf, readStats, revenueTiles, statusOf } from '@/lib/ordersModel';

import { Card, CardHead, CardBody, Tag, Skel, Empty, Failed, PageHead, StatCard } from '@/components/instrument';
import { usePermission } from '@/hooks/usePermission';
import { refusalWords } from '@/lib/refusal';
import MoneyHero, { readMoney } from '@/components/home/MoneyHero';
import MyShift, { useMyWork } from '@/components/home/MyShift';
import MyJourneys from '@/components/home/MyJourneys';
import FloorAttention from '@/components/home/FloorAttention';
import { alertPage } from '@/lib/statsShapes';
import ActionTiles, { tilesFor } from '@/components/home/ActionTiles';
import { needsVerification } from '@/lib/testingBusiness';
import { TABLE_BOOKINGS_READ, askTodaysTableBookings } from '@/lib/tableBookings';
import { PAYMENT_RIGHTS, toDo, usePaymentCounts } from '@/lib/directPayments';
import TodayStrip from '@/components/home/TodayStrip';
import PresentNowPanel from '@/components/presence/PresentNowPanel';
import {
  REVIEW_COUNTS, RESERVATION_COUNTS, cediByDay, checkInFigures, feedOf, funnelOf, invoiceFigures, ordersOf,
  reservationFigures, revenueByDay, reviewFigures, rightsText, takenToday, teamFigures, todayFigure,
} from '@/components/home/homeFigures';

// Kept exported from here: the tests and the old callers import them from this page.
export { cediByDay, todayFigure };

// ── What needs attention: one list ──────────────────────────────────────────
const RISK_ICONS = {
  HOUSEKEEPING_OVERDUE: Hotel, KITCHEN_AGING: Utensils, VEHICLE_MAINTENANCE: Bus,
  SHIFT_SWAP_PENDING: Users, TIME_OFF_PENDING: CalendarCheck, NEGATIVE_REVIEW: Star,
  RESERVATION_PENDING: CalendarCheck, LOW_STOCK: Package, DISPUTED_ORDERS: ShieldAlert,
};
/** Rows shown before "Show more": enough for a glance, never a wall. */
const ATTENTION_SHOWN = 5;

function AttentionRow({ item, testId, to }) {
  const Icon = RISK_ICONS[item.type] || AlertTriangle;
  const isUrgent = item.severity === 'urgent';
  const Row = to ? Link : 'div';
  return (
    <Row {...(to ? { to } : {})} data-testid={testId} className="h-alert">
      <span aria-hidden className="h-alert__icon"><Icon size={14} strokeWidth={1.75} /></span>
      <div className="h-alert__main">
        <div className="h-alert__title" title={item.title}>{item.title}</div>
        {item.subtitle && <div className="h-alert__meta" title={item.subtitle}>{item.subtitle}</div>}
      </div>
      <div className="h-alert__end">
        <Tag tone={isUrgent ? 'stop' : 'hold'}>{isUrgent ? 'Urgent' : 'Warning'}</Tag>
        {to && <ChevronRight size={14} strokeWidth={1.75} color="var(--text-3)" aria-hidden />}
      </div>
    </Row>
  );
}

/**
 * The server's own list (GET /dashboard/at-risk, analytics.view) and, before
 * it, what this page already knows needs someone: disputed orders, from the
 * order figures. `ask` is whether the server's list may be asked for.
 */
function AttentionList({ ask, extra = [] }) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['at-risk'],
    queryFn: () => request('/api/business-os/dashboard/at-risk'),
    refetchInterval: 60_000,
    enabled: ask,
  });
  if (!ask && extra.length === 0) return null;
  const items = ask ? (Array.isArray(data?.items) ? data.items : null) : [];
  const refusal = ask && isError ? refusalWords(error, { right: 'analytics.view' }) : null;
  const all = [...extra, ...(items || [])];
  const urgent = all.filter(i => i.severity === 'urgent').length;
  const warnings = all.length - urgent;
  const shown = open ? all : all.slice(0, ATTENTION_SHOWN);
  const hidden = all.length - shown.length;

  return (
    <Card data-testid="home-attention">
      <CardHead>
        <span>Needs attention</span>
        {all.length > 0 && (
          <div style={{ display: 'flex', gap: 4 }}>
            {urgent > 0 && <Tag tone="stop">{urgent} urgent</Tag>}
            {warnings > 0 && <Tag tone="hold">{warnings} warning{warnings > 1 ? 's' : ''}</Tag>}
          </div>
        )}
      </CardHead>
      {shown.length > 0 && (
        <div className="h-alerts">
          {shown.map((item, i) => (item.own
            ? <AttentionRow key={item.type} item={item} to={item.to} testId={`attention-${item.type}`} />
            // The alert's type decides the page; the server's own link is
            // often an address this portal does not have. With nowhere to
            // go, the row is information, not a link back to this page.
            : <AttentionRow key={`${item.type}-${i}`} item={item} to={alertPage(item)} testId={`at-risk-${item.type}`} />))}
        </div>
      )}
      {hidden > 0 && (
        <button type="button" className="h-more" aria-expanded="false" onClick={() => setOpen(true)} data-testid="attention-more">
          Show {hidden} more
        </button>
      )}
      {open && all.length > ATTENTION_SHOWN && (
        <button type="button" className="h-more" aria-expanded="true" onClick={() => setOpen(false)}>Show fewer</button>
      )}
      {ask && isLoading && (
        <CardBody><div style={{ display: 'grid', gap: 8 }}><Skel h={32} /><Skel h={32} /><Skel h={32} /></div></CardBody>
      )}
      {refusal && (
        <div data-testid={refusal.kind === 'right' ? 'at-risk-refused' : `at-risk-${refusal.kind}`} role="status">
          <Empty icon={Lock}
            title={refusal.kind === 'right' ? 'What needs attention is not open to you' : refusal.title}
            body={refusal.body}
            action={refusal.to && <Link to={refusal.to} className="i-link">Open verification</Link>} />
        </div>
      )}
      {/* Not having an answer is not the same as having nothing to do: "All
          clear" is said only when the server said so. */}
      {ask && !isLoading && !refusal && (isError || !items) && (
        <Failed testId="at-risk-failed" title="Could not check what needs attention"
          body="This list did not load just now. Refresh to try again." />
      )}
      {ask && items && items.length === 0 && extra.length === 0 && (
        <Empty icon={CheckCircle2} title="All clear" body="No urgent items need your attention." />
      )}
    </Card>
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

// The home page's figures, drawn as the kit's small tile. A figure marked 'down'
// is one to look at. `state` is the feed's: a refused figure says why (the
// business not verified, or the right it needs) and shows no number; a failed
// one says so.
function KpiCard({ label, value, hint, deltaTone, icon, state = 'ready', right, error, testId }) {
  if (state === 'refused') {
    return <StatCard size="sm" label={label} value="—" hint={refusalWords(error ?? REFUSED, { right }).line} icon={icon} testId={testId} />;
  }
  return (
    <StatCard
      size="sm"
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
  const typeConfig = getTypeConfig(bizProfile);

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
  const takesBookings = hasWidget(typeConfig.type, 'reservations-pending');
  // A restaurant's bookings are of tables, read from their own list.
  const tableBookings = typeConfig.type === 'RESTAURANT';
  const canSeeReservations = takesBookings && may(tableBookings ? TABLE_BOOKINGS_READ : RESERVATION_COUNTS);
  // The check-in count is of reservations checked in (not transit passengers).
  const canSeeCheckIns = canSeeReservations && hasWidget(typeConfig.type, 'check-ins');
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
  const reservationQ = useQuery({ queryKey: ['home-figures', 'reservations'], queryFn: () => (tableBookings ? askTodaysTableBookings() : request('/api/business/reservations/stats')), enabled: canSeeReservations });
  const checkInQ = useQuery({ queryKey: ['home-figures', 'check-ins'], queryFn: () => request('/api/business/checkin/stats'), enabled: canSeeCheckIns });
  const reviewQ = useQuery({ queryKey: ['home-figures', 'reviews'], queryFn: () => request('/api/business/reviews/stats'), enabled: canSeeReviews });
  const teamQ = useQuery({ queryKey: ['home-figures', 'team'], queryFn: () => request('/api/business-os/dashboard/employee-stats'), refetchInterval: 60_000, enabled: canSeeTeam });
  const tripsQ = useQuery({
    // The same key as the "today" strip's departures, so the trips are asked for once.
    queryKey: ['home-today', 'trips'], queryFn: () => askUpcomingTrips(transitApi.list),
    enabled: canSeeTrips && hasWidget(typeConfig.type, 'trip-figures'),
  });

  // Payments made to the business directly. For somebody named for one branch only, the
  // menu has asked already (Layout.jsx) and its answer is read here without asking again.
  const directPayments = toDo(usePaymentCounts(bizProfile?.id, { enabled: !isAdminView && may(PAYMENT_RIGHTS) }).data);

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
  // An answer with no revenue figure in it is a failure to read, not "0 earned".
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
  const trips = feedOf(tripsQ, (a) => (Array.isArray(a?.trips) ? a.trips : null), canSeeTrips && hasWidget(typeConfig.type, 'trip-figures'));
  const tripsCapped = Boolean(tripsQ.data?.capped);

  const stats = orders.data;
  const c = useCedi();
  const revenue = useMemo(() => (stats ? revenueTiles(stats, c.rate) : null), [stats, c.rate]);
  const daily = useMemo(() => (stats ? revenueByDay(stats) : null), [stats]);
  const kybMeta = KYB_STATUS_META[bizProfile?.kybStatus || 'UNVERIFIED'];
  const needsKyb = needsVerification(bizProfile);

  // ── Jump to: this person's places, by business type and by right ───────
  const shortcuts = useDailyTools(typeConfig.type);
  // Keep task-specific links such as creating a booking beside the bookings list.
  const tiles = tilesFor(typeConfig.type, hasPermission, isTheOwner)
    .filter(tile => !shortcuts.some(tool => tool.to === tile.to))
    .filter(tile => tile.to !== '/transit-manifests' || isTheOwner || hasPermission('transit.trips.view'));
  const heroActions = [
    // Not the till: the server refuses every new till sale today, so the
    // card does not lead with a payment that cannot be taken. Where there
    // is a counter (table tabs, closed with cash or paid in the app), that
    // is the first thing to do.
    hasWidget(typeConfig.type, 'open-the-counter') && (isOwner || hasPermission('restaurant.dinein.manage')) && { to: '/dine-in', label: 'Open the counter' },
    isOwner && { to: '/invoices', label: 'Send an invoice' },
    canSeeMoney && { to: '/finance', label: 'Money' },
    !canSeeMoney && (isOwner || hasPermission(ORDER_READ)) && { to: '/orders', label: 'Orders' },
  ].filter(Boolean);
  // Someone who works here has their shift on this page, whatever else is open to them.
  const hasShift = ['loading', 'staff'].includes(useMyWork().state) && hasWidget(typeConfig.type, 'my-shift');
  // Someone on the team whose rights are known and open nothing on this page.
  const nothingOpen = !isOwner && !isAdminView && !hasShift && rightsStatus === 'resolved'
    && shortcuts.length === 0 && tiles.length === 0 && heroActions.length === 0
    && !canSeeOrders && !canSeeInvoices && !canSeeTrips && !canSeeTeam && !canSeeReservations && !canSeeReviews;

  const tripList = trips.data || [];
  const funnelMax = Math.max(funnel.data?.stages[0]?.count || 0, 1);

  // ── Money in today, and the orders waiting (the first figures of "Today") ─
  const today = useMemo(() => (stats ? takenToday(stats) : null), [stats]);
  const todayLead = [
    canSeeMoney && canSeeOrders && (
      <KpiCard key="money-today" testId="home-money-today" label="Money in today" icon={Wallet}
        state={orders.state === 'ready' && !today ? 'ready' : orders.state}
        {...todayFigure(today, c.rate)} />
    ),
    canSeeOrders && (
      <KpiCard key="orders-waiting" testId="home-orders-waiting" label="Orders waiting" icon={Clock}
        value={fmtCount(stats?.pendingOrders)} hint="Awaiting payment, hand-over or the buyer"
        deltaTone={stats?.pendingOrders > 0 ? 'down' : undefined} state={orders.state} />
    ),
  ].filter(Boolean);

  // ── What needs someone, that this page already knows ────────────────────
  const disputed = orders.state === 'ready' ? toNumber(stats.disputedOrders) : null;
  const attentionExtra = [
    disputed > 0 && {
      own: true, type: 'DISPUTED_ORDERS', severity: 'urgent', to: '/orders?status=DISPUTED',
      title: `${fmtCount(disputed)} order${disputed === 1 ? '' : 's'} disputed`,
      subtitle: 'A customer opened a dispute on the payment',
    },
    directPayments > 0 && {
      own: true, type: 'PAYMENTS_TO_CHECK', severity: 'high', to: '/payments',
      title: `${fmtCount(directPayments)} payment${directPayments === 1 ? '' : 's'} to check`,
      subtitle: 'Customers say they paid you, or money has to go back',
    },
  ].filter(Boolean);

  const showTrips = hasWidget(typeConfig.type, 'trip-figures');
  const showTotals = isAdminView || canSeeOrders || canSeeInvoices || canSeeReservations || canSeeTrips;
  const ready = (feed) => feed.state === 'loading' || feed.state === 'ready';

  return (
    <div className="h-home">
      <PageHead title={bizProfile?.businessName || bizProfile?.business_name || 'Home'}
        lede={typeConfig.label}
        actions={(isAdminView || canSeeOrders) && (
          <Link to="/orders" className="i-btn i-btn--sm">View all orders</Link>
        )}
      >
        <DailyTools shortcuts={shortcuts} />
        {/* Jump to: quick actions, as small chips */}
        {!isAdminView && tiles.length > 0 && <ActionTiles tiles={tiles} />}
      </PageHead>

      {!isAdminView && typeConfig.type === 'FUEL' && <StationDesk />}
      {hasWidget(typeConfig.type, 'my-shift') && <MyShift />}
      {typeConfig.type === 'TRANSIT' && <MyJourneys />}
      {typeConfig.type === 'RESTAURANT' && <FloorAttention />}

      {/* KYB banner (owner call-to-action; KYB is owner-only) */}
      {needsKyb && isTheOwner && (
        <Link to="/kyb" className="i-banner" style={{ alignItems: 'center', textDecoration: 'none', padding: '10px 16px' }}>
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

      {/* Two columns: the work, and a rail of what needs someone. Below
          980px they fold into one, in the `order` given to each piece. */}
      <div className="h-cols">
        <div className="h-main">
          <div style={{ order: 1, minWidth: 0 }}>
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

          {/* Today, by the kind of business, led by the money in today and the
              orders waiting. Not in admin view: several of its feeds are found
              from the business's own people. */}
          {!isAdminView && (
            <div style={{ order: 3, minWidth: 0 }}>
              <TodayStrip type={typeConfig.type} may={may} lead={todayLead} />
            </div>
          )}

          {/* Recent orders: a compact table */}
          {(isAdminView || canSeeOrders) && (
            <Card data-testid="home-recent-orders" style={{ order: 4 }}>
              <CardHead>
                <span>Recent orders</span>
                <Link to="/orders" className="i-btn i-btn--ghost i-btn--xs" style={{ marginRight: -8 }}>
                  All orders <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
                </Link>
              </CardHead>
              {isAdminView ? <CardBody><OwnerOnlyNotice label="Recent orders" /></CardBody>
                : recent.state === 'loading' ? <CardBody><Skel h={120} /></CardBody>
                  : recent.state === 'refused' ? <CardBody><FeedRefused what="Orders" right={ORDER_READ} error={recent.error} /></CardBody>
                    : recent.state === 'failed' ? <CardBody><FeedFailed what="Recent orders" /></CardBody>
                      : recent.data.length === 0 ? (
                        <Empty title="No orders yet" body="Orders will appear here once customers start buying." />
                      ) : (
                        <div className="h-table" role="list" aria-label="Recent orders">
                          <div className="h-tr h-tr--head" aria-hidden>
                            <span>Order</span><span>Customer</span><span>Status</span><span style={{ textAlign: 'right' }}>Amount</span>
                          </div>
                          {recent.data.map((o) => <RecentOrder key={o.id} order={o} />)}
                        </div>
                      )}
            </Card>
          )}

          {/* Running totals, one strip per kind */}
          {showTotals && (
            <Card data-testid="home-totals" style={{ order: 5 }}>
              <CardHead>
                <span>Totals</span>
                <span className="i-small" style={{ fontSize: 12 }}>As the server counts them</span>
              </CardHead>
              <CardBody>
                <div className="h-groups">
                  {/* Orders */}
                  {isAdminView && <OwnerOnlyNotice label="Order KPIs" />}
                  <NotReady feed={orders} what="Order figures" right={ORDER_READ} />
                  {ready(orders) && (
                    <div>
                      <h3 className="h-group__name">Orders</h3>
                      <div data-tour="dashboard-kpis" data-testid="home-order-kpis" className="i-stat-strip">
                        <KpiCard label="Total orders" value={fmtCount(stats?.totalOrders)} hint="All time" icon={ShoppingBag} state={orders.state} />
                        {/* Revenue from completed orders, in cedis (≈ when a part is converted). */}
                        {canSeeMoney && (revenue
                          ? revenue.map((t) => (
                            <KpiCard key={t.key} label={t.label} value={t.value} hint={t.hint} icon={TrendingUp} testId={`home-revenue-${t.key}`} />
                          ))
                          : <KpiCard label="Revenue" icon={TrendingUp} state={orders.state === 'loading' ? 'loading' : 'failed'} testId="home-revenue-failed" />)}
                        <KpiCard label="Completed" value={fmtCount(stats?.completedOrders)} hint="All time" icon={CheckCircle2} state={orders.state} />
                      </div>
                    </div>
                  )}

                  {/* Trips (transit) */}
                  {showTrips && isAdminView && <OwnerOnlyNotice label="Trip KPIs" />}
                  {showTrips && <NotReady feed={trips} what="Trip figures" right={['transit.trips.view', 'transit.trips.manage']} />}
                  {showTrips && ready(trips) && (
                    <div>
                      <h3 className="h-group__name">Trips</h3>
                      <div data-testid="home-trip-kpis" className="i-stat-strip">
                        {/* Both from the scheduled and boarding trips, asked by status. A full
                            answer from the server (100 trips) may not be all of them: the
                            figure is then "at least" and says so, never shown as exact. */}
                        <KpiCard label="Active trips" testId="home-active-trips"
                          value={countText(tripList.length, tripsCapped)}
                          hint={tripsCapped ? 'Scheduled + boarding · at least: the server sent 100' : 'Scheduled + boarding'} icon={Bus} state={trips.state} />
                        <KpiCard label="Seats taken" testId="home-seats-taken"
                          value={totalText(sumKnown(tripList, (t) => t._count?.seats), tripsCapped)}
                          hint="On scheduled and boarding trips" icon={Users} state={trips.state} />
                        {/* No revenue card here: seats times the base fare is not what was paid (seat tiers, discounts).
                            No check-in card either: the check-in count is of reservations, not of passengers. */}
                      </div>
                    </div>
                  )}

                  {/* Reservations and check-ins */}
                  {canSeeReservations && <NotReady feed={reservations} what="Reservation figures" right={tableBookings ? TABLE_BOOKINGS_READ : RESERVATION_COUNTS} />}
                  {canSeeReservations && ready(reservations) && (
                    <div>
                      <h3 className="h-group__name">{tableBookings ? 'Table bookings' : 'Reservations'}</h3>
                      <div data-testid="home-reservation-kpis" className="i-stat-strip">
                        <KpiCard label={tableBookings ? 'Tables booked' : 'Reservations'} value={fmtCount(reservations.data?.total)} hint={tableBookings ? 'Today' : 'All bookings'} icon={CalendarCheck} state={reservations.state} />
                        <KpiCard label="Pending" value={fmtCount(reservations.data?.pending)} hint="Awaiting confirmation" icon={Clock} state={reservations.state} />
                        {canSeeCheckIns && (
                          <KpiCard label="Checked in" value={fmtCount(checkIns.data?.today)} hint={checkIns.data ? `Today · ${fmtCount(checkIns.data.week)} in 7 days` : 'Today'}
                            icon={QrCode} state={checkIns.state} right={RESERVATION_COUNTS} error={checkIns.error} testId="home-check-ins" />
                        )}
                        <KpiCard label="No-shows" value={fmtCount(reservations.data?.noShows)} hint="Did not come"
                          deltaTone={reservations.data?.noShows > 0 ? 'down' : undefined} icon={AlertTriangle} state={reservations.state} />
                      </div>
                    </div>
                  )}

                  {/* Invoices */}
                  <NotReady feed={invoices} what="Invoice figures" right="invoices.view" />
                  {ready(invoices) && (
                    <div>
                      <h3 className="h-group__name">Invoices</h3>
                      <div data-testid="home-invoice-kpis" className="i-stat-strip">
                        <KpiCard label="Invoices sent" value={fmtCount(invoices.data?.sent)} hint="Awaiting payment" icon={Receipt} state={invoices.state} />
                        <KpiCard label="Invoices paid" value={fmtCount(invoices.data?.paid)} hint="Settled" icon={CheckCircle2} state={invoices.state} />
                        {/* Paid invoices in cedis: the cedi invoices' own total (when the server sends it) plus the rest converted. */}
                        {canSeeMoney && (
                          <KpiCard label="Paid invoices" value={c.of({ ghs: invoices.data?.paidGhs ?? null, usdc: invoices.data?.paidUsdc })}
                            hint={invoices.data?.paidGhs == null ? 'Invoices paid so far' : 'Invoices paid so far, cedi invoices included'}
                            icon={DollarSign} testId="home-invoice-paid"
                            state={invoices.state === 'ready' && invoices.data.paidUsdc === null ? 'failed' : invoices.state} />
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </CardBody>
            </Card>
          )}

          {/* The trend: revenue by day beside the order funnel */}
          {((canSeeMoney && orders.state === 'ready') || canSeeOrders || isAdminView) && (
            <div className="h-pair" style={{ order: 8 }}>
              {canSeeMoney && orders.state === 'ready' && <RevenueByDay daily={daily} />}

              {isAdminView && <OwnerOnlyNotice label="Order funnel" />}
              {canSeeOrders && (
                <Card data-testid="home-funnel">
                  <CardHead>
                    <span>Order funnel</span>
                    {funnel.state === 'ready' && funnel.data.shown > 0 && (
                      <span className="i-small" style={{ fontSize: 12 }} data-testid="home-funnel-scope">
                        {funnel.data.of !== null && funnel.data.of > funnel.data.shown
                          ? `The latest ${fmtCount(funnel.data.shown)} of ${fmtCount(funnel.data.of)} orders`
                          : `All ${fmtCount(funnel.data.shown)} orders`}
                      </span>
                    )}
                  </CardHead>
                  <CardBody>
                    {funnel.state === 'loading' ? <Skel h={96} />
                      : funnel.state === 'refused' ? <FeedRefused what="Orders" right={ORDER_READ} error={funnel.error} />
                        : funnel.state === 'failed' ? <FeedFailed what="Order funnel" />
                          : funnel.data.shown === 0 ? <Empty title="No orders yet" body="Orders will appear here once customers start buying." />
                            : (
                              <div style={{ display: 'grid', gap: 12 }}>
                                {funnel.data.stages.map((stage) => (
                                  <div key={stage.label}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                                      <span className="i-text" style={{ fontSize: 13 }}>{stage.label}</span>
                                      <span className="i-num i-strong" style={{ fontSize: 13 }}>{fmtCount(stage.count)}</span>
                                    </div>
                                    <div className="h-bar"><i style={{ width: `${(stage.count / funnelMax) * 100}%` }} /></div>
                                  </div>
                                ))}
                              </div>
                            )}
                  </CardBody>
                </Card>
              )}
            </div>
          )}
        </div>

        <div className="h-rail">
          {/* What needs someone: the server's list and the disputes */}
          <div style={{ order: 2, minWidth: 0 }}>
            <AttentionList ask={canSeeAlerts} extra={attentionExtra} />
          </div>

          {/* Who is here now (Azaman Presence, presence.view): draws nothing for anyone else. */}
          <PresentNowPanel testId="home-present-now" style={{ order: 3 }} />

          {canSeeReviews && (
            <Card data-testid="home-rating" style={{ order: 6 }}>
              <CardHead><span>Customer rating</span></CardHead>
              <CardBody>
                {reviews.state === 'loading' ? <Skel h={32} />
                  : reviews.state === 'refused' ? <FeedRefused what="Review figures" right={REVIEW_COUNTS} error={reviews.error} />
                    : reviews.state === 'failed' ? <FeedFailed what="Review figures" />
                      : reviews.data.total === 0 ? (
                        <Empty title="No reviews yet" body="A customer's rating appears here once they leave one." />
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <span className="i-num" style={{ fontSize: 24, fontWeight: 600, lineHeight: 1.1, letterSpacing: '-0.02em', color: 'var(--text)' }}>
                            {reviews.data.average.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                          </span>
                          <span className="i-small" style={{ fontSize: 12 }}>out of 5 stars</span>
                          <span className="i-small" style={{ fontSize: 12, marginLeft: 'auto' }}>{fmtCount(reviews.data.total)} review{reviews.data.total === 1 ? '' : 's'}</span>
                        </div>
                      )}
              </CardBody>
            </Card>
          )}

          {/* Team */}
          {canSeeTeam && (
            <section className="i-section" aria-label="Team" style={{ order: 7, gap: 0 }}>
              <h2 className="h-cap">Team</h2>
              <NotReady feed={team} what="Team figures" right="analytics.view" />
              {ready(team) && (
                <div data-testid="home-team-kpis" className="i-stat-strip" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                  <KpiCard label="Working here" value={fmtCount(team.data?.employees)} state={team.state}
                    hint="Active employees" icon={Users} />
                  <KpiCard label="On duty now" value={fmtCount(team.data?.onDuty)} state={team.state}
                    hint={team.data?.onDuty > 0 ? 'Clocked in to a shift right now' : 'No one is clocked in right now'} icon={Clock} />
                  <KpiCard label="Time off requests" value={fmtCount(team.data?.timeOffWaiting)} state={team.state}
                    hint={team.data?.timeOffWaiting > 0 ? 'Waiting for an answer' : 'None waiting'}
                    deltaTone={team.data?.timeOffWaiting > 0 ? 'down' : undefined} icon={CalendarCheck} />
                  <KpiCard label="Payroll paid this month" value={c.usdc(team.data?.paidThisMonth)} state={team.state}
                    hint="Net pay of payroll runs paid out this month" icon={DollarSign} />
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

// ── One recent order: what the server sends for it, as a table row ─────────
function RecentOrder({ order }) {
  const { rate } = useCedi();
  const status = statusOf(order.status);
  const what = order.title || order.product?.name || 'Order';
  const who = buyerOf(order);
  return (
    <Link to={`/orders/${order.id}`} data-testid={`recent-order-${order.id}`} className="h-tr" role="listitem">
      <div className="h-tr__what">
        <div className="h-tr__title" title={what}>{what}</div>
        <div className="h-tr__ref">
          {order.orderRef || (!who && 'No reference')}
          {/* The customer has its own column; on a phone it folds in here. */}
          {who && <span className="h-tr__who-inline" aria-hidden>{order.orderRef ? ' · ' : ''}{who}</span>}
        </div>
      </div>
      <div className="h-tr__who">{who || '—'}</div>
      <div className="h-tr__status"><Tag tone={status.tone} mark={status.mark}>{status.label}</Tag></div>
      <span className="h-tr__amount" data-testid={`recent-order-${order.id}-money`}>{showMoney(orderMoney(order), rate)}</span>
    </Link>
  );
}

// ── Revenue by day, in cedis ────────────────────────────────────────────────
const compact = (v) => Number(v).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const TICK = { fill: 'var(--text-3)', fontSize: 11 };

function RevenueByDay({ daily }) {
  const { rate } = useCedi();
  const series = cediByDay(daily, rate);
  const mark = series?.total.approx ? '≈ ' : '';
  return (
    <Card data-tour="dashboard-revenue" data-testid="home-revenue-by-day">
      <CardHead>
        <span>Revenue · last 30 days</span>
        {/* services/businessOrderService.js _getRevenueByDay: a sale counts on the day it completed. */}
        <span className="i-small" style={{ fontSize: 12 }}>Completed orders, by the day they completed</span>
      </CardHead>
      <CardBody>
        {!daily ? (
          <Failed inline title="The revenue by day could not be read just now." testId="home-revenue-by-day-failed" />
        ) : daily.currencies.length === 0 ? (
          <Empty title="No completed orders in the last 30 days" body="Revenue appears here, in cedis, once orders are completed." />
        ) : !series ? (
          <p className="i-muted" data-testid="home-revenue-by-day-no-rate" style={{ margin: 0 }}>{RATE_UNAVAILABLE}: the revenue by day is shown in cedis once the rate is back.</p>
        ) : (
          <div data-testid="home-revenue-by-day-GHS">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 4 }}>
              <span className="i-text" style={{ fontSize: 13 }}>Revenue in cedis{mark ? ' (≈: part converted at the current rate)' : ''}</span>
              <span className="i-num" style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{showCedi(series.total)}</span>
            </div>
            <div style={{ height: 112 }}>
              <ResponsiveContainer width="100%" height="100%">
                {/* No negative left margin: it pushed half the axis out of view. */}
                <AreaChart data={series.days} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                  <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} minTickGap={16} />
                  <YAxis tick={TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `GH₵${compact(v)}`} />
                  <Tooltip formatter={(value) => [`${mark}${fmtGhs(value)}`, 'Revenue']}
                    contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line-firm)', borderRadius: 'var(--r2)', fontSize: 13 }} />
                  <Area type="monotone" dataKey="value" stroke="var(--text-2)" strokeWidth={2}
                    fill="none" isAnimationActive={false}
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
