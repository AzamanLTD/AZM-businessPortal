import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { pageAvailable } from '@/lib/capabilities';
import { gateFor } from '@/lib/routeGates';
import { TABLE_BOOKINGS_READ } from '@/lib/tableBookings';
import {
  CalendarDays, Clock, ConciergeBell, Fuel, MapPin, Package, Settings, ShoppingBag, Sparkles, Store, Ticket, Truck, UserCheck, Users, Utensils, Bus, Hotel,
} from '@/components/icons';

const TILL = { to: '/pos', till: true, needs: [] };
const ORDERS = { to: '/orders', label: 'Customer orders', needs: [['orders.view', 'orders.manage']] };
const BOOKINGS_READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];

/**
 * The work each kind of business opens Home to do, the most pressing first: the
 * first one a person may open is drawn as the main button. `needs` lists the
 * rights the page's own requests are answered on: every entry must be held, and
 * an entry that is itself a list means any one of them. The page's gate
 * (routeGates.js) and its kinds of business (capabilities.js) are checked too.
 */
export const DAILY_TOOLS = {
  RESTAURANT: [
    { to: '/dine-in', label: 'Counter and tabs', needs: ['restaurant.dinein.manage'] },
    { ...TILL, label: 'Takeaway till' },
    { to: '/restaurant-kitchen', label: 'Kitchen tickets', needs: ['restaurant.kitchen.view'] },
    { to: '/table-bookings', label: 'Table bookings', needs: [TABLE_BOOKINGS_READ] },
    ORDERS,
  ],
  RETAIL: [
    { ...TILL, label: 'Open point of sale' },
    ORDERS,
    { to: '/products', label: 'Products and stock', needs: [['retail.view', 'retail.manage']] },
    // The stock feeds answer retail.view only.
    { to: '/retail-inventory', label: 'Low stock and suppliers', needs: ['retail.view'] },
  ],
  HOTEL: [
    { to: '/hotel-front-desk', label: 'Open front desk', needs: [['hotel.front_desk.manage', 'hotel.guests.view']] },
    { to: '/checkin', label: 'Check in a guest', needs: ['reservations.manage'] },
    { to: '/reservations', label: 'Room bookings', needs: [BOOKINGS_READ] },
    { to: '/hotel-housekeeping', label: 'Housekeeping', needs: ['hotel.housekeeping.manage'] },
  ],
  TRANSIT: [
    { to: '/transit-counter', label: 'Ticket counter', needs: ['transit.counter.sell'] },
    // The page lists its trips from GET /api/business-os/transit/trips, which
    // answers transit.trips.view and not transit.trips.manage. Boarding someone
    // needs transit.manifests.manage; without it the page is only a list.
    {
      to: '/transit-manifests', needs: ['transit.trips.view', 'transit.manifests.view'],
      label: (can) => (can('transit.manifests.manage') ? 'Board passengers' : 'Passenger lists'),
    },
    { to: '/transit', label: 'Open trips', needs: [['transit.trips.view', 'transit.trips.manage']] },
    { to: '/transit-cargo', label: 'Parcels', needs: ['transit.cargo.view'] },
  ],
  // Station operations come first while fuel purchases are unavailable.
  FUEL: [
    { to: '/fuel-board', label: 'Fuel and prices', needs: ['fuel.board.manage'] },
    { to: '/locations', label: 'Station details and hours', needs: ['locations.manage'] },
    // shifts.view is held by every worker, whose own shift is already on Home;
    // the roster is for whoever plans it.
    { to: '/scheduling', label: 'Attendant shifts', needs: ['shifts.view', ['shifts.create', 'shifts.update', 'shifts.publish']] },
    ORDERS,
  ],
};

/**
 * One person's shortcuts, in order.
 *
 * @param {string} type                              kind of business (RESTAURANT, RETAIL, …)
 * @param {(keys: string|string[]) => boolean} can   permission check; a list means any of them
 * @param {{ till?: boolean, owner?: boolean }} [known]  whether the server confirmed a cash till, and whether this is the owner
 */
export function dailyToolsFor(type, can, { till = false, owner = false } = {}) {
  const tools = (DAILY_TOOLS[type] || [])
    .filter((tool) => (!tool.till || till) && tool.needs.every((right) => can(right))
      && can(gateFor(tool.to)?.permission, tool.to) && pageAvailable(type, tool.to))
    .map(({ to, label }) => ({ to, label: typeof label === 'function' ? label(can) : label }));
  return owner ? [...tools, { to: '/onboarding', label: 'Business setup' }] : tools;
}

export function useDailyTools(type) {
  const { isAdminView, bizProfile, user } = useAuth();
  const { hasPermission, isOwner, canUseTill } = usePermission();
  const isTheOwner = isOwner && !isAdminView;
  const canUse = (permission, area) => !permission || isOwner || hasPermission(permission, area);
  const canSell = !isAdminView && (type === 'RETAIL' || type === 'RESTAURANT')
    && canUse('orders.manage', '/pos')
    && ((type === 'RETAIL' && !isOwner && canUseTill === true)
      || canUse(['retail.view', 'retail.manage', 'restaurant.menu.view', 'restaurant.menu.manage']));
  const settlement = useQuery({
    queryKey: ['pos-settlement', bizProfile?.id, 'home', user?.id], placeholderData: () => undefined,
    queryFn: () => request('/api/business-os/pos/settlement', { headers: { 'x-azaman-business': bizProfile?.id } }),
    enabled: canSell, staleTime: 60_000, retry: false,
  });
  const cash = canSell && !settlement.isError && settlement.data?.success === true && settlement.data.available === true && settlement.data?.currency === 'GHS'
    && Array.isArray(settlement.data.methods) && settlement.data.methods.includes('CASH');
  return isAdminView ? [] : dailyToolsFor(type, canUse, { till: cash, owner: isTheOwner });
}

/** Each tool's own picture, the same as in the menu of the page it opens. */
const PICTURES = {
  '/dine-in': ConciergeBell, '/pos': Store, '/restaurant-kitchen': Utensils, '/table-bookings': CalendarDays, '/orders': ShoppingBag,
  '/products': Package, '/retail-inventory': Package, '/hotel-front-desk': Hotel, '/checkin': UserCheck, '/reservations': CalendarDays, '/hotel-housekeeping': Sparkles,
  '/transit-counter': Ticket, '/transit-manifests': Users, '/transit': Bus, '/transit-cargo': Truck,
  '/fuel-board': Fuel, '/locations': MapPin, '/scheduling': Clock, '/onboarding': Settings,
};

/** The day's tools: pills on a wide screen; on a phone, a picture with its name under it. */
export function DailyTools({ shortcuts }) {
  if (!shortcuts.length) return null;
  return (
    <nav aria-label="Daily tools" className="daily-tools">
      {shortcuts.map(({ to, label }, i) => {
        const Picture = PICTURES[to] || Store;
        return (
          <Link key={to} to={to} className="daily-tool" data-first={i === 0 || undefined}>
            <span className="daily-tool__picture"><Picture size={20} strokeWidth={1.75} aria-hidden /></span>
            <span className="daily-tool__name">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
