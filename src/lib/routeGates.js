// Route-level access mirrors of the backend contract (current AZM-backend
// main). Keys are exactly what requirePermission() enforces on each surface;
// ownerOnly marks surfaces the backend scopes by business ownership
// (controllers resolve the business via _ownedProfile). The gate renders a
// clear refusal on direct URL access; unknown permission state renders the
// page (the server still refuses every mutation it must).
export const ROUTE_GATES = [
  // The Disputes tab lists the disputed orders (GET /api/business/orders?status=DISPUTED),
  // which the server answers on businessOrderController ORDER_READ, not
  // finance.view. gateFor takes the longest matching path, so this wins over /finance.
  { path: '/finance/disputes',    permission: ['orders.view', 'orders.manage'] },
  { path: '/finance',             permission: 'finance.view' },
  // Staff holding a read right are answered (businessOrderController
  // ORDER_READ, businessProductController PRODUCT_READ).
  { path: '/orders',              permission: ['orders.view', 'orders.manage'] },
  { path: '/order-report',        permission: ['orders.view', 'orders.manage'] },
  { path: '/products',            permission: ['restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage'] },
  // Staff with reservation or front-desk rights act for the business
  // (backend services/businessActor): the list is answered to any of
  // reservationController RESERVATION_READ (businessRoutes.js:58).
  { path: '/reservations',        permission: ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'] },
  // businessInvoiceController INVOICE_READ.
  { path: '/invoices',           permission: ['invoices.view', 'invoices.manage'] },
  { path: '/locations',          permission: 'locations.manage' },
  // Azaman Presence: the beacons of each location (routes/businessOS presence, requirePermission).
  { path: '/presence/beacons',   permission: 'presence.beacons.manage' },
  { path: '/notifications',      permission: 'notifications.view' },
  { path: '/checkin',            permission: 'reservations.manage' },
  { path: '/onboarding',         ownerOnly: true },
  { path: '/kyb',                ownerOnly: true },
  { path: '/employees',          permission: 'employees.view' },
  { path: '/scheduling',        permission: 'shifts.view' },
  { path: '/payroll',            permission: 'payroll.view' },
  { path: '/time-off',           permission: 'shifts.view' },
  { path: '/pos',                permission: 'orders.manage' },
  { path: '/dine-in',            permission: 'restaurant.dinein.manage' },
  { path: '/guests',            permission: 'restaurant.dinein.manage' },
  { path: '/restaurant-tables',   permission: 'restaurant.tables.manage' },
  { path: '/restaurant-table-codes', permission: 'restaurant.tables.manage' },
  // GET /api/dine-in/reports answers the reports right or analytics.
  { path: '/restaurant-reports',  permission: ['restaurant.reports.view', 'analytics.view'] },
  // routes/dineInRoutes.js bookingsRead.
  { path: '/table-bookings',     permission: ['reservations.view', 'reservations.manage', 'restaurant.tables.manage', 'restaurant.floor.serve'] },
  { path: '/restaurant-kitchen',  permission: 'restaurant.kitchen.view' },
  { path: '/restaurant-inventory', permission: 'restaurant.inventory.view' },
  { path: '/retail-inventory',    permission: 'retail.view' },
  { path: '/hotel-rooms',         permission: 'hotel.rooms.view' },
  { path: '/hotel-housekeeping',  permission: 'hotel.housekeeping.manage' },
  { path: '/fuel-board',          permission: 'fuel.board.manage' },
  { path: '/hotel-front-desk', permission: ['hotel.front_desk.manage', 'hotel.guests.view'] },
  { path: '/hotel-event-entry', permission: 'hotel.events.admit' },
  // The trips list answers either trip right (marketplaceController listMyTransitTrips).
  { path: '/transit',             permission: ['transit.trips.view', 'transit.trips.manage'] },
  { path: '/transit-fleet',       permission: 'transit.fleet.view' },
  { path: '/transit-drivers',     permission: 'transit.drivers.manage' },
  { path: '/transit-counter',     permission: 'transit.counter.sell' },
  { path: '/transit-manifests',   permission: 'transit.manifests.view' },
  { path: '/transit-cargo',       permission: 'transit.cargo.view' },
  // Web ordering reads marketing.view only (the longer path wins over /marketing).
  { path: '/marketing/web-ordering', permission: 'marketing.view' },
  // Rewards: the program is read with marketing.view or promotions.manage, the till
  // also answers orders.manage (routes/storeRewardsRoutes.js), so any of the three opens the page.
  { path: '/marketing/rewards', permission: ['marketing.view', 'marketing.promotions.manage', 'orders.manage'] },
  { path: '/marketing', permission: ['marketing.view', 'marketing.promotions.manage', 'followers.broadcast', 'marketing.publish'] },
  { path: '/showcase', permission: ['marketing.view', 'marketing.publish', 'showcase.manage', 'storefront.manage'] },
  // Reviews: the list, replies and disputes are on /api/business-os (staff with
  // a review right); sharing a review as a story stays with the owner.
  { path: '/reviews', permission: ['marketing.view', 'reviews.view', 'reviews.respond'] },
  // Customer chats are private: staff need "Read and answer customer messages".
  { path: '/messages', permission: 'customers.messages' },
  { path: '/analytics',          permission: 'analytics.view' },
  { path: '/storefront',          permission: 'storefront.manage' },
  // Settings surfaces: messaging-config mutations require settings.manage
  // (businessOSRoutes); the developer screen is mock-only until the backend
  // security fix lands, so it mirrors the same settings contract as UX.
  { path: '/settings/messaging',  permission: 'settings.manage' },
  // A hotel's stay terms: anyone acting for the business reads them; the
  // page lets only settings.manage save (as the backend does).
  { path: '/settings/stays',      permission: 'settings.manage' },
  { path: '/settings/devices',    permission: 'devices.manage' },
  { path: '/settings/developer',  permission: 'settings.manage' },
];

/** Whether a gate's path covers this path: itself, a nested route, or itself with a query. */
const covers = (gatePath, path) => path === gatePath || path.startsWith(`${gatePath}/`) || path.startsWith(`${gatePath}?`);

/**
 * The gate for a path among these gates: the longest gate path that covers it,
 * so nested routes (/finance/payouts, /orders/:id, /storefront/experience)
 * inherit their parent's backend contract and a more specific gate
 * (/finance/disputes) wins whatever its place in the list.
 */
export function gateIn(gates, path) {
  let best = null;
  for (const g of gates) {
    if (covers(g.path, path) && (!best || g.path.length > best.path.length)) best = g;
  }
  return best;
}

export function gateFor(path) {
  return gateIn(ROUTE_GATES, path);
}
