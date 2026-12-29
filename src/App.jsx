import StationDesk from '@/components/home/StationDesk';
import { businessTypeOf } from '@/lib/capabilities';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { PermissionGate } from '@/components/PermissionGate';
import { lazy, memo, Suspense, useEffect } from 'react';

// The route gates live in src/lib/routeGates.js, where the desk can read them
// too (a tab's figure is not fetched for a page its person may not open). Re-exported
// here, where they were first defined.
import { ROUTE_GATES, gateFor } from '@/lib/routeGates';
export { ROUTE_GATES, gateFor };

function GatedRoute({ route, gate, children }) {
  // Which kind of business has the page (src/lib/capabilities.js) comes first:
  // a page that is another kind's is not drawn, whatever this person's rights.
  const guarded = <BusinessPageGuard route={route}>{children}</BusinessPageGuard>;
  if (!gate) return guarded;
  return (
    <PermissionGate permission={gate.permission} ownerOnly={gate.ownerOnly} area={route}>
      {guarded}
    </PermissionGate>
  );
}

const Login = lazy(() => import('@/pages/Login'));
const ResetPassword = lazy(() => import('@/pages/ResetPassword'));
const Home = lazy(() => import('@/pages/Home'));
const Orders = lazy(() => import('@/pages/Orders'));
const OrderDetail = lazy(() => import('@/pages/OrderDetail'));
const OrderReport = lazy(() => import('@/pages/OrderReport'));
const Products = lazy(() => import('@/pages/Products'));
const Invoices = lazy(() => import('@/pages/Invoices'));
const PaymentsToCheck = lazy(() => import('@/pages/PaymentsToCheck'));
const Locations = lazy(() => import('@/pages/Locations'));
const Beacons = lazy(() => import('@/pages/presence/Beacons'));
const KYB = lazy(() => import('@/pages/KYB'));
const Settings = lazy(() => import('@/pages/Settings'));
const Notifications = lazy(() => import('@/pages/Notifications'));
const Onboarding = lazy(() => import('@/pages/Onboarding'));
const TransitTrips = lazy(() => import('@/pages/TransitTrips'));
const Reservations = lazy(() => import('@/pages/Reservations'));
const CheckIn = lazy(() => import('@/pages/CheckIn'));
const Reviews = lazy(() => import('@/pages/Reviews'));
const DineIn = lazy(() => import('@/pages/DineInV2'));
const Guests = lazy(() => import('@/pages/Guests'));
const Marketing = lazy(() => import('@/pages/Marketing'));
const FinanceV2 = lazy(() => import('@/pages/FinanceV2'));
const Showcase = lazy(() => import('@/pages/Showcase'));
const Employees = lazy(() => import('@/pages/employees/Employees'));
const Scheduling = lazy(() => import('@/pages/employees/Scheduling'));
const Payroll = lazy(() => import('@/pages/employees/Payroll'));
const TimeOff = lazy(() => import('@/pages/employees/TimeOff'));
const HotelRooms = lazy(() => import('@/pages/HotelRooms'));
const HotelHousekeeping = lazy(() => import('@/pages/HotelHousekeeping'));
const FuelBoard = lazy(() => import('@/pages/FuelBoard'));
const HotelFrontDesk = lazy(() => import('@/pages/HotelFrontDesk'));
const HotelEventEntry = lazy(() => import('@/pages/HotelEventEntry'));
const RestaurantKitchen = lazy(() => import('@/pages/RestaurantKitchen'));
const TableBookings = lazy(() => import('@/pages/TableBookings'));
const RestaurantTables = lazy(() => import('@/pages/RestaurantTables'));
const RestaurantTableCodes = lazy(() => import('@/pages/RestaurantTableCodes'));
const RestaurantReports = lazy(() => import('@/pages/RestaurantReports'));
const TransitFleet = lazy(() => import('@/pages/TransitFleet'));
const TransitDrivers = lazy(() => import('@/pages/TransitDrivers'));
const TransitCounter = lazy(() => import('@/pages/TransitCounter'));
const TransitManifests = lazy(() => import('@/pages/TransitManifests'));
const TransitCargo = lazy(() => import('@/pages/TransitCargo'));
const RestaurantInventory = lazy(() => import('@/pages/RestaurantInventory'));
const RetailInventory = lazy(() => import('@/pages/RetailInventory'));
const Messages = lazy(() => import('@/pages/Messages'));
const TeamChat = lazy(() => import('@/pages/TeamChat'));
const Analytics = lazy(() => import('@/pages/Analytics'));
const Developer = lazy(() => import('@/pages/settings/Developer'));
const BusinessGroups = lazy(() => import('@/pages/BusinessGroups'));
const MessagingChannels = lazy(() => import('@/pages/settings/MessagingChannels'));
const StayTerms = lazy(() => import('@/pages/settings/StayTerms'));
const Appearance = lazy(() => import('@/pages/settings/Appearance'));
const PairedPhones = lazy(() => import('@/pages/settings/PairedPhones'));
const WebOrdering = lazy(() => import('@/pages/marketing/WebOrdering'));
const Rewards = lazy(() => import('@/pages/marketing/Rewards'));
const StorefrontEditor = lazy(() => import('@/pages/StorefrontEditor'));
const StorefrontAnalytics = lazy(() => import('@/pages/StorefrontAnalytics'));
const ExperienceStudio = lazy(() => import('@/pages/ExperienceStudio'));
const POS = lazy(() => import('@/pages/POS'));
const AdminMarketplace = lazy(() => import('@/pages/AdminMarketplace'));

import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/query-client';
import { ToastHost } from '@/lib/toast';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { ThemeProvider } from '@/lib/theme';
import ErrorBoundary, { SectionBoundary } from '@/components/ErrorBoundary';
import { Layout } from '@/components/instrument';
import { BusinessPageGuard } from './components/TypeGuardedRoute';

/** What a sheet shows while its page's code is still arriving. */
function SheetLoading() {
  return (
    <div role="status" aria-label="Loading" style={{ display: 'grid', gap: 14, maxWidth: 980 }}>
      <div className="i-skel" style={{ height: 30, width: 220 }} />
      <div className="i-skel" style={{ height: 132 }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
        <div className="i-skel" style={{ height: 88 }} />
        <div className="i-skel" style={{ height: 88 }} />
        <div className="i-skel" style={{ height: 88 }} />
      </div>
    </div>
  );
}

/**
 * Every page of the portal, for one address. The desk draws this once for
 * each open sheet, each with that sheet's own address (components/desk), so
 * a page that is open but not on screen keeps what was on it. A page whose code has not
 * arrived yet holds up its own sheet only, never the desk.
 */
// A new account has a separate registration route below. Only a confirmed
// owner can return to the setup form for an existing business.
function CounterPage() {
  const { bizProfile } = useAuth();
  return businessTypeOf(bizProfile) === 'FUEL' ? <StationDesk /> : <POS />;
}

// A restaurant's bookings are of tables, on a page of their own; old links and notices still name this one.
function ReservationsPage() {
  const { bizProfile } = useAuth();
  const { search } = useLocation();
  return businessTypeOf(bizProfile) === 'RESTAURANT' ? <Navigate to={`/table-bookings${search}`} replace /> : <Reservations />;
}

function BusinessSetup() {
  const { isOwner, isAdminView } = useAuth();
  return isOwner && !isAdminView ? <Onboarding /> : <Navigate to="/" replace />;
}

const BusinessPages = memo(function BusinessPages({ location }) {
  return (
    <Suspense fallback={<SheetLoading />}>
      <Routes location={location}>
        <Route path="/admin-marketplace" element={<AdminMarketplace />} />
        <Route path="/onboarding" element={<GatedRoute route="/onboarding" gate={gateFor("/onboarding")}><BusinessSetup /></GatedRoute>} />
        <Route path="/" element={<GatedRoute route="/" gate={gateFor("/")}>{<Home />}</GatedRoute>} />
        <Route path="/orders" element={<GatedRoute route="/orders" gate={gateFor("/orders")}>{<Orders />}</GatedRoute>} />
        <Route path="/orders/:id" element={<GatedRoute route="/orders/:id" gate={gateFor("/orders/:id")}>{<OrderDetail />}</GatedRoute>} />
        <Route path="/order-report" element={<GatedRoute route="/order-report" gate={gateFor("/order-report")}>{<OrderReport />}</GatedRoute>} />
        <Route path="/products" element={<GatedRoute route="/products" gate={gateFor("/products")}>{<Products />}</GatedRoute>} />
        <Route path="/invoices" element={<GatedRoute route="/invoices" gate={gateFor("/invoices")}>{<Invoices />}</GatedRoute>} />
        <Route path="/payments" element={<GatedRoute route="/payments" gate={gateFor("/payments")}><PaymentsToCheck /></GatedRoute>} />
        <Route path="/payments/:kind/:id" element={<GatedRoute route="/payments" gate={gateFor("/payments")}><PaymentsToCheck /></GatedRoute>} />
        <Route path="/locations" element={<GatedRoute route="/locations" gate={gateFor("/locations")}>{<Locations />}</GatedRoute>} />
        <Route path="/presence/beacons" element={<GatedRoute route="/presence/beacons" gate={gateFor("/presence/beacons")}>{<Beacons />}</GatedRoute>} />
        <Route path="/kyb" element={<GatedRoute route="/kyb" gate={gateFor("/kyb")}>{<KYB />}</GatedRoute>} />
        <Route path="/notifications" element={<GatedRoute route="/notifications" gate={gateFor("/notifications")}>{<Notifications />}</GatedRoute>} />
        <Route path="/messages" element={<GatedRoute route="/messages" gate={gateFor("/messages")}>{<Messages />}</GatedRoute>} />
        <Route path="/team-chat" element={<GatedRoute route="/team-chat" gate={gateFor("/team-chat")}>{<TeamChat />}</GatedRoute>} />
        <Route path="/settings" element={<GatedRoute route="/settings" gate={gateFor("/settings")}>{<Settings />}</GatedRoute>} />
        <Route path="/transit" element={<GatedRoute route="/transit" gate={gateFor("/transit")}>{<TransitTrips />}</GatedRoute>} />
        <Route path="/reservations" element={<GatedRoute route="/reservations" gate={gateFor("/reservations")}>{<ReservationsPage />}</GatedRoute>} />
        <Route path="/table-bookings" element={<GatedRoute route="/table-bookings" gate={gateFor("/table-bookings")}>{<TableBookings />}</GatedRoute>} />
        <Route path="/checkin" element={<GatedRoute route="/checkin" gate={gateFor("/checkin")}>{<CheckIn />}</GatedRoute>} />
        <Route path="/reviews" element={<GatedRoute route="/reviews" gate={gateFor("/reviews")}>{<Reviews />}</GatedRoute>} />
        <Route path="/dine-in" element={<GatedRoute route="/dine-in" gate={gateFor("/dine-in")}>{<DineIn />}</GatedRoute>} />
        <Route path="/guests" element={<GatedRoute route="/guests" gate={gateFor("/guests")}>{<Guests />}</GatedRoute>} />
        <Route path="/marketing" element={<GatedRoute route="/marketing" gate={gateFor("/marketing")}>{<Marketing />}</GatedRoute>} />
        <Route path="/finance" element={<GatedRoute route="/finance" gate={gateFor("/finance")}>{<FinanceV2 />}</GatedRoute>} />
        <Route path="/finance/pnl" element={<GatedRoute route="/finance/pnl" gate={gateFor("/finance/pnl")}>{<FinanceV2 />}</GatedRoute>} />
        <Route path="/finance/expenses" element={<GatedRoute route="/finance/expenses" gate={gateFor("/finance/expenses")}>{<FinanceV2 />}</GatedRoute>} />
        <Route path="/finance/payouts" element={<GatedRoute route="/finance/payouts" gate={gateFor("/finance/payouts")}>{<FinanceV2 />}</GatedRoute>} />
        <Route path="/finance/disputes" element={<GatedRoute route="/finance/disputes" gate={gateFor("/finance/disputes")}>{<FinanceV2 />}</GatedRoute>} />
        <Route path="/showcase" element={<GatedRoute route="/showcase" gate={gateFor("/showcase")}>{<Showcase />}</GatedRoute>} />
        <Route path="/employees" element={<GatedRoute route="/employees" gate={gateFor("/employees")}>{<Employees />}</GatedRoute>} />
        <Route path="/scheduling" element={<GatedRoute route="/scheduling" gate={gateFor("/scheduling")}>{<Scheduling />}</GatedRoute>} />
        <Route path="/payroll" element={<GatedRoute route="/payroll" gate={gateFor("/payroll")}>{<Payroll />}</GatedRoute>} />
        <Route path="/time-off" element={<GatedRoute route="/time-off" gate={gateFor("/time-off")}>{<TimeOff />}</GatedRoute>} />
        <Route path="/hotel-rooms" element={<GatedRoute route="/hotel-rooms" gate={gateFor("/hotel-rooms")}>{<HotelRooms />}</GatedRoute>} />
        <Route path="/fuel-board" element={<GatedRoute route="/fuel-board" gate={gateFor("/fuel-board")}>{<FuelBoard />}</GatedRoute>} />
        <Route path="/hotel-housekeeping" element={<GatedRoute route="/hotel-housekeeping" gate={gateFor("/hotel-housekeeping")}>{<HotelHousekeeping />}</GatedRoute>} />
        <Route path="/hotel-front-desk" element={<GatedRoute route="/hotel-front-desk" gate={gateFor("/hotel-front-desk")}>{<HotelFrontDesk />}</GatedRoute>} />
        <Route path="/hotel-event-entry" element={<GatedRoute route="/hotel-event-entry" gate={gateFor("/hotel-event-entry")}>{<HotelEventEntry />}</GatedRoute>} />
        <Route path="/restaurant-kitchen" element={<GatedRoute route="/restaurant-kitchen" gate={gateFor("/restaurant-kitchen")}>{<RestaurantKitchen />}</GatedRoute>} />
        <Route path="/restaurant-tables" element={<GatedRoute route="/restaurant-tables" gate={gateFor("/restaurant-tables")}>{<RestaurantTables />}</GatedRoute>} />
        <Route path="/restaurant-table-codes" element={<GatedRoute route="/restaurant-table-codes" gate={gateFor("/restaurant-table-codes")}>{<RestaurantTableCodes />}</GatedRoute>} />
        <Route path="/restaurant-reports" element={<GatedRoute route="/restaurant-reports" gate={gateFor("/restaurant-reports")}>{<RestaurantReports />}</GatedRoute>} />
        <Route path="/transit-fleet" element={<GatedRoute route="/transit-fleet" gate={gateFor("/transit-fleet")}>{<TransitFleet />}</GatedRoute>} />
        <Route path="/transit-drivers" element={<GatedRoute route="/transit-drivers" gate={gateFor("/transit-drivers")}>{<TransitDrivers />}</GatedRoute>} />
        <Route path="/transit-counter" element={<GatedRoute route="/transit-counter" gate={gateFor("/transit-counter")}><TransitCounter /></GatedRoute>} />
        <Route path="/transit-manifests" element={<GatedRoute route="/transit-manifests" gate={gateFor("/transit-manifests")}>{<TransitManifests />}</GatedRoute>} />
        <Route path="/transit-cargo" element={<GatedRoute route="/transit-cargo" gate={gateFor("/transit-cargo")}>{<TransitCargo />}</GatedRoute>} />
        <Route path="/restaurant-inventory" element={<GatedRoute route="/restaurant-inventory" gate={gateFor("/restaurant-inventory")}>{<RestaurantInventory />}</GatedRoute>} />
        <Route path="/retail-inventory" element={<GatedRoute route="/retail-inventory" gate={gateFor("/retail-inventory")}>{<RetailInventory />}</GatedRoute>} />
        <Route path="/analytics" element={<GatedRoute route="/analytics" gate={gateFor("/analytics")}>{<Analytics />}</GatedRoute>} />
        <Route path="/pos" element={<GatedRoute route="/pos" gate={gateFor("/pos")}>{<CounterPage />}</GatedRoute>} />
        <Route path="/settings/developer" element={<GatedRoute route="/settings/developer" gate={gateFor("/settings/developer")}>{<Developer />}</GatedRoute>} />
        <Route path="/groups" element={<GatedRoute route="/groups" gate={gateFor("/groups")}>{<BusinessGroups />}</GatedRoute>} />
        <Route path="/settings/messaging" element={<GatedRoute route="/settings/messaging" gate={gateFor("/settings/messaging")}>{<MessagingChannels />}</GatedRoute>} />
        <Route path="/settings/appearance" element={<GatedRoute route="/settings/appearance" gate={gateFor("/settings/appearance")}>{<Appearance />}</GatedRoute>} />
        <Route path="/settings/devices" element={<GatedRoute route="/settings/devices" gate={gateFor("/settings/devices")}>{<PairedPhones />}</GatedRoute>} />
        <Route path="/settings/stays" element={<GatedRoute route="/settings/stays" gate={gateFor("/settings/stays")}>{<StayTerms />}</GatedRoute>} />
        <Route path="/marketing/web-ordering" element={<GatedRoute route="/marketing/web-ordering" gate={gateFor("/marketing/web-ordering")}>{<WebOrdering />}</GatedRoute>} />
        <Route path="/marketing/rewards" element={<GatedRoute route="/marketing/rewards" gate={gateFor("/marketing/rewards")}>{<Rewards />}</GatedRoute>} />
        <Route path="/storefront" element={<GatedRoute route="/storefront" gate={gateFor("/storefront")}>{<StorefrontEditor />}</GatedRoute>} />
        <Route path="/storefront/experience" element={<GatedRoute route="/storefront/experience" gate={gateFor("/storefront/experience")}>{<ExperienceStudio />}</GatedRoute>} />
        <Route path="/storefront/analytics" element={<GatedRoute route="/storefront/analytics" gate={gateFor("/storefront/analytics")}>{<StorefrontAnalytics />}</GatedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
});

/** An admin who has not chosen a business has one page. */
const MarketplaceOnly = memo(function MarketplaceOnly({ location }) {
  return (
    <Suspense fallback={<SheetLoading />}>
      <Routes location={location}>
        <Route path="/admin-marketplace" element={<AdminMarketplace />} />
        <Route path="*" element={<Navigate to="/admin-marketplace" replace />} />
      </Routes>
    </Suspense>
  );
});

const MARKETPLACE_ONLY = ['/admin-marketplace'];
export const renderBusinessPage = (location) => <BusinessPages location={location} />;
const renderMarketplace = (location) => <MarketplaceOnly location={location} />;

export function AppRoutes() {
  const { authed, loading, bizProfile, isAdmin, selectedBusinessId, switching, pendingEntry, clearPendingEntry } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  // ── Dashboard entry across the switching gate ───────────────────────────
  // The marketplace page is unmounted by the switching gate while a context
  // switch runs, so the "enter this business's dashboard" intent is held by
  // the auth contract (pendingEntry) instead of page state. It is honoured
  // only when the switch has fully COMMITTED — selected id set, no
  // transition running — never merely because a switch started or a target
  // was requested. Failures clear the intent, so the operator stays on the
  // marketplace overview with the previous context intact.
  useEffect(() => {
    if (isAdmin && pendingEntry && !switching && selectedBusinessId === pendingEntry) {
      clearPendingEntry();
      navigate('/', { replace: true });
    }
  }, [isAdmin, pendingEntry, switching, selectedBusinessId, clearPendingEntry, navigate]);

  // A reset link opens for everyone, whoever is signed in here.
  if (pathname === '/reset-password') return <Suspense fallback={null}><ResetPassword /></Suspense>;

  if (loading) {
    return (
      <div className="fixed inset-0 flex items-center justify-center" style={{ background: 'var(--bg)' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 border-2 rounded-full animate-spin"
               style={{ borderColor: 'var(--line)', borderTopColor: 'var(--accent)' }} />
          <p className="text-sm" style={{ color: 'var(--text-3)' }}>Loading your portal...</p>
        </div>
      </div>
    );
  }

  if (!authed) {
    return (
      <Suspense fallback={<div className="flex items-center justify-center h-screen" style={{ background: 'var(--bg)' }}><div className="text-sm" role="status" style={{ color: 'var(--text-3)' }}>Loading…</div></div>}>
      <Routes>
        <Route path="/login" element={<GatedRoute route="/login" gate={gateFor("/login")}>{<Login />}</GatedRoute>} />
        <Route path="*" element={<GatedRoute route="*" gate={gateFor("*")}>{<Navigate to="/login" replace />}</GatedRoute>} />
      </Routes>
      </Suspense>
    );
  }

  if (!isAdmin && !bizProfile) {
    return (
      <Suspense fallback={<div className="flex items-center justify-center h-screen" style={{ background: 'var(--bg)' }}><div className="text-sm" role="status" style={{ color: 'var(--text-3)' }}>Loading…</div></div>}>
      <Routes>
        <Route path="/onboarding" element={<Onboarding />} />
        <Route path="*" element={<GatedRoute route="*" gate={gateFor("*")}>{<Navigate to="/onboarding" replace />}</GatedRoute>} />
      </Routes>
      </Suspense>
    );
  }

  // ── Controlled admin business-context transition ──────────────────────────
  // While a switch is in progress NO business page is mounted: pages unmount
  // first, then the query cache is cancelled and cleared, and only after the
  // target profile loads does the new context commit and pages remount. This
  // makes it structurally impossible for business A's in-flight results to be
  // presented under business B.
  if (isAdmin && switching) {
    return (
      <div className="fixed inset-0 flex items-center justify-center" style={{ background: 'var(--bg)' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 border-2 rounded-full animate-spin"
               style={{ borderColor: 'var(--line)', borderTopColor: 'var(--accent)' }} />
          <p className="text-sm" style={{ color: 'var(--text-3)' }} data-testid="admin-switching-screen">
            {switching.waitingForMutations
              ? `Waiting for in-progress business operations before switching to ${switching.targetName}…`
              : `Switching business context to ${switching.targetName}…`}
          </p>
        </div>
      </div>
    );
  }

  // ── Admin without a selected business: the marketplace overview IS the
  // landing surface (fresh login never auto-selects; logout and dead saved
  // selections land here honestly). The business switch stays available.
  if (isAdmin && !selectedBusinessId) {
    return <Layout home="/admin-marketplace" only={MARKETPLACE_ONLY} renderPage={renderMarketplace} />;
  }

  return (
    <Routes>
      <Route path="/seat-map" element={<Navigate to="/transit" replace />} />
      <Route path="*" element={<Layout renderPage={renderBusinessPage} />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <QueryClientProvider client={queryClient}>
          <CediRateProvider>
            <ThemeProvider>
              <Router>
                <AppRoutes />
              </Router>
              <ToastHost />
            </ThemeProvider>
          </CediRateProvider>
        </QueryClientProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
