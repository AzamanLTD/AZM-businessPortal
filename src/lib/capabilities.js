/**
 * What each kind of business has in the portal: the one list.
 *
 * Nothing that belongs to one kind of business may show in another. The
 * bars (src/lib/nav.js), the route guard (src/components/TypeGuardedRoute.jsx),
 * the Today page and its strips, the jump chips and the notification filters
 * all ask this file; none of them keeps a list of its own.
 *
 * Kinds: RESTAURANT is Eat, RETAIL is Shop, HOTEL is Stay, TRANSIT is Ride,
 * FUEL is Fuel; SERVICES and GENERAL are the catch-alls (appointments, and
 * everything else). Real Estate is not a kind: a business that still has it
 * is a hotel (src/lib/businessTypes.js).
 *
 * Two tables:
 *   PAGES    every address of the portal and the kinds that have it
 *   WIDGETS  every figure, card and action of Today and the home strips
 *
 * `ALL` means every kind: the platform's own pages (money, people, orders,
 * storefront, settings, support). A page or widget that is in neither table
 * is unclassified, and src/lib/capabilities.test.js fails until it is added.
 */
import { getBusinessType } from '@/lib/businessTypes';

export const KINDS = ['RESTAURANT', 'RETAIL', 'HOTEL', 'TRANSIT', 'FUEL', 'SERVICES', 'GENERAL'];
export const ALL = 'all';

const EAT = ['RESTAURANT'];
const SHOP = ['RETAIL'];
const STAY = ['HOTEL'];
const RIDE = ['TRANSIT'];
const FUEL = ['FUEL'];
/** Kinds that take bookings for a time: tables, rooms and appointments. */
const BOOKINGS = ['RESTAURANT', 'HOTEL', 'SERVICES'];

/**
 * Every address and who has it. A nested address belongs to the longest
 * address here that it starts with (/finance/pnl is /finance, /orders/42 is
 * /orders), the way the route gates in src/lib/routeGates.js work.
 */
export const PAGES = {
  // The platform: every business has these.
  '/': ALL,
  '/messages': ALL,
  '/team-chat': ALL,
  '/notifications': ALL,
  '/orders': ALL,
  '/order-report': ALL,
  '/invoices': ALL,
  '/payments': ALL,
  '/locations': ALL,
  '/presence/beacons': ALL,
  '/kyb': ALL,
  '/settings': ALL,
  '/settings/appearance': ALL,
  '/settings/devices': ALL,
  '/settings/messaging': ALL,
  '/settings/developer': ALL,
  '/groups': ALL,
  '/finance': ALL,
  '/employees': ALL,
  '/scheduling': ALL,
  '/payroll': ALL,
  '/time-off': ALL,
  '/analytics': ALL,
  '/reviews': ALL,
  '/marketing': ALL,
  '/marketing/web-ordering': ALL,
  '/marketing/rewards': ALL,
  '/showcase': ALL,
  '/storefront': ALL,
  '/storefront/experience': ALL,
  '/storefront/analytics': ALL,
  // Not a business's page: the admin's marketplace and the sign-in and setup flows.
  '/admin-marketplace': ALL,
  '/onboarding': ALL,
  '/login': ALL,

  // Eat: the floor and the kitchen. A hotel that also runs a restaurant is a second business of kind Eat, not a feature of the hotel.
  '/dine-in': EAT,
  '/guests': EAT,
  '/restaurant-inventory': EAT,
  '/restaurant-kitchen': EAT,
  '/restaurant-tables': EAT,
  '/restaurant-table-codes': EAT,
  '/restaurant-reports': EAT,
  '/table-bookings': EAT,

  // Eat, Shop and Fuel sell at a till; the menu or the catalogue is what Eat and Shop sell (Fuel has the till only, for now).
  '/pos': [...EAT, ...SHOP, ...FUEL],
  '/products': ['RESTAURANT', 'RETAIL', 'SERVICES', 'GENERAL'],

  // Fuel: what each station has now and what it costs.
  '/fuel-board': FUEL,

  // Shop: stock, barcodes, suppliers and purchase orders.
  '/retail-inventory': ['RETAIL', 'GENERAL'],

  // Stay: the front desk, the rooms, the stay terms.
  '/hotel-front-desk': STAY,
  '/hotel-event-entry': STAY,
  '/hotel-rooms': STAY,
  '/hotel-housekeeping': STAY,
  '/settings/stays': STAY,

  // Bookings: who takes them, and who checks people in. A restaurant's are of tables: App.jsx sends it on to /table-bookings.
  '/reservations': BOOKINGS,
  '/checkin': ['HOTEL', 'TRANSIT'],

  // Ride: trips, vehicles, drivers, manifests, cargo.
  '/seat-map': RIDE,
  '/transit': RIDE,
  '/transit-fleet': RIDE,
  '/transit-drivers': RIDE,
  '/transit-counter': RIDE,
  '/transit-manifests': RIDE,
  '/transit-cargo': RIDE,
};

/**
 * Today and the home strips: each figure, card and action, and who has it.
 * The id is the one the page draws it with (data-testid, tile id).
 */
export const WIDGETS = {
  // Every business.
  'money-today': ALL,
  'orders-waiting': ALL,
  'orders-disputed': ALL,
  'invoices-unpaid': ALL,
  'payments-to-check': ALL,
  'recent-orders': ALL,
  'revenue-trend': ALL,
  rating: ALL,
  alerts: ALL,
  // Staff start and end their own shift, in every kind of business.
  'my-shift': ALL,

  // Eat.
  kitchen: EAT,
  'sold-out': EAT,
  'floor-preview': EAT,
  tabs: EAT,
  // The tabs to be paid, the counter, and the kitchen's running-low list.
  'tabs-to-pay': EAT,
  'open-the-counter': EAT,
  'low-stock-alerts': EAT,

  // Bookings.
  'reservations-pending': BOOKINGS,
  'check-ins': STAY,

  // Shop.
  'shelf-low': SHOP,
  'low-stock': SHOP,

  // Stay.
  arrivals: STAY,
  departures: STAY,
  'in-house': STAY,
  housekeeping: STAY,

  // Ride.
  'active-trips': RIDE,
  'seats-taken': RIDE,
  'next-departures': RIDE,
  'trip-figures': RIDE,

  // Fuel.
  forecourt: FUEL,
};

/**
 * Every feed Today asks the server for, and who is asked. Asking is part of
 * the page: a kind that has no kitchen is never asked for tickets.
 */
export const FEEDS = {
  kitchen: EAT,
  tabs: EAT,
  soldOut: EAT,
  frontDesk: STAY,
  housekeeping: STAY,
  trips: RIDE,
  lowStock: SHOP,
};

/** The business's kind, from whichever of its fields the server filled (category, businessType, business_type). */
export function businessTypeOf(profile) {
  if (!profile) return 'GENERAL';
  if (typeof profile === 'string') return getBusinessType(profile);
  const fields = [profile.category, profile.businessType, profile.business_type, profile.type];
  for (const field of fields) {
    if (!field) continue;
    const kind = getBusinessType(field);
    if (kind !== 'GENERAL') return kind;
  }
  return 'GENERAL';
}

const has = (kinds, kind) => kinds === ALL || (Array.isArray(kinds) && kinds.includes(kind));

const tidy = (path) => {
  const bare = String(path || '/').split(/[?#]/)[0];
  return (bare.length > 1 ? bare.replace(/\/+$/, '') : bare) || '/';
};

/** The longest listed address an address starts with, or null when it is on no list. */
export function pageKeyOf(path) {
  const p = tidy(path);
  let best = null;
  for (const key of Object.keys(PAGES)) {
    const within = p === key || (key !== '/' && p.startsWith(`${key}/`));
    if (within && (best === null || key.length > best.length)) best = key;
  }
  return best;
}

/** The kinds of business that have an address: ALL, a list, or null when it is unclassified. */
export function kindsOfPage(path) {
  const key = pageKeyOf(path);
  return key === null ? null : PAGES[key];
}

/**
 * Whether a kind of business has this page. An address on no list is not
 * denied here (the capabilities test fails the build for it instead), so a
 * new page is never silently hidden from the kind that owns it.
 */
export function pageAvailable(kind, path) {
  const kinds = kindsOfPage(path);
  return kinds === null ? true : has(kinds, kind);
}

/** Whether a kind of business has a Today figure, card or action. An unknown id is not had. */
export function hasWidget(kind, id) {
  return Object.prototype.hasOwnProperty.call(WIDGETS, id) && has(WIDGETS[id], kind);
}

/** Whether Today asks the server for a feed for this kind. */
export function asksFeed(kind, id) {
  return Object.prototype.hasOwnProperty.call(FEEDS, id) && has(FEEDS[id], kind);
}

/** The pages a kind has, as the list's own addresses. */
export const pagesOf = (kind) => Object.keys(PAGES).filter((key) => has(PAGES[key], kind));

/** What to call the things a business sells on its Products page. */
export function sellingWords(kind) {
  // No business yet (a page drawn before the profile arrives) reads as the menu, as it always has.
  if (!kind || kind === 'RESTAURANT') {
    return {
      lede: 'What you sell: the menu’s sections, each item with its price, and what is sold out.',
      view: 'Menu view', guest: 'Guest view', off: 'Off the menu', allOn: 'All on the menu',
      offLabel: 'off the menu', place: 'menu',
    };
  }
  return {
    lede: 'What you sell: the catalogue’s sections, each item with its price, and what is out of stock.',
    view: 'Catalogue view', guest: 'Customer view', off: 'Not for sale', allOn: 'All for sale',
    offLabel: 'not for sale', place: 'catalogue',
  };
}

/** The rights the server checks for each Today feed (routes/businessOSRoutes.js, dineInRoutes.js). */
export const FEED_RIGHTS = {
  kitchen: 'restaurant.kitchen.view',
  tabs: 'restaurant.dinein.manage',
  soldOut: 'restaurant.menu.view',
  frontDesk: ['hotel.front_desk.manage', 'hotel.guests.view'],
  housekeeping: 'hotel.housekeeping.manage',
  trips: ['transit.trips.view', 'transit.trips.manage'],
  lowStock: 'retail.view',
};

/**
 * Which Today feeds to ask for: a feed this kind has, and this person may read.
 * `may` is the permission check; a feed that is not asked for is false.
 *
 * @param {string} kind
 * @param {(keys: string|string[]) => boolean} may
 */
export function todayFeedsFor(kind, may) {
  return Object.fromEntries(Object.keys(FEEDS).map((id) => [id, asksFeed(kind, id) && Boolean(may(FEED_RIGHTS[id]))]));
}
