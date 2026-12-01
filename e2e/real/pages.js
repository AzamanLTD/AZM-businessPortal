// e2e/real/pages.js
// The pages of the menu (src/lib/nav.js), by the kind of business that has
// them, and what each must show from the server's own answers.

import { HOTEL, RESTAURANT, TRANSIT } from './accounts.js';

/** Pages every business has. */
export const COMMON = [
  '/', '/notifications', '/messages', '/reservations', '/orders', '/invoices', '/products', '/retail-inventory', '/reviews',
  '/finance', '/finance/pnl', '/finance/expenses', '/finance/payouts', '/finance/disputes',
  '/employees', '/scheduling', '/payroll', '/time-off',
  '/storefront', '/storefront/experience', '/storefront/analytics', '/marketing/web-ordering', '/marketing', '/analytics', '/showcase',
  '/settings', '/settings/appearance', '/locations', '/groups', '/settings/messaging', '/settings/developer', '/kyb',
];

/** Pages of one kind of business. */
export const OWN = {
  [RESTAURANT]: ['/restaurant-kitchen', '/restaurant-tables', '/pos', '/restaurant-inventory', '/dine-in', '/guests'],
  [HOTEL]: ['/hotel-front-desk', '/checkin', '/hotel-housekeeping', '/hotel-rooms', '/settings/stays', '/restaurant-inventory', '/dine-in'],
  [TRANSIT]: ['/transit-fleet', '/transit', '/transit-drivers', '/transit-manifests', '/transit-cargo'],
};

const list = (answer, key) => (Array.isArray(answer?.[key]) ? answer[key] : Array.isArray(answer?.data?.[key]) ? answer.data[key] : []);
const first = (rows, n = 5) => rows.slice(0, n);

/**
 * For a page and the answers it was given (answered(method, pattern)), the
 * values from those answers that must be on the screen. Only where the
 * caller was answered: a refused feed has its own check (expectHonestPage).
 */
export const FIGURES = {
  '/orders': (answered) => first(list(answered('GET', /^\/api\/business\/orders\?/), 'orders')).map((o) => o.orderNumber),
  '/invoices': (answered) => first(list(answered('GET', /^\/api\/business\/invoices\?/), 'invoices')).map((i) => i.invoiceRef || i.invoiceNumber),
  '/products': (answered) => first(list(answered('GET', /^\/api\/business\/products\?/), 'products')).map((p) => p.name),
  '/employees': (answered) => first(list(answered('GET', /^\/api\/business-os\/employees$/), 'employees')).map((e) => e.title).filter(Boolean),
  '/notifications': (answered) => first(list(answered('GET', /^\/api\/business\/notifications$/), 'notifications'), 3).map((n) => n.title),
  '/reviews': (answered) => first(list(answered('GET', /^\/api\/business-os\/marketing\/reviews/), 'reviews'), 3).map((r) => r.comment),
  '/hotel-rooms': (answered) => first(list(answered('GET', /^\/api\/business-os\/hotel\/rooms$/), 'rooms')).map((r) => r.roomNumber),
  '/transit-fleet': (answered) => first(list(answered('GET', /^\/api\/business-os\/transit\/fleet$/), 'fleet')).map((v) => v.licensePlate),
  '/transit': (answered) => first(list(answered('GET', /^\/api\/marketplace\/business\/trips$/), 'trips')).map((t) => t.routeName),
  '/locations': (answered) => first(list(answered('GET', /^\/api\/business\/locations$/), 'locations')).map((l) => l.label),
};
