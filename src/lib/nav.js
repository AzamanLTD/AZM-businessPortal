/**
 * The portal's map: the one list every bar is drawn from.
 *
 * Three levels, each with one bar of its own:
 *
 *   category   the bar at the bottom (Home, Operations, Money, People, Growth).
 *              Settings is a category too, opened from the account menu.
 *   section    the bar along the top: the parts of a category.
 *   view       the bar at the side: the pages of a section, when it has more
 *              than one.
 *
 * In code a category is a "domain", its sections are its "groups" and their
 * pages are "items": the same shape the jump palette and the page registry
 * (components/desk/pages.js) read.
 *
 * `perm` is the exact key the server's requirePermission() checks for that
 * page; `ownerOnly` marks pages the server answers for the owner only.
 * `answered` marks a page whose rights only the server knows (a branch named by
 * the owner counts too): the owner has it, anyone else once the server has given
 * them the count of that name.
 * Which kinds of business have a page is src/lib/capabilities.js, the one
 * list: a page it does not give a kind is never in that kind's bars, however
 * it is placed here. `vertical` on a section or page is only where it is
 * drawn (so a page two sections could hold is not listed twice);
 * the nav test fails when it names a kind that does not have the page.
 * Hiding a page here only spares a person a refusal: the server decides either way.
 */

import {
  BarChart3, Banknote, BedDouble, Bell, Boxes, Building2, Bus, CalendarCheck, CalendarClock, CheckCheck,
  ChefHat, ClipboardList, ConciergeBell, Fuel, House, LayoutDashboard, LineChart,
  Megaphone, MessageCircle, MessageSquare, Package, Palette, Plane, QrCode, Radar, Receipt, Route, Scale,
  Settings, ShieldCheck, Smartphone, Sparkles, Star, Store, Ticket, TrendingUp, Truck, UserCog,
  Users, UtensilsCrossed, Wallet, WandSparkles, Webhook,
} from '@/components/icons';
import { pageAvailable } from '@/lib/capabilities';
import { TABLE_BOOKINGS_READ } from '@/lib/tableBookings';

const RESERVATIONS_READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
const ORDERS_READ = ['orders.view', 'orders.manage'];
const reservations = { to: '/reservations', label: 'Reservations', icon: CalendarCheck, perm: RESERVATIONS_READ };
const orders = { to: '/orders', label: 'Orders', icon: Receipt, perm: ORDERS_READ };
const stockLevels = { to: '/retail-inventory', label: 'Stock', icon: Boxes, perm: 'retail.view', vertical: ['RETAIL', 'GENERAL'] };
const CATALOGUE_READ = ['restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage'];
/** What a restaurant sells is its menu; what anyone else sells is its products. */
const menu = { to: '/products', label: 'Menu', icon: UtensilsCrossed, perm: CATALOGUE_READ };
const catalogue = { to: '/products', label: 'Products', icon: Package, perm: CATALOGUE_READ };
const stock = { to: '/restaurant-inventory', label: 'Stock', icon: Boxes, perm: 'restaurant.inventory.view' };
const tabs = { to: '/dine-in', label: 'Tabs', icon: ChefHat, perm: 'restaurant.dinein.manage' };

export const DOMAINS = [
  {
    id: 'home', label: 'Home', icon: House, verticals: null,
    groups: [
      { id: 'today', label: 'Today', icon: LayoutDashboard, items: [
        { to: '/', label: 'Today', icon: LayoutDashboard },
      ] },
      { id: 'messages', label: 'Messages', icon: MessageSquare, items: [
        { to: '/messages', label: 'Messages', icon: MessageSquare, perm: 'customers.messages' },
      ] },
      // Private messages between colleagues, apart from the customers' chats. No
      // right is needed: working at the business is enough (businessOSTeamChatRoutes).
      { id: 'team-chat', label: 'Team chat', icon: MessageCircle, waitingNoun: 'unread', items: [
        { to: '/team-chat', label: 'Team chat', icon: MessageCircle, count: 'teamChat' },
      ] },
      // Staff get the notices of the work they hold a right for (services/businessNoticeReaders on the backend).
      { id: 'notifications', label: 'Notifications', icon: Bell, items: [
        { to: '/notifications', label: 'Notifications', icon: Bell, count: 'notifications', perm: 'notifications.view' },
      ] },
    ],
  },
  {
    // The day's work. Which sections there are depends on the kind of
    // business; the order below is the order each kind sees them in.
    id: 'operations', label: 'Operations', icon: Store,
    iconFor: { HOTEL: ConciergeBell, RESTAURANT: UtensilsCrossed, TRANSIT: Bus },
    verticals: null,
    groups: [
      { id: 'front-desk', label: 'Front desk', icon: ConciergeBell, vertical: ['HOTEL'], items: [
        { to: '/hotel-front-desk', label: 'Front desk', icon: ConciergeBell, perm: ['hotel.front_desk.manage', 'hotel.guests.view'] },
        { to: '/hotel-event-entry', label: 'Event entry', icon: QrCode, perm: 'hotel.events.admit' },
        { to: '/checkin', label: 'Check-in', icon: ClipboardList, perm: 'reservations.manage' },
      ] },
      { id: 'stays', label: 'Reservations', icon: CalendarCheck, vertical: ['HOTEL'], items: [reservations] },
      { id: 'rooms', label: 'Rooms', icon: BedDouble, vertical: ['HOTEL'], items: [
        { to: '/hotel-rooms', label: 'Rooms', icon: BedDouble, perm: 'hotel.rooms.view' },
        { to: '/hotel-housekeeping', label: 'Housekeeping', icon: Sparkles, perm: 'hotel.housekeeping.manage' },
      ] },

      { id: 'till', label: 'Till', icon: Store, vertical: ['RESTAURANT', 'RETAIL', 'FUEL'], items: [
        { to: '/fuel-board', label: 'Fuel and prices', icon: Fuel, perm: 'fuel.board.manage', vertical: ['FUEL'] },
        { to: '/pos', label: 'Point of sale', icon: Store, perm: 'orders.manage' },
      ] },

      { id: 'trips', label: 'Trips', icon: Route, vertical: ['TRANSIT'], items: [
        { to: '/transit', label: 'Trips', icon: Route, perm: ['transit.trips.view', 'transit.trips.manage'] },
        { to: '/transit-counter', label: 'Ticket counter', icon: Bus, perm: 'transit.counter.sell' },
        { to: '/transit-manifests', label: 'Manifests', icon: ClipboardList, perm: 'transit.manifests.view' },
      ] },
      { id: 'fleet', label: 'Fleet', icon: Bus, vertical: ['TRANSIT'], items: [
        { to: '/transit-fleet', label: 'Vehicles', icon: Bus, perm: 'transit.fleet.view' },
        { to: '/transit-drivers', label: 'Drivers', icon: UserCog, perm: 'transit.drivers.manage' },
      ] },
      { id: 'cargo', label: 'Cargo', icon: Truck, vertical: ['TRANSIT'], items: [
        { to: '/transit-cargo', label: 'Cargo', icon: Package, perm: 'transit.cargo.view' },
      ] },

      { id: 'orders', label: 'Orders', icon: Receipt, items: [
        orders,
        { to: '/order-report', label: 'Daily report', icon: BarChart3, perm: ORDERS_READ },
        { ...reservations, vertical: ['SERVICES'] },
      ] },

      { id: 'floor', label: 'Floor', icon: ClipboardList, vertical: ['RESTAURANT'], items: [
        { to: '/restaurant-tables', label: 'Floor plan', icon: ClipboardList, perm: 'restaurant.tables.manage' },
        tabs,
        { to: '/table-bookings', label: 'Bookings', icon: CalendarCheck, perm: TABLE_BOOKINGS_READ },
        { to: '/restaurant-table-codes', label: 'Table codes', icon: QrCode, perm: 'restaurant.tables.manage' },
        { to: '/restaurant-reports', label: 'Reports', icon: BarChart3, perm: ['restaurant.reports.view', 'analytics.view'] },
      ] },
      { id: 'kitchen', label: 'Kitchen', icon: ChefHat, vertical: ['RESTAURANT'], items: [
        { to: '/restaurant-kitchen', label: 'Kitchen', icon: ChefHat, perm: 'restaurant.kitchen.view' },
      ] },
      { id: 'stock', label: 'Stock', icon: Boxes, vertical: ['RESTAURANT'], items: [stock, menu] },
      { id: 'products', label: 'Products', icon: Package, vertical: ['RETAIL', 'SERVICES', 'GENERAL'], items: [catalogue, stockLevels] },
    ],
  },
  {
    id: 'money', label: 'Money', icon: Wallet, verticals: null,
    groups: [
      { id: 'overview', label: 'Overview', icon: Wallet, items: [
        { to: '/finance', label: 'Overview', icon: Wallet, perm: 'finance.view' },
      ] },
      // What customers paid the business directly, waiting for its answer (/api/external-payments/bills).
      { id: 'payments', label: 'Payments to check', icon: CheckCheck, waitingNoun: 'to check', items: [
        { to: '/payments', label: 'Payments to check', icon: CheckCheck, count: 'paymentsToCheck', answered: 'paymentsToCheck' },
      ] },
      { id: 'pnl', label: 'Profit and loss', icon: LineChart, items: [
        { to: '/finance/pnl', label: 'Profit and loss', icon: LineChart, perm: 'finance.view' },
      ] },
      { id: 'expenses', label: 'Expenses', icon: Receipt, items: [
        { to: '/finance/expenses', label: 'Expenses', icon: Receipt, perm: 'finance.view' },
      ] },
      { id: 'payouts', label: 'Payouts', icon: Banknote, items: [
        { to: '/finance/payouts', label: 'Payouts', icon: Banknote, perm: 'finance.view', action: 'businessPayout' },
      ] },
      { id: 'invoices', label: 'Invoices', icon: Receipt, items: [
        { to: '/invoices', label: 'Invoices', icon: Receipt, perm: ['invoices.view', 'invoices.manage'] },
      ] },
      // The disputed orders: GET /api/business/orders?status=DISPUTED (businessOrderController ORDER_READ).
      { id: 'disputes', label: 'Disputes', icon: Scale, items: [
        { to: '/finance/disputes', label: 'Disputes', icon: Scale, perm: ORDERS_READ },
      ] },
    ],
  },
  {
    id: 'people', label: 'People', icon: Users, verticals: null,
    groups: [
      { id: 'team', label: 'Team', icon: Users, items: [
        { to: '/employees', label: 'Team', icon: Users, perm: 'employees.view' },
      ] },
      { id: 'shifts', label: 'Shifts', icon: CalendarClock, items: [
        { to: '/scheduling', label: 'Schedule', icon: CalendarClock, perm: 'shifts.view' },
        { to: '/time-off', label: 'Time off', icon: Plane, perm: 'shifts.view' },
      ] },
      { id: 'payroll', label: 'Payroll', icon: Banknote, items: [
        { to: '/payroll', label: 'Payroll', icon: Banknote, perm: 'payroll.view' },
      ] },
      // The guest book is the dining room's: capabilities.js gives it to restaurants only.
      { id: 'guests', label: 'Guests', icon: Users, items: [
        { to: '/guests', label: 'Guest book', icon: Users, perm: 'restaurant.dinein.manage' },
      ] },
    ],
  },
  {
    id: 'growth', label: 'Growth', icon: TrendingUp, verticals: null,
    groups: [
      { id: 'storefront', label: 'Storefront', icon: Store, items: [
        { to: '/storefront', label: 'Editor', icon: Store, perm: 'storefront.manage' },
        { to: '/storefront/experience', label: 'Experience studio', icon: WandSparkles, perm: 'storefront.manage' },
        { to: '/storefront/analytics', label: 'Traffic', icon: LineChart, perm: 'storefront.manage' },
      ] },
      { id: 'marketing', label: 'Marketing', icon: Megaphone, items: [
        { to: '/marketing', label: 'Campaigns', icon: Megaphone, perm: ['marketing.view', 'marketing.promotions.manage', 'followers.broadcast', 'marketing.publish'] },
        { to: '/marketing/web-ordering', label: 'Store link', icon: Store, perm: 'marketing.view' },
        { to: '/marketing/rewards', label: 'Rewards', icon: Ticket, perm: ['marketing.view', 'marketing.promotions.manage', 'orders.manage'] },
      ] },
      { id: 'reviews', label: 'Reviews', icon: Star, items: [
        { to: '/reviews', label: 'Reviews', icon: Star, perm: ['marketing.view', 'reviews.view', 'reviews.respond'] },
      ] },
      { id: 'showcase', label: 'Showcase', icon: Sparkles, items: [
        { to: '/showcase', label: 'Showcase', icon: Sparkles, perm: ['marketing.view', 'marketing.publish', 'showcase.manage', 'storefront.manage'] },
      ] },
      { id: 'analytics', label: 'Analytics', icon: LineChart, items: [
        { to: '/analytics', label: 'Analytics', icon: LineChart, perm: 'analytics.view' },
      ] },
    ],
  },
  {
    // Not in the bottom bar: opened from the account menu.
    id: 'settings', label: 'Settings', icon: Settings, verticals: null, bar: false,
    groups: [
      { id: 'business', label: 'Business', icon: Building2, items: [
        { to: '/settings', label: 'Profile and brand', icon: Settings },
        { to: '/settings/appearance', label: 'Appearance', icon: Palette },
        { to: '/onboarding', label: 'Business setup', icon: ClipboardList, ownerOnly: true },
        { to: '/locations', label: 'Locations', icon: Building2, perm: 'locations.manage' },
        // Azaman Presence: register and rotate the Bluetooth beacons of each location.
        { to: '/presence/beacons', label: 'Beacons', icon: Radar, perm: 'presence.beacons.manage' },
        { to: '/groups', label: 'Business groups', icon: Building2 },
      ] },
      { id: 'platform', label: 'Platform', icon: Webhook, items: [
        { to: '/settings/stays', label: 'Stays and check-in', icon: BedDouble, perm: 'settings.manage' },
        { to: '/settings/devices', label: 'Paired phones', icon: Smartphone, perm: 'devices.manage' },
        // Messaging (/settings/messaging) comes back when messages can leave from a
        // business's own WhatsApp or text account.
        { to: '/settings/developer', label: 'Developer', icon: Webhook, perm: 'settings.manage' },
        { to: '/kyb', label: 'Verification', icon: ShieldCheck, ownerOnly: true },
      ] },
    ],
  },
];

/**
 * The map, cut to what one person may see. Bars, the jump palette and the
 * page registry all read this; none of them re-derives who may see what.
 *
 * An admin looking in sees every page the business has: the ones the server
 * would refuse them stay listed and are switched off, with the reason, by the
 * desk (src/lib/adminContract.js). Hiding them would pretend the business has
 * no such page.
 *
 * A page about a money action (`action`) is on the map only while the server
 * runs that action (src/lib/moneyActions.js): today a business is paid by its
 * customers directly, so there is nothing to pay out. The address still opens.
 */
export function resolveNav({ businessType, hasPermission, isOwner, isAdminView = false, counts = {}, moneyActions = {} }) {
  const allow = (n) =>
    (!n.vertical || n.vertical.includes(businessType)) &&
    (!n.to || pageAvailable(businessType, n.to)) &&
    (!n.action || moneyActions[n.action] === true) &&
    (n.ownerOnly ? (isOwner || isAdminView) : true) &&
    (!n.answered || isOwner || isAdminView || counts[n.answered] !== undefined) &&
    (!n.perm || isOwner || isAdminView || hasPermission(n.perm, n.to));

  return DOMAINS
    .filter(allow)
    .map((d) => ({
      ...d,
      icon: d.iconFor?.[businessType] || d.icon,
      groups: d.groups
        .filter(allow)
        .map((g) => ({
          ...g,
          label: businessType === 'FUEL' && g.id === 'till' ? 'Stations' : g.label,
          items: g.items.filter(allow).map((i) => ({ ...i, label: businessType === 'FUEL' && i.to === '/pos' ? 'Station desk' : i.label, badge: i.count ? counts[i.count] : undefined })),
        }))
        .filter((g) => g.items.length),
    }))
    // A category with nothing this person may open is not shown at all: a
    // bar never offers a place that only says "no".
    .filter((d) => d.groups.length);
}

const tidy = (path) => (path.length > 1 ? path.replace(/\/+$/, '') : path) || '/';
const within = (path, to) => path === to || (to !== '/' && path.startsWith(`${to}/`));

/**
 * Where an address is on the map: its category, its section and the page.
 * The longest page address it starts with wins, so /finance/pnl is Profit and
 * loss and not Overview, and /orders/42 is Orders. Null when the address is
 * on no bar (a page reached only by a link).
 *
 * @param {Array<any>} nav   a resolved map (resolveNav)
 * @param {string} pathname
 */
export function locate(nav, pathname) {
  const path = tidy(String(pathname || '/').split(/[?#]/)[0]);
  let best = null;
  nav.forEach((category) => category.groups.forEach((section) => section.items.forEach((item) => {
    if (within(path, item.to) && (!best || item.to.length > best.item.to.length)) best = { category, section, item };
  })));
  return best;
}

/** The categories the bottom bar shows (Settings opens from the account menu). */
export const barCategories = (nav) => nav.filter((d) => d.bar !== false);

/** Where a section opens: its first page this person may open. */
export function sectionHref(section, refusal) {
  const open = section.items.find((i) => !refusal?.(i.to));
  return open ? open.to : null;
}
