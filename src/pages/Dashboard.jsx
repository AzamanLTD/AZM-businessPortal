/**
 * Command Center — INSTRUMENT design system (Phase 2 cutover).
 *
 * All Instrument components.
 * motion → m (motion/react) under LazyMotion strict.
 * All data fetching, business logic, and route structure preserved.
 */
import { m } from 'motion/react';
import { useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ShoppingBag, TrendingUp, Clock, CheckCircle2, AlertTriangle,
  ArrowRight, Package, FileCheck, Receipt, DollarSign, Bus,
  Users, CalendarCheck, QrCode, Star, Utensils, Hotel, Route,
  ArrowUpRight, Plus, CalendarPlus, UserPlus, Tag as TagIcon,
} from 'lucide-react';

import { orders as ordersApi, invoices as invoicesApi, request } from '@/lib/api';
import { reservations as resApi, transit as transitApi, checkIn as checkInApi, reviews as reviewsApi, bookingOpsApi, financeApi } from '@/lib/marketplaceApi';
import { useAuth } from '@/lib/AuthContext';
import { fmtUSDC, fmt, fmtCompact, ORDER_STATUS_META, KYB_STATUS_META } from '@/lib/utils';
import { getTypeConfig } from '@/lib/businessTypes';

// Instrument components
import { Card, CardHead, CardBody, Tag, Button, Skel, Empty, Metric, Spark } from '@/components/instrument';
import { ContainerV, ItemV } from '@/lib/motion';
import { usePermission } from '@/hooks/usePermission';
import MoneyHero, { readMoney } from '@/components/home/MoneyHero';
import { alertPage } from '@/lib/statsShapes';
import ActionTiles, { tilesFor } from '@/components/home/ActionTiles';
import TodayStrip from '@/components/home/TodayStrip';

// ── Revenue computation (unchanged) ──────────────────────────────────────────
function computeDailyRevenue(orders, days = 30) {
  const map = {};
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    const key = d.toISOString().split('T')[0];
    map[key] = { date: key, label: d.toLocaleDateString('en', { month: 'short', day: 'numeric' }), revenue: 0 };
  }
  orders.filter(o => o.status === 'COMPLETED').forEach(o => {
    const key = new Date(o.createdAt).toISOString().split('T')[0];
    if (map[key]) map[key].revenue += Number(o.amountUsdc) || 0;
  });
  return Object.values(map);
}

function computeFunnel(orders) {
  const funded    = ['PAID', 'DELIVERED', 'COMPLETED', 'DISPUTED'];
  const delivered = ['DELIVERED', 'COMPLETED'];
  return [
    { label: 'Total',     count: orders.length },
    { label: 'Paid',      count: orders.filter(o => funded.includes(o.status)).length },
    { label: 'Delivered', count: orders.filter(o => delivered.includes(o.status)).length },
    { label: 'Completed', count: orders.filter(o => o.status === 'COMPLETED').length },
  ];
}

// ── At-Risk Widget ───────────────────────────────────────────────────────────
const RISK_ICONS = {
  HOUSEKEEPING_OVERDUE: Hotel, KITCHEN_AGING: Utensils, VEHICLE_MAINTENANCE: Bus,
  SHIFT_SWAP_PENDING: Users, TIME_OFF_PENDING: CalendarCheck, NEGATIVE_REVIEW: Star,
  RESERVATION_PENDING: CalendarCheck, LOW_STOCK: Package,
};

function AtRiskWidget() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['at-risk'],
    queryFn: () => request('/api/business-os/dashboard/at-risk'),
    refetchInterval: 60_000,
  });
  const items = data?.items || [];

  if (isLoading) return <Skel h={120} />;
  // Not having an answer is not the same as having nothing to do: "All clear"
  // is said only when the server said so.
  if (isError || !data) return (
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
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Needs Attention</span>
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

// ── Inline header (recedes inline header) ────────────────────────────────
// Honest owner-only state: in admin view these feeds are refused by the
// server (they resolve from the business owner's identity). Showing zeros or
// "No orders yet" would be fake empty success — say what actually happened.
function OwnerOnlyNotice({ label }) {
  return (
    <div data-testid={`admin-owner-only-${(label || 'feed').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
      style={{ padding: '10px 14px', borderRadius: 'var(--r3)', border: '1px solid color-mix(in oklch, var(--hold) 35%, transparent)', background: 'color-mix(in oklch, var(--hold) 6%, transparent)', fontSize: 12, color: 'var(--text-2)' }}>
      <strong style={{ color: 'var(--text)' }}>{label}:</strong> owner-only data feed. The server
      resolves it from the business owner's identity and refuses it in admin view — this is a
      refusal, not an empty business.
    </div>
  );
}

// A feed that did not load is said not to have loaded. Zeros in its place
// would read as "nothing happened", which is a different statement and
// usually a false one.
function FeedFailed({ what }) {
  return (
    <div data-testid={`feed-failed-${what.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} role="status"
      style={{ padding: '10px 14px', borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 12, color: 'var(--text-2)' }}>
      <strong style={{ color: 'var(--text)' }}>{what}</strong> could not be loaded just now. Refresh to try again.
    </div>
  );
}

function PageHeader({ title, subtitle, actions }) {
  return (
    <header style={{ marginBottom: 16 }}>
      <div style={{ height: 2, width: 40, borderRadius: 2, background: 'var(--accent)', marginBottom: 12 }} />
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <div style={{ minWidth: 0 }}>
          <h1 style={{ fontSize: 19, fontWeight: 700, color: 'var(--text)', letterSpacing: '-0.022em', margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</h1>
          {subtitle && <p style={{ marginTop: 4, fontSize: 12, color: 'var(--text-3)' }}>{subtitle}</p>}
        </div>
        {actions && <div style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 8 }}>{actions}</div>}
      </div>
    </header>
  );
}

// ── Instrument KPI card wrapper (maps old KpiCard API to Instrument) ─────────
function KpiCard({ label, value, delta, deltaLabel, deltaTone, icon: KpiIcon, loading }) {
  if (loading) return <Metric label={label} value={0} loading />;
  const numVal = typeof value === 'string' ? value : Number(value) || 0;
  const deltaNum = delta != null && typeof delta === 'number' ? delta : null;
  const deltaStr = deltaLabel || (deltaNum != null ? `${Math.abs(deltaNum)}%` : null);

  return (
    <Card style={{ padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8 }}>
        {KpiIcon && <KpiIcon size={11} strokeWidth={1.75} color="var(--text-3)" />}
        <span className="i-eyebrow">{label}</span>
      </div>
      <div className="i-num i-num--metric">{numVal}</div>
      {deltaStr && (
        <div style={{
          marginTop: 8, fontSize: 11,
          color: deltaTone === 'down' ? 'var(--stop)' : deltaTone === 'up' ? 'var(--go)' : 'var(--text-3)',
        }}>
          {deltaStr}
        </div>
      )}
    </Card>
  );
}

// ── Main Dashboard ──────────────────────────────────────────────────────────
export default function Dashboard() {
  const { isAdminView, bizProfile } = useAuth();
  const typeConfig = getTypeConfig(bizProfile?.business_type);

  // ── Who is looking, and what they may be shown ─────────────────────────
  // The owner sees every figure. Staff see a figure only with the right the
  // server asks for it: asking anyway gets a refusal, and a refusal drawn as
  // "0" tells them something false about the business. When the rights
  // themselves could not be fetched they are unknown, not refused, so the
  // page asks and each section says so if the server declines.
  const { hasPermission, isOwner, status: rightsStatus } = usePermission();
  const may = (keys) => isOwner || rightsStatus === 'unavailable' || hasPermission(keys);
  const isTheOwner = isOwner && !isAdminView;
  // The business's money: ledger, revenue, payroll.
  const canSeeMoney = !isAdminView && (isOwner || hasPermission('finance.view'));
  // In admin view the order feed is refused by the server (it is found from
  // the owner's identity), so it is never asked for there.
  const canSeeOrders = !isAdminView && may(['orders.view', 'orders.manage']);
  const canSeeInvoices = !isAdminView && may('invoices.view');
  const canSeeTrips = !isAdminView && may(['transit.trips.view', 'transit.trips.manage']);
  // Reservation, check-in and review counts: the server finds the business
  // by who owns it, and answers staff with zeros. Asked for the owner only.
  const ownerCounts = isTheOwner;
  // The reservation row is for the kinds of business that take bookings.
  const takesBookings = ['RESTAURANT', 'HOTEL', 'SERVICES'].includes(typeConfig.type);
  const canSeeTeam = may('analytics.view');
  const canSeeAlerts = may('analytics.view');

  // ── Core queries ──────────────────────────────────────────────────────────
  const { data: statsData, isLoading: statsLoading, isError: statsFailed } = useQuery({
    queryKey: ['biz-stats'], queryFn: () => ordersApi.stats(), refetchInterval: 60_000,
    enabled: canSeeOrders,
  });
  const { data: recentData, isLoading: recentLoading, isError: recentFailed } = useQuery({
    queryKey: ['recent-orders'], queryFn: () => ordersApi.list({ limit: 5 }), refetchInterval: 30_000,
    enabled: canSeeOrders,
  });
  const { data: analyticsData, isError: analyticsFailed } = useQuery({
    queryKey: ['dashboard-analytics-orders'], queryFn: () => ordersApi.list({ limit: 50 }), refetchInterval: 60_000,
    enabled: canSeeOrders,
  });
  const { data: invoiceData, isError: invoiceFailed } = useQuery({
    queryKey: ['dashboard-invoice-stats'], queryFn: () => bookingOpsApi.invoiceStats(), refetchInterval: 60_000,
    enabled: canSeeInvoices,
  });
  const { data: resStatsData, isError: resStatsFailed } = useQuery({
    queryKey: ['reservation-stats'], queryFn: () => resApi.stats(),
    enabled: ownerCounts && takesBookings && typeConfig.navItems.includes('reservations'),
  });
  const { data: transitData, isError: transitFailed } = useQuery({
    // The same key as the "today" strip's departures, so the trips are asked for once.
    queryKey: ['home-today', 'trips'], queryFn: () => transitApi.list(),
    enabled: canSeeTrips && typeConfig.type === 'TRANSIT',
  });
  const { data: checkInStatsData } = useQuery({
    queryKey: ['checkin-stats-dashboard'], queryFn: () => checkInApi.todayStats(),
    enabled: ownerCounts && typeConfig.navItems.includes('checkin'), retry: false,
  });
  const { data: reviewStatsData, isError: reviewStatsFailed } = useQuery({
    queryKey: ['review-stats-dashboard'], queryFn: () => reviewsApi.stats(), retry: false,
    enabled: ownerCounts,
  });
  const { data: employeeStatsData, isLoading: employeeStatsLoading, isError: employeeStatsFailed } = useQuery({
    queryKey: ['employee-stats-dashboard'],
    queryFn: () => request('/api/business-os/dashboard/employee-stats'),
    refetchInterval: 60_000,
    enabled: canSeeTeam,
  });

  // ── Money (the first card) ──────────────────────────────────────────────
  // Asked for only when this person may see the business's money: the
  // server refuses it otherwise, and a refusal is not shown as zeros.
  const { data: moneyData, isLoading: moneyLoading, isError: moneyFailed } = useQuery({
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

  // ── Computed values ────────────────────────────────────────────────────────
  const stats = statsData?.stats || {};
  const recent = recentData?.orders || [];
  const analyticsOrders = analyticsData?.orders || [];
  const dailyRevenue = useMemo(() => {
    if (Array.isArray(stats.revenueByDay)) return stats.revenueByDay;
    return computeDailyRevenue(analyticsOrders, 30);
  }, [stats.revenueByDay, analyticsOrders]);
  const funnel = useMemo(() => computeFunnel(analyticsOrders), [analyticsOrders]);
  const hasRevenue = dailyRevenue.some(d => d.revenue > 0);
  const funnelMax = Math.max(funnel[0]?.count || 0, 1);
  // Each of these comes back as { stats } in one shape (lib/statsShapes.js).
  const invoiceStats = invoiceData?.stats || { sent: 0, paid: 0, totalRevenueUsdc: 0 };
  const resStats = resStatsData?.stats || {};
  const checkInStats = checkInStatsData?.stats || {};
  const reviewStats = reviewStatsData?.stats || {};
  const trips = transitData?.trips || [];
  const employeeStats = employeeStatsData?.stats || { totalEmployees: 0, activeShifts: 0, pendingTimeOff: 0, monthlyPayroll: '0.00' };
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
    !canSeeMoney && (isOwner || hasPermission(['orders.view', 'orders.manage'])) && { to: '/orders', label: 'Orders' },
  ].filter(Boolean);
  // Someone on the team whose rights are known and open nothing on this page.
  const nothingOpen = !isOwner && !isAdminView && rightsStatus === 'resolved'
    && tiles.length === 0 && heroActions.length === 0
    && !canSeeOrders && !canSeeInvoices && !canSeeTrips && !canSeeTeam;

  return (
    <div>
      <PageHeader title={bizProfile?.businessName || bizProfile?.business_name || 'Home'}
        subtitle={typeConfig.label}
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
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                    {bizProfile?.kybStatus === 'UNVERIFIED' && 'Complete your business verification'}
                    {bizProfile?.kybStatus === 'PENDING' && 'Verification is under review'}
                    {bizProfile?.kybStatus === 'REJECTED' && 'Verification rejected — resubmit'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>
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
            view={isAdminView ? 'admin' : canSeeMoney ? 'figures' : 'staff'}
            loading={moneyLoading}
            failed={moneyFailed}
            money={money}
            // Unknown until the invoice count has really arrived: null draws
            // no figure, where 0 would claim every invoice is paid.
            unpaidInvoices={canSeeInvoices && invoiceData && !invoiceFailed ? invoiceStats.sent : null}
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

      {/* Core KPIs */}
      {isAdminView && <div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Order KPIs" /></div>}
      {canSeeOrders && statsFailed && <div style={{ marginBottom: 16 }}><FeedFailed what="Order figures" /></div>}
      {canSeeOrders && !statsFailed && (
      <m.div data-tour="dashboard-kpis" data-testid="home-order-kpis" variants={ContainerV} initial="hidden" animate="visible"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 16 }}>
        <m.div variants={ItemV}><KpiCard label="Total Orders" value={fmt(stats.totalOrders || 0, 0)} deltaLabel="All time" icon={ShoppingBag} loading={statsLoading} /></m.div>
        {canSeeMoney && <m.div variants={ItemV}><KpiCard label="Revenue" value={fmtUSDC(stats.totalRevenue || 0)} deltaLabel="Completed" icon={TrendingUp} loading={statsLoading} /></m.div>}
        <m.div variants={ItemV}><KpiCard label="Pending" value={fmt(stats.pendingOrders || 0, 0)} deltaLabel="Awaiting action" icon={Clock} loading={statsLoading} /></m.div>
        <m.div variants={ItemV}><KpiCard label="Completed" value={fmt(stats.completedOrders || 0, 0)} deltaLabel="All time" icon={CheckCircle2} loading={statsLoading} /></m.div>
      </m.div>
      )}

      {/* Type-specific KPIs */}
      {typeConfig.type === 'TRANSIT' && isAdminView && (<div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Trip and check-in KPIs" /></div>)}
      {typeConfig.type === 'TRANSIT' && canSeeTrips && transitFailed && <div style={{ marginBottom: 16 }}><FeedFailed what="Trip figures" /></div>}
      {typeConfig.type === 'TRANSIT' && canSeeTrips && !transitFailed && (
        <div data-testid="home-trip-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 16 }}>
          <KpiCard label="Active Trips" value={fmt(trips.filter(t => ['SCHEDULED','BOARDING'].includes(t.status)).length, 0)} deltaLabel="Scheduled + boarding" icon={Bus} />
          <KpiCard label="Seats Sold" value={fmt(trips.reduce((s, t) => s + (t._count?.seats || 0), 0), 0)} deltaLabel="All trips" icon={Users} />
          {ownerCounts && checkInStatsData && <KpiCard label="Check-Ins Today" value={fmt(checkInStats.todayCount || 0, 0)} deltaLabel="Passengers" icon={QrCode} />}
          {/* No revenue card here: seats times the base fare is not what was paid (seat tiers, discounts). */}
        </div>
      )}
      {takesBookings && isAdminView && (<div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Reservation and check-in KPIs" /></div>)}
      {takesBookings && ownerCounts && resStatsFailed && <div style={{ marginBottom: 16 }}><FeedFailed what="Reservation figures" /></div>}
      {takesBookings && ownerCounts && !resStatsFailed && (
        <div data-testid="home-reservation-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 16 }}>
          <KpiCard label="Reservations" value={fmt(resStats.total || 0, 0)} deltaLabel="All bookings" icon={CalendarCheck} loading={!resStatsData} />
          <KpiCard label="Pending" value={fmt(resStats.pending || 0, 0)} deltaLabel="Awaiting confirmation" icon={Clock} loading={!resStatsData} />
          {checkInStatsData && <KpiCard label="Checked In" value={fmt(checkInStats.todayCount || 0, 0)} deltaLabel="Today" icon={CheckCircle2} />}
          <KpiCard label="No-Shows" value={fmt(resStats.noShows || 0, 0)} deltaLabel="Penalized" deltaTone={resStats.noShows > 0 ? 'down' : undefined} icon={AlertTriangle} loading={!resStatsData} />
        </div>
      )}

      {/* Invoice KPIs */}
      {isAdminView && <div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Invoice KPIs" /></div>}
      {canSeeInvoices && invoiceFailed && <div style={{ marginBottom: 16 }}><FeedFailed what="Invoice figures" /></div>}
      {canSeeInvoices && !invoiceFailed && (
      <div data-testid="home-invoice-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 16 }}>
        <KpiCard label="Invoices Sent" value={fmt(invoiceStats.sent, 0)} deltaLabel="Awaiting payment" icon={Receipt} loading={!invoiceData} />
        <KpiCard label="Invoices Paid" value={fmt(invoiceStats.paid, 0)} deltaLabel="Settled" icon={CheckCircle2} loading={!invoiceData} />
        {canSeeMoney && <KpiCard label="Invoice Revenue" value={fmtUSDC(invoiceStats.totalRevenueUsdc)} deltaLabel="From paid invoices" icon={DollarSign} loading={!invoiceData} />}
      </div>
      )}

      {/* Revenue chart */}
      {hasRevenue && canSeeMoney && canSeeOrders && (
        <Card data-tour="dashboard-revenue" style={{ marginBottom: 16 }}>
          <CardHead>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Revenue · Last 30 days</span>
          </CardHead>
          <CardBody>
            <div style={{ height: 180 }}>
              <ResponsiveRevenueChart data={dailyRevenue} />
            </div>
          </CardBody>
        </Card>
      )}

      {/* Order funnel */}
      {isAdminView && <div style={{ marginBottom: 16 }}><OwnerOnlyNotice label="Order funnel" /></div>}
      {canSeeOrders && !analyticsFailed && (
      <div style={{ marginBottom: 16 }}>
        <Card>
          <CardHead>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Order Funnel</span>
          </CardHead>
          <CardBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {funnel.map((stage, i) => (
                <div key={i}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                    <span style={{ color: 'var(--text-2)' }}>{stage.label}</span>
                    <span className="i-num" style={{ color: 'var(--text)' }}>{stage.count}</span>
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
          </CardBody>
        </Card>
      </div>
      )}

      {/* Recent orders + Reviews */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
        {/* Recent Orders */}
        {(isAdminView || canSeeOrders) && (
        <Card data-testid="home-recent-orders">
          <CardHead>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Recent Orders</span>
            <Link to="/orders"><Button variant="ghost" size="xs" icon={ArrowRight}>All</Button></Link>
          </CardHead>
          <CardBody>
            {isAdminView ? <OwnerOnlyNotice label="Recent orders" /> :
             recentLoading ? <Skel h={120} /> :
             recentFailed ? <FeedFailed what="Recent orders" /> :
             recent.length === 0 ? (
              <Empty title="No orders yet" body="Orders will appear here once customers start buying." />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {recent.map(o => {
                  const meta = ORDER_STATUS_META[o.status] || {};
                  return (
                    <Link key={o.id} to={`/orders/${o.id}`}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                        padding: '8px 10px', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)',
                        textDecoration: 'none' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {o.items?.length || 0} item{(o.items?.length || 0) !== 1 ? 's' : ''}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{fmtUSDC(o.amountUsdc)}</div>
                      </div>
                      <Tag tone={meta.tagVariant === 'bad' ? 'stop' : meta.tagVariant === 'warn' ? 'hold' : meta.tagVariant === 'ok' ? 'go' : 'neutral'}>
                        {meta.label || o.status}
                      </Tag>
                    </Link>
                  );
                })}
              </div>
            )}
          </CardBody>
        </Card>
        )}

        {/* Customer Rating */}
        {(isAdminView || ownerCounts) && (
        <Card data-testid="home-rating">
          <CardHead><span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Customer Rating</span></CardHead>
          <CardBody>
            {isAdminView ? <OwnerOnlyNotice label="Review stats" /> :
             reviewStatsFailed ? <FeedFailed what="Review figures" /> :
             !reviewStatsData ? <Skel h={56} /> :
             reviewStats.total === 0 ? (
              <Empty title="No reviews yet" body="A customer's rating appears here once they leave one." />
            ) : (<>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span className="i-num i-num--metric">{fmt(reviewStats.avgRating || 0, 1)}</span>
              <div style={{ display: 'flex' }}>
                {[1,2,3,4,5].map(s => (
                  <Star key={s} size={14}
                    fill={s <= Math.round(reviewStats.avgRating || 0) ? 'var(--accent)' : 'none'}
                    color={s <= Math.round(reviewStats.avgRating || 0) ? 'var(--accent-ink)' : 'var(--line-firm)'} />
                ))}
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8 }}>{reviewStats.total} review{reviewStats.total === 1 ? '' : 's'}</div>
            </>)}
          </CardBody>
        </Card>
        )}
      </div>

      {/* Team */}
      {canSeeTeam && (<>
      <div className="i-eyebrow" style={{ margin: '20px 0 8px' }}>Team</div>
      {employeeStatsFailed ? <FeedFailed what="Team figures" /> : (
      <m.div data-tour="dashboard-kpis" data-testid="home-team-kpis" variants={ContainerV} initial="hidden" animate="visible"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 16 }}>
        <m.div variants={ItemV}><KpiCard label="Total Employees" value={employeeStatsLoading ? '—' : String(employeeStats.totalEmployees)} deltaLabel={employeeStats.totalEmployees > 0 ? `${employeeStats.totalEmployees} active` : 'No employees yet'} icon={Users} loading={employeeStatsLoading} /></m.div>
        <m.div variants={ItemV}><KpiCard label="Active Shifts" value={employeeStatsLoading ? '—' : String(employeeStats.activeShifts)} deltaLabel={employeeStats.activeShifts > 0 ? 'On duty' : 'None'} deltaTone={employeeStats.activeShifts > 0 ? 'up' : 'flat'} icon={Clock} loading={employeeStatsLoading} /></m.div>
        <m.div variants={ItemV}><KpiCard label="Time Off Requests" value={employeeStatsLoading ? '—' : String(employeeStats.pendingTimeOff)} deltaLabel={employeeStats.pendingTimeOff > 0 ? 'Pending' : 'All clear'} deltaTone={employeeStats.pendingTimeOff > 0 ? 'down' : 'up'} icon={CalendarCheck} loading={employeeStatsLoading} /></m.div>
        {/* Payroll is the business's money. Admin view keeps it: the server serves it there. */}
        {(canSeeMoney || isAdminView) && <m.div variants={ItemV}><KpiCard label="Monthly Payroll" value={employeeStatsLoading ? '—' : fmtUSDC(employeeStats.monthlyPayroll)} deltaLabel="This month" icon={DollarSign} loading={employeeStatsLoading} /></m.div>}
      </m.div>
      )}
      </>)}
    </div>
  );
}

// ── Inline revenue chart ─────────────────────────────────────────────────────
function ResponsiveRevenueChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      {/* No negative left margin: it pushed half the axis out of view and cut "100" down to "00". */}
      <AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.2} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="label" tick={{ fill: 'var(--text-3)', fontSize: 11 }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fill: 'var(--text-3)', fontSize: 11 }} axisLine={false} tickLine={false} width={36} tickFormatter={fmtCompact} />
        <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line-firm)', borderRadius: 'var(--r3)', fontSize: 12 }} />
        <Area type="monotone" dataKey="revenue" stroke="var(--accent-ink)" strokeWidth={2} fill="url(#revGrad)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}