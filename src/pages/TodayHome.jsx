import StationDesk from '@/components/home/StationDesk';
import { DailyTools, useDailyTools } from '@/components/home/DailyTools';
/**
 * Today: the new home page. A stack of panes, calm and two-tone.
 *
 *   upper tone   the business and the date, what needs you now, the money box
 *   today        the figures for this kind of business (Eat, Shop, Stay, Ride, Fuel)
 *   lower tone   recent orders, the server's own alerts
 *
 * Every figure comes from the same requests the classic dashboard makes
 * (same query keys, so the answers are shared), asked only for someone the
 * server answers, and each is shown as loading, refused (the right it needs
 * is named), failed, or the server's own number. A figure that did not arrive
 * is "—", never 0, and "nothing needs you" is said only when every figure
 * arrived and every one is 0.
 *
 * The classic dashboard (src/pages/Dashboard.jsx) is still there behind
 * ?home=classic (src/lib/homeLayout.js) for one release.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { FileCheck, ChevronRight } from '@/components/icons';
import { Tag } from '@/components/instrument';
import '@/styles/board.css';
import '@/styles/today.css';
import '@/styles/vertical.css';

import { orders as ordersApi, request } from '@/lib/api';
import { transit as transitApi, financeApi, restaurantOpsApi, marketplaceApi, hotelOpsApi, retailApi } from '@/lib/marketplaceApi';
import { askUpcomingTrips, frontDeskToday, housekeepingToday, itemsToday, kitchenToday, localDate, tabsToday } from '@/lib/todayFeeds';
import { useAuth } from '@/lib/AuthContext';
import { KYB_STATUS_META } from '@/lib/utils';
import { getTypeConfig } from '@/lib/businessTypes';
import { hasWidget, todayFeedsFor } from '@/lib/capabilities';
import { toNumber } from '@/lib/commerceMoney';
import { useCedi } from '@/lib/CediRate';
import { ORDER_READ, readStats } from '@/lib/ordersModel';
import { PAYMENT_RIGHTS, isNotForMe, usePaymentCounts } from '@/lib/directPayments';
import { usePermission } from '@/hooks/usePermission';
import { useAzTier } from '@/stage/useAzTier';
import MoneyHero, { readMoney } from '@/components/home/MoneyHero';
import MyShift, { useMyWork } from '@/components/home/MyShift';
import MyJourneys from '@/components/home/MyJourneys';
import FloorAttention from '@/components/home/FloorAttention';
import {
  REVIEW_COUNTS, RESERVATION_COUNTS, feedOf, invoiceFigures, ordersOf, reservationFigures, reviewFigures, revenueByDay, takenToday,
} from '@/components/home/homeFigures';
import { Alerts, RecentOrders, TodayPane } from '@/components/today/Panes';
import { NeedsYou } from '@/components/today/Waiting';
import MoneyDays from '@/components/today/MoneyDays';
import FloorPreview from '@/components/today/FloorPreview';
import ForecourtCard from '@/components/fuel3d/ForecourtCard';
import { needsYouItems, verticalOf } from '@/components/today/verticals';
import { needsVerification } from '@/lib/testingBusiness';
import { TABLE_BOOKINGS_READ, askTodaysTableBookings } from '@/lib/tableBookings';
import VerticalHero from '@/components/vertical/VerticalHero';
import TwinDoors from '@/components/vertical/TwinDoors';
import { useVerticalStyle } from '@/components/vertical/useVerticalStyle';

const sentence = (text) => {
  if (!text) return text;
  const words = String(text).replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const dayText = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const FRONT_DESK = ['hotel.front_desk.manage', 'hotel.guests.view'];
const TRIPS_READ = ['transit.trips.view', 'transit.trips.manage'];
const off = { state: 'off', data: null };

export default function TodayHome() {
  const { isAdminView, bizProfile } = useAuth();
  const typeConfig = getTypeConfig(bizProfile);
  const type = typeConfig.type;
  const [tier] = useAzTier();
  const cedi = useCedi();

  // ── Who is looking, and what they may be asked ───────────────────────────
  // Same rules as the classic page: the owner sees every figure; staff are
  // asked a figure only with the right the server checks for it; rights that
  // could not be fetched are unknown, not refused, so the page asks and the
  // server's refusal is said where it lands. An admin looking in is refused
  // the feeds the server finds from the caller's own identity.
  const { hasPermission, isOwner, status: rightsStatus } = usePermission();
  const may = (keys) => isOwner || rightsStatus === 'unavailable' || hasPermission(keys);
  const isTheOwner = isOwner && !isAdminView;
  const canSeeMoney = isOwner || hasPermission('finance.view');
  const canSeeOrders = !isAdminView && may(ORDER_READ);
  const canSeeInvoices = may('invoices.view');
  const takesBookings = hasWidget(type, 'reservations-pending');
  // A restaurant's bookings are of tables, read from their own list.
  const tableBookings = type === 'RESTAURANT';
  const canSeeReservations = takesBookings && may(tableBookings ? TABLE_BOOKINGS_READ : RESERVATION_COUNTS);
  const canSeeReviews = may(REVIEW_COUNTS);
  const canSeeAlerts = may('analytics.view');
  const can = !isAdminView ? todayFeedsFor(type, may) : {};

  // ── What the server is asked (the classic page's keys, so the cache is shared) ──
  const statsQ = useQuery({ queryKey: ['biz-stats'], queryFn: () => ordersApi.stats(), refetchInterval: 60_000, enabled: canSeeOrders });
  const recentQ = useQuery({ queryKey: ['recent-orders'], queryFn: () => ordersApi.list({ limit: 5 }), refetchInterval: 30_000, enabled: canSeeOrders });
  const invoiceQ = useQuery({ queryKey: ['home-figures', 'invoices'], queryFn: () => request('/api/business-os/invoices/stats'), refetchInterval: 60_000, enabled: canSeeInvoices });
  const reservationQ = useQuery({ queryKey: ['home-figures', 'reservations'], queryFn: () => (tableBookings ? askTodaysTableBookings() : request('/api/business/reservations/stats')), enabled: canSeeReservations });
  const reviewQ = useQuery({ queryKey: ['home-figures', 'reviews'], queryFn: () => request('/api/business/reviews/stats'), enabled: canSeeReviews });
  // For somebody named for one branch only, the menu has asked already (Layout.jsx): its answer is read here.
  const asksPayments = !isAdminView && may(PAYMENT_RIGHTS);
  const paymentsQ = usePaymentCounts(bizProfile?.id, { enabled: asksPayments });
  const alertsQ = useQuery({ queryKey: ['at-risk'], queryFn: () => request('/api/business-os/dashboard/at-risk'), refetchInterval: 60_000, enabled: canSeeAlerts });
  const feed = (key, fn, enabled) => ({ queryKey: ['home-today', key], queryFn: fn, enabled: Boolean(enabled), refetchInterval: 30_000, retry: 1 });
  const kitchenQ = useQuery(feed('kitchen', () => restaurantOpsApi.kitchenOrders({}), can.kitchen));
  const tabsQ = useQuery(feed('tabs', () => marketplaceApi.getOpenTabs(), can.tabs));
  const soldOutQ = useQuery(feed('sold-out', () => restaurantOpsApi.get86edItems(), can.soldOut));
  const frontDeskQ = useQuery(feed('front-desk', () => hotelOpsApi.getFrontDesk({ date: localDate() }), can.frontDesk));
  const housekeepingQ = useQuery(feed('housekeeping', () => hotelOpsApi.getHousekeepingTasks(), can.housekeeping));
  const tripsQ = useQuery(feed('trips', () => askUpcomingTrips(transitApi.list), can.trips));
  const lowStockQ = useQuery(feed('low-stock', () => retailApi.lowStock(), can.lowStock));

  // The money card: asked only for someone who may see the business's money.
  const { data: moneyData, isLoading: moneyLoading, isError: moneyError } = useQuery({
    queryKey: ['home-money'], queryFn: () => financeApi.getDashboard({ days: 30 }),
    enabled: canSeeMoney, refetchInterval: 60_000, retry: 1,
  });
  const { data: escrowData } = useQuery({
    queryKey: ['home-escrow-held'], queryFn: () => financeApi.getEscrowHeld(),
    enabled: canSeeMoney, refetchInterval: 60_000, retry: false,
  });
  const money = useMemo(() => readMoney(moneyData, escrowData), [moneyData, escrowData]);
  const moneyFailed = moneyError || (moneyData !== undefined && toNumber((moneyData?.data ?? moneyData)?.revenue) === null);

  // ── The feeds, each loading / refused / failed / ready ───────────────────
  const orders = feedOf(statsQ, readStats, canSeeOrders);
  const recent = feedOf(recentQ, ordersOf, canSeeOrders);
  const invoices = feedOf(invoiceQ, invoiceFigures, canSeeInvoices);
  const reservations = feedOf(reservationQ, reservationFigures, canSeeReservations);
  const reviews = feedOf(reviewQ, reviewFigures, canSeeReviews);
  // Someone the server shows no payments has no such line, rather than a refusal.
  const payments = isAdminView || isNotForMe(paymentsQ.error) || (!asksPayments && !paymentsQ.data) ? off : feedOf(paymentsQ, (counts) => counts);
  const alerts = feedOf(alertsQ, (a) => (Array.isArray(a?.items) ? a.items : null), canSeeAlerts);
  const kitchen = can.kitchen ? feedOf(kitchenQ, kitchenToday) : off;
  const tabs = can.tabs ? feedOf(tabsQ, tabsToday) : off;
  const soldOut = can.soldOut ? feedOf(soldOutQ, itemsToday) : off;
  const frontDesk = can.frontDesk ? feedOf(frontDeskQ, frontDeskToday) : off;
  const housekeeping = can.housekeeping ? feedOf(housekeepingQ, housekeepingToday) : off;
  const trips = can.trips ? feedOf(tripsQ, (a) => (Array.isArray(a?.trips) ? a.trips : null)) : off;
  const lowStock = can.lowStock ? feedOf(lowStockQ, itemsToday) : off;

  const stats = orders.data;
  const today = useMemo(() => (stats ? takenToday(stats) : null), [stats]);
  const daily = useMemo(() => (stats ? revenueByDay(stats) : null), [stats]);

  const needs = needsYouItems(type, { payments, orders, invoices, tabs, lowStock, reservations, alerts, housekeeping, frontDesk, trips, tripsCapped: Boolean(tripsQ.data?.capped), boardingCapped: tripsQ.data?.cappedIn?.includes('BOARDING') });
  const todayFeeds = {
    orders, today, reviews, kitchen, tabs, soldOut, frontDesk, housekeeping, trips, lowStock,
    tripsCapped: Boolean(tripsQ.data?.capped),
    moneyToday: canSeeMoney && canSeeOrders,
    reviewsAsked: canSeeReviews,
  };

  const needsKyb = needsVerification(bizProfile);
  const kybMeta = KYB_STATUS_META[bizProfile?.kybStatus || 'UNVERIFIED'];
  const shortcuts = useDailyTools(type);
  const heroActions = [
    // Said once: not here when it already stands among the day's tools.
    hasWidget(type, 'open-the-counter') && !shortcuts.some((s) => s.to === '/dine-in') && (isOwner || hasPermission('restaurant.dinein.manage')) && { to: '/dine-in', label: 'Open the counter' },
    isOwner && { to: '/invoices', label: 'Send an invoice' },
    canSeeMoney && { to: '/finance', label: 'Money' },
    !canSeeMoney && (isOwner || hasPermission(ORDER_READ)) && { to: '/orders', label: 'Orders' },
  ].filter(Boolean);
  // Someone who works here has their shift on this page, whatever else is open to them.
  const hasShift = ['loading', 'staff'].includes(useMyWork().state) && hasWidget(type, 'my-shift');
  const nothingOpen = !isOwner && !isAdminView && !hasShift && rightsStatus === 'resolved'
    && shortcuts.length === 0 && heroActions.length === 0 && !canSeeOrders && !canSeeInvoices && !canSeeReservations && !canSeeReviews && !canSeeAlerts
    && !Object.values(can).some(Boolean);
  const name = bizProfile?.businessName || bizProfile?.business_name;
  const vertical = verticalOf(type);
  const verticalStyle = useVerticalStyle(vertical?.key);

  const serviceFirst = !isAdminView && Boolean(vertical) && type !== 'FUEL';
  const needsPanel = (
        <NeedsYou items={needs} tier={tier}
          note={isAdminView ? <p className="td-plain" data-testid="td-admin-note">Order, tab and trip figures are found from the business's own people, so the server does not answer them in admin view.</p> : null} />
  );
  return (
    <div className="td bd" data-tier={tier} data-testid="today-home" data-vertical={typeConfig.type} style={verticalStyle}>
      <div className="td-upper" data-part-front>
        <VerticalHero vertical={vertical}
          title={name ? `Welcome, ${name}` : 'Today'} lede={`${typeConfig.label}. ${dayText.format(new Date())}.`} />

        {type === 'TRANSIT' && <MyJourneys />}
        {type === 'RESTAURANT' && <FloorAttention />}
        {hasWidget(type, 'my-shift') && <MyShift />}
        <DailyTools shortcuts={shortcuts} />
        {needsKyb && isTheOwner && (
          <Link to="/kyb" className="td-kyb" data-testid="td-kyb">
            <FileCheck size={18} strokeWidth={1.75} aria-hidden />
            <span className="td-kyb__main">
              <strong>
                {bizProfile?.kybStatus === 'PENDING' ? 'Verification is under review'
                  : bizProfile?.kybStatus === 'REJECTED' ? 'Verification rejected: resubmit' : 'Complete your business verification'}
              </strong>
              <span>
                {bizProfile?.kybStatus === 'PENDING' ? 'Usually takes 24 to 48 hours.'
                  : bizProfile?.kybStatus === 'REJECTED' ? 'Review the feedback and upload corrected documents.' : 'Upload documents to receive orders publicly.'}
              </span>
            </span>
            <Tag tone={bizProfile?.kybStatus === 'REJECTED' ? 'stop' : 'hold'}>{sentence(kybMeta?.label || bizProfile?.kybStatus)}</Tag>
            <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
          </Link>
        )}

        <div className="td-morning" data-first={serviceFirst ? 'needs' : 'money'}>
        {serviceFirst && needsPanel}
        <MoneyHero
          view={canSeeMoney ? 'figures' : 'staff'}
          loading={moneyLoading}
          failed={moneyFailed}
          money={money}
          unpaidInvoices={invoices.state === 'ready' ? invoices.data.sent : null}
          actions={isAdminView ? [] : heroActions}
          businessName={name}
          nothingOpen={nothingOpen}
        >
          {canSeeMoney && orders.state === 'ready' ? <MoneyDays daily={daily} /> : null}
        </MoneyHero>
        {!serviceFirst && needsPanel}
        </div>
        {!isAdminView && <TodayPane type={type} feeds={todayFeeds} tier={tier} cedi={cedi} />}
      </div>

      <div className="td-lower">
        {!isAdminView && hasWidget(type, 'floor-preview') && <FloorPreview />}
        {!isAdminView && type === 'FUEL' && <StationDesk />}
        {!isAdminView && hasWidget(type, 'forecourt') && <ForecourtCard />}
        {!isAdminView && <TwinDoors type={type} may={may} />}
        <div className="td-cols">
          {(isAdminView || canSeeOrders) && <RecentOrders feed={recent} adminView={isAdminView} />}
          <Alerts feed={alerts} />
        </div>
      </div>
    </div>
  );
}
