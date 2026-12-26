// e2e/standin/growth.js
// =============================================================================
// A stand-in server for the growth and settings pages: analytics, marketing,
// showcase, web ordering, storefront analytics, settings (and its tabs),
// locations, business groups, messaging channels, developer and verification.
//
// It answers AS THE SERVER DOES, not as a page would like: the same envelopes,
// field names, enum values and refusals, each named beside the route. A page
// that reads something the server does not send reads nothing here either.
// When a route changes, change it here. Test infrastructure only.
//
// Routes the real server answers with a fault (a Prisma enum or field the
// schema lacks, a value the JWT never carries) answer with that fault. Two
// switches let you see the page with the data it was written for:
//   ?ideal      the faulted routes answer as they would if the fault were fixed
//               (marketing broadcasts, storefront analytics)
//   ?nochurn    the predictive feed sends no churn list (see Analytics.jsx)
//   ?kyb=PENDING|REJECTED|UNVERIFIED|VERIFIED   the business's verification state
//
// ?fail=<feed> turns every route of that feed into a 500. Feeds: analytics,
// public-locations, promotions, promo-write, ads, ads-write, followers, broadcasts, showcase, showcase-write,
// versions, storefront, sfanalytics, tables, rooms, routes, profile, oracle,
// locations, location-write, loctables, exceptions, groups, msg-config,
// msg-prefs, msg-stats, msg-write, templates, team, team-write, notif-prefs,
// audit, settings-write, kyb, kyb-write.
//
// Data is deterministic (no Math.random). Anything not traceable to the backend
// code is said so in a comment beside it.
// =============================================================================

import { ok, created, refused, notFound, invalid, daysAgo, hoursAgo, minutesAgo, pick, PEOPLE } from './kit.js';

const DAY = 86_400_000;

// ── Small helpers ────────────────────────────────────────────────────────────

/** A uuid-looking id that is the same on every load. */
const uuid = (n) => {
  let x = (Math.imul(n + 7, 2654435761) >>> 0) || 1;
  const next = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x.toString(16).padStart(8, '0'); };
  const a = next(); const b = next(); const c = next(); const d = next();
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-8${c.slice(1, 4)}-${c.slice(4)}${d}`;
};
/** A Prisma Decimal reaches the client as a JSON number (Prisma.Decimal.prototype.toJSON, src/config/baseServices.js), rounded to the column's scale. */
const dec = (n, places) => Number(Number(n).toFixed(places));
/** A @db.Date column serialises as midnight UTC. */
const dateOnly = (offset) => {
  const d = new Date(Date.now() + offset * DAY);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString();
};
const params = (url) => new URL(url, 'http://stand-in.local').searchParams;
const pathOf = (url) => String(url || '').replace(/^https?:\/\/[^/]+/, '');
const username = (name) => name.toLowerCase().replace(/[^a-z]+/g, '.');
const clone = (v) => JSON.parse(JSON.stringify(v));

const fail = (status, message, extra = {}) => ({ status, body: { success: false, message, ...extra } });
/** middleware/requirePermission.js: the refusal for a caller who holds none of the keys. */
const denied = (keys) => ({
  status: 403,
  body: {
    success: false,
    message: `You do not have permission to perform this action. Required: ${keys.join(' or ')}`,
    requiredPermission: keys.length === 1 ? keys[0] : keys,
  },
});
/** The default of index.js: a path no router answers. */
const endpointMissing = (url) => ({ status: 404, body: { success: false, error: 'Endpoint not found', path: pathOf(url) } });
/** A Prisma validation error as the wrap() helpers pass it on: 400 with the engine's own text (the text here is approximate). */
const prismaFault = (call, detail) => ({
  status: 400,
  body: { success: false, message: `\nInvalid \`prisma.${call}()\` invocation:\n\n${detail}` },
});

// ── The permission catalogue (config/permissionTemplates.js, copied) ─────────
const K = (key, label, module) => ({ key, label, module });
const PERMISSION_KEYS = {
  governance: [K('settings.manage', 'Manage business settings', 'Governance'), K('locations.manage', 'Manage locations', 'Governance'), K('audit.view', 'View activity log', 'Governance')],
  employees: [
    K('employees.view', 'View employees', 'Workforce'), K('employees.create', 'Add employees', 'Workforce'),
    K('employees.update', 'Edit employees', 'Workforce'), K('employees.terminate', 'Terminate employees', 'Workforce'),
    K('employees.permissions', 'Change permissions', 'Workforce'),
  ],
  shifts: [
    K('shifts.view', 'View schedules', 'Workforce'), K('shifts.create', 'Create shifts', 'Workforce'),
    K('shifts.publish', 'Publish schedules', 'Workforce'), K('shifts.update', 'Edit shifts', 'Workforce'),
    K('shifts.delete', 'Delete shifts', 'Workforce'), K('shifts.approve_swap', 'Approve shift swaps', 'Workforce'),
    K('shifts.approve_timeoff', 'Approve time-off', 'Workforce'),
  ],
  payroll: [
    K('payroll.view', 'View payroll', 'Workforce'), K('payroll.process', 'Process payroll', 'Workforce'),
    K('payroll.disburse', 'Disburse payroll', 'Workforce'), K('ewa.manage', 'Manage EWA', 'Workforce'),
    K('ewa.approve', 'Approve EWA requests', 'Workforce'),
  ],
  feedback: [K('feedback.give', 'Give feedback', 'Workforce'), K('feedback.view', 'View feedback', 'Workforce')],
  hotels: [
    K('hotel.rooms.view', 'View rooms', 'Hotels'), K('hotel.rooms.manage', 'Manage rooms', 'Hotels'),
    K('hotel.rates.manage', 'Manage rate calendar', 'Hotels'), K('hotel.front_desk.manage', 'Front desk operations', 'Hotels'),
    K('hotel.housekeeping.manage', 'Manage housekeeping', 'Hotels'), K('hotel.housekeeping.inspect', 'Inspect housekeeping', 'Hotels'),
    K('hotel.guests.view', 'View guests', 'Hotels'),
  ],
  restaurants: [
    K('restaurant.menu.view', 'View menu', 'Restaurants'), K('restaurant.menu.manage', 'Manage menu', 'Restaurants'),
    K('restaurant.tables.manage', 'Manage tables/floor plan', 'Restaurants'), K('restaurant.kitchen.view', 'View KDS', 'Restaurants'),
    K('restaurant.kitchen.manage', 'Manage kitchen orders', 'Restaurants'), K('restaurant.inventory.view', 'View inventory', 'Restaurants'),
    K('restaurant.inventory.manage', 'Manage inventory', 'Restaurants'), K('restaurant.dinein.manage', 'Manage dine-in tabs', 'Restaurants'),
  ],
  transit: [
    K('transit.fleet.view', 'View fleet', 'Transit'), K('transit.fleet.manage', 'Manage fleet', 'Transit'),
    K('transit.trips.view', 'View trips', 'Transit'), K('transit.trips.manage', 'Manage trips', 'Transit'),
    K('transit.drivers.manage', 'Manage drivers', 'Transit'), K('transit.manifests.view', 'View manifests', 'Transit'),
    K('transit.manifests.manage', 'Manage boarding', 'Transit'), K('transit.cargo.view', 'View cargo', 'Transit'),
    K('transit.cargo.manage', 'Manage cargo', 'Transit'), K('transit.maintenance.manage', 'Manage maintenance', 'Transit'),
  ],
  bookings: [
    K('reservations.view', 'View reservations', 'Bookings'), K('reservations.manage', 'Manage reservations', 'Bookings'),
    K('reservations.override_price', 'Override prices', 'Bookings'), K('orders.view', 'View orders', 'Bookings'),
    K('orders.manage', 'Manage orders', 'Bookings'), K('orders.refund', 'Issue refunds', 'Bookings'),
    K('invoices.view', 'View invoices', 'Bookings'), K('invoices.manage', 'Manage invoices', 'Bookings'),
    K('invoices.void', 'Void invoices', 'Bookings'),
  ],
  finance: [
    K('finance.view', 'View finance', 'Finance'), K('finance.export', 'Export financial reports', 'Finance'),
    K('finance.ledger.manage', 'Manage ledger entries', 'Finance'), K('finance.payouts.manage', 'Manage payout destinations', 'Finance'),
  ],
  marketing: [
    K('marketing.view', 'View marketing', 'Marketing'), K('marketing.publish', 'Publish ads/posts', 'Marketing'),
    K('marketing.promotions.manage', 'Manage promotions', 'Marketing'), K('reviews.view', 'View reviews', 'Marketing'),
    K('reviews.respond', 'Respond to reviews', 'Marketing'), K('showcase.manage', 'Manage showcase', 'Marketing'),
    K('followers.broadcast', 'Broadcast to followers', 'Marketing'),
    K('customers.messages', 'Read and answer customer messages', 'Marketing'), K('storefront.manage', 'Manage storefront', 'Marketing'),
  ],
  notifications: [K('notifications.view', 'View notifications', 'System'), K('analytics.view', 'View analytics', 'System')],
  retail: [
    K('retail.view', 'View retail (suppliers, POs, stock)', 'Retail'),
    K('retail.manage', 'Manage retail (suppliers, POs, stock)', 'Retail'),
  ],
  presence: [K('presence.view', 'See who is here', 'Presence'), K('presence.beacons.manage', 'Manage beacons', 'Presence')],
};
const ALL_KEYS = Object.values(PERMISSION_KEYS).flat().map((k) => k.key);

const GENERAL_MANAGER_PERMS = [
  'locations.manage', 'audit.view',
  'employees.view', 'employees.create', 'employees.update', 'employees.terminate', 'employees.permissions',
  'shifts.view', 'shifts.create', 'shifts.publish', 'shifts.update', 'shifts.delete', 'shifts.approve_swap', 'shifts.approve_timeoff',
  'payroll.view', 'payroll.process', 'ewa.manage', 'ewa.approve', 'feedback.give', 'feedback.view',
  'hotel.rooms.view', 'hotel.rooms.manage', 'hotel.rates.manage', 'hotel.front_desk.manage',
  'hotel.housekeeping.manage', 'hotel.housekeeping.inspect', 'hotel.guests.view',
  'restaurant.menu.view', 'restaurant.menu.manage', 'restaurant.tables.manage', 'restaurant.kitchen.view',
  'restaurant.kitchen.manage', 'restaurant.inventory.view', 'restaurant.inventory.manage', 'restaurant.dinein.manage',
  'transit.fleet.view', 'transit.fleet.manage', 'transit.trips.view', 'transit.trips.manage', 'transit.drivers.manage',
  'transit.manifests.view', 'transit.manifests.manage', 'transit.cargo.view', 'transit.cargo.manage', 'transit.maintenance.manage',
  'reservations.view', 'reservations.manage', 'reservations.override_price', 'orders.view', 'orders.manage', 'orders.refund',
  'invoices.view', 'invoices.manage', 'invoices.void', 'finance.view', 'finance.export', 'finance.ledger.manage',
  'marketing.view', 'marketing.publish', 'marketing.promotions.manage', 'reviews.view', 'reviews.respond',
  'showcase.manage', 'followers.broadcast', 'storefront.manage', 'customers.messages',
  'notifications.view', 'analytics.view', 'retail.view', 'retail.manage',
  'presence.view', 'presence.beacons.manage',
];
const BRANCH_MANAGER_PERMS = [
  'employees.view', 'employees.create', 'employees.update',
  'shifts.view', 'shifts.create', 'shifts.publish', 'shifts.update', 'shifts.approve_swap', 'shifts.approve_timeoff',
  'payroll.view', 'feedback.give', 'feedback.view',
  'hotel.rooms.view', 'hotel.rooms.manage', 'hotel.front_desk.manage', 'hotel.housekeeping.manage', 'hotel.guests.view',
  'restaurant.menu.view', 'restaurant.tables.manage', 'restaurant.kitchen.view', 'restaurant.inventory.view',
  'transit.fleet.view', 'transit.trips.view', 'transit.manifests.view', 'transit.cargo.view',
  'reservations.view', 'reservations.manage', 'orders.view', 'orders.manage', 'invoices.view', 'invoices.manage',
  'finance.view', 'marketing.view', 'reviews.view', 'reviews.respond', 'storefront.manage', 'customers.messages',
  'notifications.view', 'analytics.view', 'presence.view', 'presence.beacons.manage',
];
const ROLE_TEMPLATES = {
  OWNER: { label: 'Owner', description: 'Full access to everything. Cannot be assigned to non-owners.', permissions: ['*'], system: true },
  GENERAL_MANAGER: { label: 'General Manager', description: 'Full operational access across all locations, except business deletion and billing changes.', permissions: GENERAL_MANAGER_PERMS, system: true },
  BRANCH_MANAGER: { label: 'Branch Manager', description: 'Operational management scoped to their assigned location.', permissions: BRANCH_MANAGER_PERMS, system: true },
  FRONT_DESK: { label: 'Front Desk', description: 'Reception staff — check-ins, reservations, guest management.', permissions: ['shifts.view', 'reservations.view', 'reservations.manage', 'hotel.rooms.view', 'hotel.front_desk.manage', 'hotel.guests.view', 'orders.view', 'orders.manage', 'invoices.view', 'customers.messages', 'notifications.view', 'presence.view'], system: true },
  HOUSEKEEPING_LEAD: { label: 'Housekeeping Lead', description: 'Manages housekeeping tasks and inspections.', permissions: ['shifts.view', 'hotel.rooms.view', 'hotel.housekeeping.manage', 'hotel.housekeeping.inspect', 'notifications.view'], system: true },
  KITCHEN_LEAD: { label: 'Kitchen Lead', description: 'Manages kitchen orders and menu items.', permissions: ['shifts.view', 'restaurant.menu.view', 'restaurant.kitchen.view', 'restaurant.kitchen.manage', 'restaurant.inventory.view', 'notifications.view'], system: true },
  SERVER: { label: 'Server', description: 'Takes orders, manages dine-in tabs.', permissions: ['shifts.view', 'restaurant.menu.view', 'restaurant.dinein.manage', 'orders.view', 'notifications.view', 'presence.view'], system: true },
  DRIVER: { label: 'Driver', description: 'Views trip assignments and manages manifests.', permissions: ['shifts.view', 'transit.trips.view', 'transit.manifests.view', 'transit.manifests.manage', 'transit.cargo.view', 'notifications.view'], system: true },
  ACCOUNTANT: { label: 'Accountant', description: 'Finance and payroll management. No operational access.', permissions: ['finance.view', 'finance.export', 'finance.ledger.manage', 'payroll.view', 'payroll.process', 'invoices.view', 'invoices.manage', 'orders.view', 'notifications.view', 'audit.view'], system: true },
  MARKETER: { label: 'Marketer', description: 'Marketing, promotions, reviews, and showcase.', permissions: ['marketing.view', 'marketing.publish', 'marketing.promotions.manage', 'reviews.view', 'reviews.respond', 'showcase.manage', 'followers.broadcast', 'storefront.manage', 'customers.messages', 'notifications.view'], system: true },
};
// EMPLOYEE_ROLE_TEMPLATES: the EmployeeRole enum minus OWNER, with the rights each role is seeded with.
const EMPLOYEE_ROLE_PERMS = {
  MANAGER: GENERAL_MANAGER_PERMS,
  SUPERVISOR: BRANCH_MANAGER_PERMS,
  STAFF: ['shifts.view', 'feedback.give', 'feedback.view', 'notifications.view'],
  DRIVER: ['shifts.view', 'transit.trips.view', 'transit.manifests.view', 'transit.manifests.manage', 'feedback.give', 'feedback.view'],
  HOUSEKEEPER: ['shifts.view', 'hotel.rooms.view', 'hotel.housekeeping.manage', 'feedback.give', 'feedback.view'],
  WAITER: ['shifts.view', 'restaurant.menu.view', 'orders.view', 'orders.manage', 'restaurant.dinein.manage', 'restaurant.tables.manage', 'feedback.give', 'feedback.view', 'presence.view'],
  CHEF: ['shifts.view', 'restaurant.kitchen.view', 'restaurant.kitchen.manage', 'restaurant.inventory.view', 'feedback.give', 'feedback.view'],
  RECEPTIONIST: ['shifts.view', 'reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view', 'customers.messages', 'feedback.give', 'feedback.view', 'presence.view'],
  CONCIERGE: ['shifts.view', 'hotel.guests.view', 'hotel.front_desk.manage', 'customers.messages', 'feedback.give', 'feedback.view'],
  SECURITY: ['shifts.view', 'feedback.give', 'feedback.view'],
};
const ASSIGNABLE_ROLES = Object.keys(EMPLOYEE_ROLE_PERMS);
const ROLE_ORDER = ['OWNER', ...ASSIGNABLE_ROLES]; // enum order, for ORDER BY role
const STATUS_ORDER = ['ACTIVE', 'SUSPENDED', 'TERMINATED', 'ON_LEAVE'];

const CATEGORY_OF = { RESTAURANT: 'FOOD_BEVERAGE', HOTEL: 'HOSPITALITY', TRANSIT: 'LOGISTICS', RETAIL: 'RETAIL', SERVICES: 'FREELANCE_SERVICES' };
const VALID_CATEGORIES = ['FREELANCE_SERVICES', 'RETAIL', 'FOOD_BEVERAGE', 'TECHNOLOGY', 'REAL_ESTATE', 'EDUCATION', 'HEALTH_WELLNESS', 'ENTERTAINMENT', 'LOGISTICS', 'FINANCIAL_SERVICES', 'OTHER', 'HOSPITALITY'];
const DOC_TYPES = ['BUSINESS_REGISTRATION_CERT', 'DIRECTOR_ID_FRONT', 'DIRECTOR_ID_BACK', 'TAX_IDENTIFICATION', 'PROOF_OF_ADDRESS', 'SELFIE_WITH_ID', 'OTHER'];

/** A small drawn picture, so image slots show something offline. */
const img = (hue, label = '', w = 640, h = 480) => `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>`
  + `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='hsl(${hue} 55% 78%)'/><stop offset='1' stop-color='hsl(${(hue + 40) % 360} 50% 56%)'/></linearGradient></defs>`
  + `<rect width='${w}' height='${h}' fill='url(#g)'/><circle cx='${Math.round(w * 0.68)}' cy='${Math.round(h * 0.36)}' r='${Math.round(h * 0.2)}' fill='white' fill-opacity='0.45'/>`
  + (label ? `<text x='28' y='${h - 30}' font-family='sans-serif' font-size='28' fill='white'>${label}</text>` : '')
  + '</svg>',
)}`;

export function growthStandIn(q, who) {
  const { isOwner, isAdmin, holds, empty, type, bizProfile } = who;
  const BIZ = bizProfile.id;
  const IDEAL = q.has('ideal');
  const NO_CHURN = q.has('nochurn');
  // ?fixed=analytics-paid: customer analytics as the fixed server answers them
  // (fix/portal-integration-faults): paid, delivered and completed orders only,
  // with revenue and order counts per currency.
  const PAID_TOTALS = (q.get('fixed') || '').split(',').includes('analytics-paid');
  const CATEGORY = CATEGORY_OF[type] || 'OTHER';

  // The caller is the business's owner, or staff with the right (services/businessActor).
  // An admin looking in is neither: those handlers find the business by the caller's
  // own ownership or employment, and an admin has neither.
  const actorOk = (...keys) => isOwner || (!isAdmin && holds(...keys));
  // middleware/requirePermission: owner, an admin acting for the business, or staff with a right.
  const need = (...keys) => (holds(...keys) ? null : denied(keys));

  // ── The business, its verification, in memory ───────────────────────────────
  const KYB_STATES = ['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED'];
  const kybAsked = q.get('kyb');
  const kyb = {
    status: KYB_STATES.includes(kybAsked) ? kybAsked : (empty ? 'UNVERIFIED' : (bizProfile.kybStatus || 'VERIFIED')),
    docs: [],
  };
  const docRow = (i, documentType, status, extra = {}) => ({
    id: uuid(9100 + i), businessProfileId: BIZ, documentType,
    documentUrl: `https://res.cloudinary.com/azaman-demo/image/upload/v1/business/kyb/${documentType.toLowerCase()}-${i}.jpg`,
    status, reviewedById: status === 'PENDING' ? null : 3, reviewNotes: null,
    reviewedAt: status === 'PENDING' ? null : daysAgo(12 + i), createdAt: daysAgo(20 + i), updatedAt: daysAgo(12 + i), ...extra,
  });
  if (!empty) {
    if (kyb.status === 'VERIFIED') {
      kyb.docs = DOC_TYPES.slice(0, 6).map((t, i) => docRow(i, t, 'APPROVED'));
    } else if (kyb.status === 'PENDING') {
      kyb.docs = DOC_TYPES.slice(0, 4).map((t, i) => docRow(i, t, 'PENDING'));
    } else if (kyb.status === 'REJECTED') {
      kyb.docs = [
        docRow(0, DOC_TYPES[0], 'APPROVED'),
        docRow(1, DOC_TYPES[1], 'REJECTED', { reviewNotes: 'The photo is cut off at the edge. Please upload the full card.' }),
        docRow(2, DOC_TYPES[2], 'REJECTED', { reviewNotes: 'The back of the card is blurred.' }),
        docRow(3, DOC_TYPES[3], 'PENDING'),
      ];
    }
  }
  const profile = {
    id: BIZ, userId: bizProfile.userId, bizId: bizProfile.bizId, businessName: bizProfile.businessName,
    category: CATEGORY, offeredCategories: [], subcategory: null, priceRange: 2, amenities: [], cuisineTypes: [],
    businessMeta: null, description: empty ? null : 'Home-style Ghanaian cooking in the heart of Osu: jollof, waakye, banku and grilled tilapia, cooked to order.',
    // ?website=unsafe: a website someone saved as a script link (the server keeps what it is sent).
    website: empty ? null : (q.get('website') === 'unsafe' ? 'javascript:alert(document.cookie)' : 'https://chefabby.example'), logoUrl: null, coverPhotoUrl: null, adAccentColor: null,
    stakeBalance: 0, isVerified: kyb.status === 'VERIFIED', verifiedAt: kyb.status === 'VERIFIED' ? daysAgo(60) : null,
    kybStatus: kyb.status, isSuspended: false, isPausedByOwner: false, allowOverbooking: false, groupId: null,
    isPubliclyDiscoverable: true, storefrontDisabled: false,
    phoneNumber: '+233302123456', contactEmail: 'hello@chefabby.example', address: 'Oxford Street, Osu, Accra', country: 'GH',
    totalEscrows: empty ? 0 : 412, completedEscrows: empty ? 0 : 371, totalVolume: empty ? 0 : 38210,
    averageRating: empty ? 0 : 4.6, reviewCount: empty ? 0 : 58, createdAt: daysAgo(420), updatedAt: daysAgo(2),
  };
  const escrowAvailable = () => profile.businessMeta?.escrowProtection?.enabled !== false;

  // ── Orders of the last 30 days: the predictive and customer feeds read them ─
  // customerId → days ago of each of their orders. Four of these customers have gone quiet.
  const ORDER_DAYS = {
    301: [29, 27, 25, 23], 302: [29, 21, 13], 303: [26, 24, 22, 20, 18], 304: [28, 25, 22],
    305: [1, 3, 5, 8, 10, 13, 16, 19, 22, 25, 28], 306: [0, 2, 4, 7, 9, 12, 15, 18, 21, 24, 27],
    307: [2, 6, 10, 14, 18, 22, 26], 308: [1, 5, 9, 13, 17, 21, 25, 29], 309: [3, 11, 19, 27],
    310: [0, 1, 4, 6, 8], 311: [12], 312: [7, 20],
  };
  const STATUSES = ['COMPLETED', 'COMPLETED', 'COMPLETED', 'PAID', 'COMPLETED', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'COMPLETED', 'REFUNDED', 'AWAITING_PAYMENT', 'DISPUTED'];
  const orders = [];
  if (!empty) {
    Object.entries(ORDER_DAYS).forEach(([cid, list]) => list.forEach((d, i) => {
      const n = orders.length;
      orders.push({
        id: uuid(5000 + n), customerId: Number(cid), productId: uuid(6000 + (n % 9)),
        status: STATUSES[(n * 5 + i) % STATUSES.length], amountUsdc: dec(5.5 + ((Number(cid) * 7 + d * 3) % 29), 8),
        createdAt: daysAgo(d, 8 + (n % 10)),
      });
    }));
  }
  const REVIEW_DIST = empty ? { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 } : { 5: 40, 4: 12, 3: 4, 2: 1, 1: 1 };
  const reviewCount = Object.values(REVIEW_DIST).reduce((a, b) => a + b, 0);
  const reviewSum = Object.entries(REVIEW_DIST).reduce((a, [star, n]) => a + Number(star) * n, 0);

  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const forecast = () => {
    const avgPerDay = orders.length / 30;
    const dayCounts = [0, 0, 0, 0, 0, 0, 0];
    orders.forEach((o) => { dayCounts[new Date(o.createdAt).getDay()] += 1; });
    const totalWeight = dayCounts.reduce((a, b) => a + b, 0) || 1;
    const out = [];
    for (let i = 0; i < 7; i++) {
      const date = new Date(); date.setDate(date.getDate() + i + 1);
      const dow = date.getDay();
      const weight = (dayCounts[dow] / totalWeight) * 7;
      out.push({
        date: date.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' }),
        forecast: Math.max(0, Math.round(avgPerDay * weight)),
        dow: DOW[dow],
      });
    }
    return out;
  };
  const churnRisk = () => {
    const by = {};
    orders.forEach((o) => { if (!by[o.customerId]) by[o.customerId] = { orders: [], uid: o.customerId }; by[o.customerId].orders.push(o); });
    return Object.values(by).map(({ uid, orders: ords }) => {
      if (ords.length < 2) return null;
      ords.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      const gaps = [];
      for (let i = 1; i < ords.length; i++) gaps.push((new Date(ords[i - 1].createdAt) - new Date(ords[i].createdAt)) / DAY);
      const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const daysSinceLast = (Date.now() - new Date(ords[0].createdAt)) / DAY;
      const score = daysSinceLast / Math.max(avgGap, 1);
      let severity = null;
      if (score > 2.5) severity = 'high'; else if (score > 1.5) severity = 'medium';
      if (!severity) return null;
      return { customerId: uid, score, severity, lastOrder: ords[0].createdAt };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
  };

  // InventoryItem rows (schema: currentStock and minimumStock are Float).
  const INVENTORY = [
    ['Tilapia (whole)', 'kg', 6.5, 12, 48, 'Proteins', 'Makola Fish Traders'], ['Chicken leg quarters', 'kg', 14, 10, 32.5, 'Proteins', 'Kantamanto Poultry'],
    ['Goat meat', 'kg', 3, 8, 70, 'Proteins', 'Abossey Okai Butchers'], ['Plantain (ripe)', 'bunches', 5, 6, 25, 'Vegetables', 'Agbogbloshie Market'],
    ['Yam tubers', 'pieces', 22, 10, 14, 'Vegetables', 'Agbogbloshie Market'], ['Jasmine rice', 'kg', 55, 20, 21, 'Dry Goods', 'Tema Provisions'],
    ['Palm oil', 'liters', 9, 10, 38, 'Dry Goods', 'Tema Provisions'], ['Tomatoes', 'kg', 4, 8, 18, 'Vegetables', 'Agbogbloshie Market'],
    ['Onions', 'kg', 16, 6, 9, 'Vegetables', 'Agbogbloshie Market'], ['Gari', 'kg', 30, 10, 11, 'Dry Goods', 'Tema Provisions'],
    ['Sobolo hibiscus', 'kg', 2, 2, 55, 'Beverages', null], ['Bottled water 500ml', 'crates', 11, 5, 36, 'Beverages', 'Voltic Depot'],
    ['Shito (chilli paste)', 'jars', 1, 4, 22, 'Dry Goods', null], ['Cooking gas', 'cylinders', 2, 1, 150, null, 'Tema Gas'],
  ].map(([name, unit, currentStock, minimumStock, costPerUnit, category, supplier], i) => ({
    id: uuid(7000 + i), businessProfileId: BIZ, name, unit, currentStock, minimumStock, costPerUnit, category, supplier,
    isActive: true, createdAt: daysAgo(200 - i), updatedAt: daysAgo(i % 5),
  }));
  const inventoryAlerts = () => (empty ? [] : INVENTORY.map((p) => {
    const ratio = p.currentStock / Math.max(p.minimumStock, 1);
    const severity = ratio > 2 ? null : ratio > 1 ? 'low' : 'critical';
    return { ...p, ratio, severity };
  }).filter((p) => p.severity).sort((a, b) => a.ratio - b.ratio));

  // ── Promotions (BusinessPromotion; discountType/scope as the schema documents them) ─
  const PROMO_READ = ['marketing.view', 'marketing.promotions.manage'];
  const PROMO_WRITE = ['marketing.publish', 'marketing.promotions.manage'];
  const promoRow = (i, over) => ({
    id: uuid(1000 + i), businessProfileId: BIZ, code: null, name: '', discountType: 'PERCENT', discountValue: 10,
    buyQuantity: null, getQuantity: null, scope: 'ORDER', minSpendUsdc: null, applicableProductIds: [],
    startDate: dateOnly(-10), endDate: dateOnly(20), usageLimit: null, perCustomerLimit: null, usageCount: 0,
    isActive: true, notes: null, createdAt: daysAgo(70 - i * 5), updatedAt: daysAgo(30 - i), ...over,
  });
  let promos = empty ? [] : [
    promoRow(1, { code: 'WEEKEND15', name: 'Weekend feast', discountValue: dec(15, 4), startDate: dateOnly(-10), endDate: dateOnly(20), usageLimit: 200, usageCount: 64 }),
    promoRow(2, { code: 'EID25', name: 'Eid al-Adha special', discountValue: dec(25, 4), startDate: dateOnly(-40), endDate: dateOnly(-3), usageLimit: 100, usageCount: 100 }),
    promoRow(3, { code: 'FIRSTBITE', name: 'First order welcome', discountType: 'FLAT', discountValue: dec(5, 4), scope: 'FIRST_TIME', startDate: dateOnly(-60), endDate: dateOnly(120), perCustomerLimit: 1, usageCount: 211 }),
    promoRow(4, { code: 'LUNCH10', name: 'Lunch hour', discountValue: dec(10, 4), scope: 'MIN_SPEND', minSpendUsdc: dec(8, 8), startDate: dateOnly(-5), endDate: dateOnly(25), usageCount: 88 }),
    promoRow(5, { code: 'SOBOLO3', name: 'Sobolo, buy 2 get 1', discountType: 'BUY_X_GET_Y', discountValue: dec(0, 4), buyQuantity: 2, getQuantity: 1, scope: 'PRODUCT', applicableProductIds: [uuid(6000), uuid(6001)], startDate: dateOnly(-20), endDate: dateOnly(40), usageCount: 37 }),
    promoRow(6, { code: 'XMAS20', name: 'Christmas table', discountValue: dec(20, 4), startDate: dateOnly(25), endDate: dateOnly(40), usageLimit: 150 }),
    promoRow(7, { code: 'KOFIBDAY', name: "Kofi's birthday jollof party for the whole Osu neighbourhood, limited tables only", discountValue: dec(12.5, 4), startDate: dateOnly(-2), endDate: dateOnly(5), isActive: false, usageCount: 9, notes: 'Paused until the tables are confirmed.' }),
    promoRow(8, { code: 'STAFF5', name: 'Staff and family', discountType: 'FLAT', discountValue: dec(3, 4), startDate: dateOnly(-90), endDate: dateOnly(-14), isActive: false, usageCount: 14 }),
    promoRow(9, { code: null, name: 'Happy hour (automatic, no code)', discountValue: dec(8, 4), startDate: dateOnly(-30), endDate: dateOnly(60), usageCount: 152 }),
    promoRow(10, { code: 'VIP30', name: 'VIP evening', discountValue: dec(30, 4), scope: 'MIN_SPEND', minSpendUsdc: dec(50, 8), startDate: dateOnly(-15), endDate: dateOnly(15), usageLimit: 20, usageCount: 20 }),
    promoRow(11, { code: 'IFTAR', name: 'Iftar box', discountType: 'FLAT', discountValue: dec(2.5, 4), scope: 'PRODUCT', applicableProductIds: [uuid(6002)], startDate: dateOnly(-45), endDate: dateOnly(-30), usageCount: 63, isActive: false }),
    promoRow(12, { code: 'NEWYEAR', name: 'New Year countdown', discountValue: dec(18, 4), startDate: dateOnly(30), endDate: dateOnly(45), usageLimit: 300 }),
  ];
  // Prisma takes a DateTime as a full ISO-8601 string. The portal sends '' for a blank date and
  // 'YYYY-MM-DD' for a chosen one. The text is the engine's; whether it also refuses a date-only
  // string could not be run here (this assumes it does: it is what the Prisma docs say).
  const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
  const PROMO_FIELDS = ['code', 'name', 'discountType', 'discountValue', 'buyQuantity', 'getQuantity', 'scope', 'minSpendUsdc', 'amountOffGhs', 'minSpendGhs', 'applicableProductIds', 'startDate', 'endDate', 'usageLimit', 'perCustomerLimit', 'isActive', 'notes'];
  const promoFault = (call, data, requireAll) => {
    for (const key of Object.keys(data)) {
      if (!PROMO_FIELDS.includes(key) && key !== 'businessProfileId') return prismaFault(call, `Unknown argument \`${key}\`.`);
    }
    if (requireAll) {
      for (const key of ['name', 'discountType', 'scope', 'startDate', 'endDate']) {
        if (data[key] === undefined) return prismaFault(call, `Argument \`${key}\` is missing.`);
      }
      if (Number.isNaN(data.discountValue) && !data.amountOffGhs) return prismaFault(call, 'Argument `discountValue`: Invalid value provided. Expected Decimal, provided NaN.');
    }
    for (const key of ['startDate', 'endDate']) {
      if (data[key] !== undefined && !ISO_DATETIME.test(String(data[key]))) {
        return prismaFault(call, `Invalid value for argument \`${key}\`: premature end of input. Expected ISO-8601 DateTime.`);
      }
    }
    return null;
  };
  const coercePromo = (b) => {
    const out = { ...b };
    if ('discountValue' in b) out.discountValue = Number.isNaN(parseFloat(b.discountValue)) ? NaN : parseFloat(b.discountValue);
    return out;
  };
  const writePromo = (row, data) => {
    const next = { ...row };
    for (const [k, v] of Object.entries(data)) {
      if (k === 'discountValue') next.discountValue = dec(v, 4);
      else if (k === 'startDate' || k === 'endDate') next[k] = new Date(v).toISOString();
      else if (k === 'minSpendUsdc' && v != null) next[k] = dec(v, 8);
      else next[k] = v;
    }
    next.updatedAt = new Date().toISOString();
    return next;
  };

  // ── Broadcasts, followers (BusinessFollower has customerId, not userId) ─────
  let broadcasts = empty ? [] : [
    { id: uuid(2001), title: 'Eid menu is live', message: 'Our Eid special menu is open for pre-orders until Friday. Use code EID25.', recipientCount: 208, sentAt: daysAgo(40) },
    { id: uuid(2002), title: 'New Airport City kiosk', message: 'We are now open at Airport City, Monday to Saturday from 7am.', recipientCount: 211, sentAt: daysAgo(12) },
    { id: uuid(2003), title: 'Weekend feast', message: 'Jollof, grilled tilapia and kelewele for two, this weekend only. Code WEEKEND15.', recipientCount: 214, sentAt: daysAgo(3) },
  ];

  const newsThisWeek = () => broadcasts.filter((b) => Date.now() - new Date(b.sentAt).getTime() < 7 * DAY).length;

  // ── Ads (BusinessAdPost) ────────────────────────────────────────────────────
  let adPosts = empty ? [] : [
    { id: uuid(2501), businessProfileId: BIZ, templateType: 'FLASH_SALE', title: 'Jollof and chicken, GH₵ 60 until 3pm', bodyText: 'Our lunch deal is back for today only. Order at the counter or on the app.', mediaUrl: img(18, 'Lunch deal'), ctaLabel: 'Order now', ctaTarget: '/menu', storyId: 41, status: 'ACTIVE', expiresAt: new Date(Date.now() + 9 * 3_600_000).toISOString(), createdAt: hoursAgo(15) },
    { id: uuid(2502), businessProfileId: BIZ, templateType: 'EVENT', title: 'Live highlife on the patio this Friday, from seven until late, tables are going fast', bodyText: 'Book a table for the evening. Kitchen open until eleven.', mediaUrl: img(160, 'Friday'), ctaLabel: null, ctaTarget: null, storyId: 42, status: 'ACTIVE', expiresAt: new Date(Date.now() + 2 * 3_600_000).toISOString(), createdAt: hoursAgo(22) },
    { id: uuid(2503), businessProfileId: BIZ, templateType: 'NEW_ITEM', title: 'New: kelewele wraps', bodyText: 'Crispy plantain and grilled chicken in a warm wrap.', mediaUrl: null, ctaLabel: 'See the menu', ctaTarget: '/menu', storyId: 43, status: 'ACTIVE', expiresAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), createdAt: hoursAgo(27) },
  ];

  // ── Showcase slides and saved versions ──────────────────────────────────────
  const SHOWCASE_WORK = ['marketing.publish', 'showcase.manage', 'storefront.manage'];
  const slideRow = (i, hue, label, over = {}) => ({
    id: uuid(3000 + i), businessProfileId: BIZ, mediaUrl: img(hue, label), mediaType: 'IMAGE', thumbnailUrl: null,
    caption: label, displayOrder: i, isActive: true, createdAt: daysAgo(90 - i * 4), ...over,
  });
  let slides = empty ? [] : [
    slideRow(0, 18, 'The dining room'), slideRow(1, 28, 'Waakye special'), slideRow(2, 200, 'Banku and tilapia'),
    slideRow(3, 40, 'Kelewele at dusk', { caption: null }), slideRow(4, 330, 'Fresh sobolo'), slideRow(5, 8, 'Red red with plantain'),
    slideRow(6, 160, 'The patio on a Friday night, with live highlife from seven until late, bookings recommended'),
    slideRow(7, 52, 'Our kitchen team'), slideRow(8, 280, 'Old logo wall', { isActive: false }), slideRow(9, 100, 'Closed for repairs (hidden)', { isActive: false }),
  ];
  const snapshotOf = (list) => list.map((s) => ({ mediaUrl: s.mediaUrl, mediaType: s.mediaType, thumbnailUrl: s.thumbnailUrl, caption: s.caption, displayOrder: s.displayOrder, isActive: s.isActive }));
  let versions = empty ? [] : [
    { id: uuid(3500), businessProfileId: BIZ, snapshot: snapshotOf(slides.slice(0, 8)), label: 'Eid menu launch', publishedBy: '20', createdAt: daysAgo(6) },
    { id: uuid(3501), businessProfileId: BIZ, snapshot: snapshotOf(slides.slice(0, 5)), label: null, publishedBy: '20', createdAt: daysAgo(31) },
    { id: uuid(3502), businessProfileId: BIZ, snapshot: snapshotOf(slides.slice(0, 6)), label: 'Christmas 2025', publishedBy: '20', createdAt: daysAgo(342) },
    { id: uuid(3503), businessProfileId: BIZ, snapshot: snapshotOf(slides.slice(0, 3)), label: 'Soft launch', publishedBy: '20', createdAt: daysAgo(401) },
  ];
  let seq = 100;
  const activeSlides = () => slides.filter((s) => s.isActive)
    .sort((a, b) => (a.displayOrder - b.displayOrder) || (new Date(b.createdAt) - new Date(a.createdAt)));
  const isHttpUrl = (v) => typeof v === 'string' && v.length <= 2048 && /^https?:\/\/\S+$/i.test(v);
  // middleware/kybGateMiddleware.js: staff act for their employer; an admin has no business of their own and passes it.
  const kybGate = () => {
    if (isAdmin && !isOwner) return null;
    if (profile.isSuspended) return fail(403, 'Your business is suspended. Contact support.', { code: 'BUSINESS_SUSPENDED' });
    if (kyb.status !== 'VERIFIED') return fail(403, 'KYB verification required before posting on the marketplace.', { code: 'KYB_REQUIRED', kybStatus: kyb.status });
    return null;
  };
  const showcaseActor = (namedId) => {
    if (!actorOk(...SHOWCASE_WORK)) return fail(403, 'You do not have permission to change this showcase.', { code: 'NOT_PERMITTED' });
    if (namedId && namedId !== BIZ) return fail(404, 'Showcase not found.', { code: 'NOT_FOUND' });
    return null;
  };

  // ── Locations, tables, hours exceptions ─────────────────────────────────────
  const DAYS7 = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const hours = (open, close, sunday) => Object.fromEntries(DAYS7.map((d) => [d, d === 'sun' ? sunday : `${open}-${close}`]));
  const locRow = (i, over) => ({
    id: uuid(4000 + i), businessProfileId: BIZ, label: '', address: '', city: null, region: null, country: 'GH',
    latitude: 5.556, longitude: -0.1769, phoneNumber: null, operatingHours: null, galleryUrls: null,
    isPrimary: false, isActive: true, createdAt: daysAgo(300 - i * 30), updatedAt: daysAgo(10 + i), ...over,
  });
  let locations = empty ? [] : [
    locRow(1, { label: 'Osu Branch', address: 'Oxford Street, Osu', city: 'Accra', region: 'Greater Accra', latitude: 5.556, longitude: -0.1769, phoneNumber: '+233302123456', operatingHours: hours('08:00', '22:00', 'closed'), galleryUrls: [img(18, 'Osu'), img(28, 'Osu patio'), img(200, 'Osu bar')], isPrimary: true }),
    locRow(2, { label: 'Kumasi, Adum', address: 'Harper Road, Adum', city: 'Kumasi', region: 'Ashanti', latitude: 6.6885, longitude: -1.6244, phoneNumber: '+233322200114', operatingHours: hours('09:00', '21:00', '12:00-18:00'), galleryUrls: [img(40, 'Adum')] }),
    locRow(3, { label: 'Takoradi Market Circle', address: 'Market Circle, near the old post office', city: 'Takoradi', region: 'Western', latitude: 4.8962, longitude: -1.7554, operatingHours: hours('07:00', '19:00', 'closed') }),
    locRow(4, { label: 'Airport City kiosk', address: 'Airport City, Level 1 food court', city: 'Accra', region: 'Greater Accra', latitude: 5.6037, longitude: -0.187, phoneNumber: '+233302555010', operatingHours: null, galleryUrls: null }),
    locRow(5, { label: 'Community 1 Branch with a very long name that has to wrap over two lines on a card', address: 'Plot 14, Community 1 Shopping Centre, off the Tema Motorway roundabout', city: 'Tema', region: 'Greater Accra', latitude: 5.6698, longitude: 0.0166, operatingHours: hours('10:00', '23:00', '10:00-23:00'), galleryUrls: [img(330, 'Tema'), img(160, 'Tema 2')] }),
    locRow(6, { label: 'Tamale pop-up (closed)', address: 'Lamashegu, Tamale', city: 'Tamale', region: 'Northern', latitude: 9.4034, longitude: -0.8424, operatingHours: hours('08:00', '17:00', 'closed'), isActive: false }),
  ];
  // A fuel business keeps some shelf stock at one station (BusinessProduct.locationId); the rest names no branch.
  if (type === 'FUEL' && !empty) who.products?.filter((p) => ['r1', 'r4', 'r5'].includes(p.id)).forEach((p) => { p.locationId = locations[0].id; });
  let tables = empty ? [] : [
    ...['Table 1', 'Table 2', 'Table 3', 'Table 4', 'Table 5', 'Table 6', 'Table 7', 'Table 8', 'VIP Room', 'Patio 1', 'Patio 2'].map((label, i) => ({ id: uuid(4100 + i), locationId: locations[0].id, label, isActive: true, metadata: null, createdAt: daysAgo(280 - i) })),
    ...['Counter 1', 'Counter 2', 'Table A', 'Table B', 'Table C'].map((label, i) => ({ id: uuid(4200 + i), locationId: locations[1].id, label, isActive: true, metadata: null, createdAt: daysAgo(250 - i) })),
    { id: uuid(4300), locationId: locations[4].id, label: 'Bench 1', isActive: true, metadata: null, createdAt: daysAgo(120) },
    { id: uuid(4301), locationId: locations[0].id, label: 'Old Table 9', isActive: false, metadata: null, createdAt: daysAgo(280) },
  ];
  let exceptions = empty ? [] : [
    { id: uuid(4400), locationId: locations[0].id, date: dateOnly(24), isClosed: true, openTime: null, closeTime: null, note: 'Christmas Day', createdAt: daysAgo(30), updatedAt: daysAgo(30) },
    { id: uuid(4401), locationId: locations[0].id, date: dateOnly(23), isClosed: false, openTime: '09:00', closeTime: '15:00', note: 'Christmas Eve, half day', createdAt: daysAgo(30), updatedAt: daysAgo(30) },
    { id: uuid(4402), locationId: locations[0].id, date: dateOnly(37), isClosed: true, openTime: null, closeTime: null, note: null, createdAt: daysAgo(5), updatedAt: daysAgo(5) },
    { id: uuid(4403), locationId: locations[1].id, date: dateOnly(11), isClosed: false, openTime: '12:00', closeTime: '20:00', note: 'Adum street festival', createdAt: daysAgo(9), updatedAt: daysAgo(9) },
  ];
  // controllers/businessLocationController.js _ownedProfile: no business at all 404, no right 403, suspended 403.
  const locActor = (keys) => {
    if (isAdmin && !isOwner) return fail(404, 'No business profile found.');
    if (!isOwner && !holds(...keys)) return fail(403, 'You do not have permission for this.');
    if (profile.isSuspended) return fail(403, 'Your business account is suspended. Contact support.');
    return null;
  };
  const withTables = (loc) => ({
    ...loc,
    tables: tables.filter((t) => t.locationId === loc.id && t.isActive).sort((a, b) => a.label.localeCompare(b.label)),
  });

  // ── Team ────────────────────────────────────────────────────────────────────
  // [person, userId, role, status, title, department, hired days ago, payrollType, salary, hourly, extra]
  const TEAM = [
    [0, 100, 'MANAGER', 'ACTIVE', 'General manager', 'Operations', 900, 'SALARY', 3200, null, {}],
    [1, 77, 'WAITER', 'ACTIVE', 'Head waiter', 'Front of house', 610, 'HOURLY', null, 14.5, {}],
    [2, 102, 'CHEF', 'ACTIVE', 'Sous chef', 'Kitchen', 540, 'SALARY', 2100, null, {}],
    [3, 103, 'CHEF', 'ACTIVE', 'Grill cook', 'Kitchen', 400, 'HOURLY', null, 12, {}],
    [4, 104, 'SUPERVISOR', 'ACTIVE', 'Floor supervisor', 'Front of house', 365, 'SALARY', 1900, null, {}],
    [5, 105, 'DRIVER', 'ACTIVE', 'Delivery rider', 'Delivery', 300, 'PIECE_RATE', null, null, {}],
    [6, 106, 'STAFF', 'ON_LEAVE', 'Cashier', 'Front of house', 280, 'SALARY', 1400, null, { notes: 'Maternity leave until March.' }],
    [7, 107, 'SECURITY', 'ACTIVE', 'Night security', 'Premises', 260, 'SALARY', 1300, null, {}],
    [8, 108, 'RECEPTIONIST', 'ACTIVE', 'Host', 'Front of house', 180, 'HOURLY', null, 10, {}],
    [9, 109, 'WAITER', 'SUSPENDED', 'Waiter', 'Front of house', 150, 'HOURLY', null, 9.5, { notes: 'Suspended pending a till discrepancy review.' }],
    [10, 110, 'HOUSEKEEPER', 'ACTIVE', 'Cleaner', 'Premises', 90, 'SALARY', 1100, null, {}],
    [11, 111, 'STAFF', 'TERMINATED', 'Kitchen porter', 'Kitchen', 400, 'HOURLY', null, 8, { terminationDate: daysAgo(40), notes: 'Terminated: no-call no-show' }],
  ];
  const nameOfUser = (userId) => (userId === 77 ? 'kofi' : userId === 20 ? 'abby' : null);
  const empUser = (i, userId) => ({ id: userId, username: nameOfUser(userId) || username(PEOPLE[i]), email: `${nameOfUser(userId) || username(PEOPLE[i])}@chefabby.example` });
  let employees = empty ? [] : TEAM.map(([i, userId, role, status, title, department, hired, payrollType, salary, hourly, extra], n) => ({
    id: uuid(8000 + n), businessProfileId: BIZ, userId, role, status, title, department, payrollType,
    salaryAmount: salary == null ? null : dec(salary, 8), hourlyRate: hourly == null ? null : dec(hourly, 8),
    paymentPreference: 'AZAMAN_BALANCE', smartRouteId: null, permissions: [...EMPLOYEE_ROLE_PERMS[role]],
    totalShifts: 40 + n * 13, totalHours: dec(210 + n * 37.5, 2), lateCount: n % 4, noShowCount: n === 9 ? 3 : 0,
    rating: dec(4.2 + (n % 8) / 10, 2), ratingCount: 6 + n * 3, accruedWages: dec((n % 5) * 42.5, 8), withdrawnEarly: dec(0, 8),
    ewaEligible: true, hireDate: daysAgo(hired), terminationDate: null,
    emergencyContact: { name: PEOPLE[(i + 5) % PEOPLE.length], phone: `+23324${String(5550100 + n * 17).padStart(7, '0')}`, relationship: n % 2 ? 'Sibling' : 'Parent' },
    notes: null,
    // the list returns the whole row, including the stored kiosk PIN hash
    pinCode: n % 3 === 0 ? `$2b$10$${'N8kQ2vXr1ZpYtWm4cLhUeO'.repeat(3).slice(0, 53)}` : null,
    createdAt: daysAgo(hired), updatedAt: daysAgo(n % 9), ...extra,
    user: empUser(i, userId),
  }));
  // Accounts that exist and could be added (services/businessOS/employeeService addEmployee resolves a username or email).
  const ACCOUNTS = [12, 13, 14, 15].map((i, n) => ({ id: 600 + n, username: username(PEOPLE[i]), email: `${username(PEOPLE[i])}@example.com` }));
  const ceilingBeyond = (keys) => ((isOwner || isAdmin) ? [] : keys.filter((k) => !holds(k)));
  const teamOrder = (a, b) => (STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status))
    || (ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role)) || (new Date(b.hireDate) - new Date(a.hireDate));
  const mayManage = (target, label) => {
    if (isOwner || isAdmin) return null;
    if (target.userId === who.user.id) return fail(403, `${label}: you can't do this to yourself. Ask the owner.`);
    const above = target.permissions.includes('*') ? ['*'] : target.permissions.filter((p) => !holds(p));
    if (above.length) return fail(403, `${label}: this person holds rights you don't (${above.join(', ')}). Ask the owner.`);
    return null;
  };

  // ── Settings: notification preferences, audit log, custom templates ─────────
  // One row (BusinessNotificationPreference.preferences) holds both the portal/email prefs of
  // Settings and the app/whatsapp/sms routing of Messaging; the first PATCH replaces it, the second merges.
  let prefRow = empty ? null : {
    new_order: { portal: true, email: true }, low_inventory: { portal: true, email: false }, shift_no_show: { portal: true, email: true },
    negative_review: { portal: true, email: true }, kyb_status_change: { portal: true, email: true }, large_transaction: { portal: true, email: true },
    payroll_due: { portal: true, email: true }, maintenance_due: { portal: true, email: false },
    booking_confirmed: { app: true, whatsapp: true, sms: false }, order_ready: { app: true, whatsapp: true, sms: true },
  };
  const NOTIF_DEFAULTS = {
    new_order: { portal: true, email: true }, low_inventory: { portal: true, email: false }, shift_no_show: { portal: true, email: true },
    negative_review: { portal: true, email: true }, kyb_status_change: { portal: true, email: true }, large_transaction: { portal: true, email: true },
    payroll_due: { portal: true, email: true }, maintenance_due: { portal: true, email: false },
  };
  const AUDIT = [
    ['EMPLOYEE_CREATED', 'Employee', 'Added Kwesi Amoah', 'abby'], ['PERMISSION_CHANGED', 'Employee', null, 'abby'], ['SETTINGS_UPDATED', 'BUSINESS_PROFILE', null, 'abby'],
    ['BUSINESS_PAUSED', 'BUSINESS_PROFILE', null, 'abby'], ['BUSINESS_UNPAUSED', 'BUSINESS_PROFILE', null, 'abby'], ['LOCATION_CREATED', 'BusinessLocation', null, 'abby'],
    ['INVOICE_SENT', 'BusinessInvoice', null, 'ama.owusu'], ['INVOICE_VOIDED', 'BusinessInvoice', null, 'ama.owusu'], ['RESERVATION_CANCELLED', 'Reservation', null, 'adwoa.sarpong'],
    ['PROMOTION_PUBLISHED', 'BusinessPromotion', null, 'abby'], ['ORDER_REFUNDED', 'BusinessOrder', null, 'ama.owusu'], ['PAYROLL_PROCESSED', 'PayrollRecord', null, 'abby'],
    ['EMPLOYEE_STATUS_CHANGED', 'Employee', null, 'abby'], ['EMPLOYEE_ROLE_CHANGED', 'Employee', null, 'abby'], ['EMPLOYEE_TERMINATED', 'Employee', null, 'abby'],
    ['OVERBOOKING_ENABLED', 'BUSINESS_PROFILE', null, 'abby'], ['KYB_SUBMITTED', 'BUSINESS_PROFILE', null, 'abby'], ['PAYOUT_DESTINATION_CHANGED', 'PayoutDestination', null, 'abby'],
    ['REVIEW_RESPONDED', 'BUSINESS_REVIEW', null, 'ama.owusu'], ['SHIFT_PUBLISHED', 'Shift', null, 'akosua.asante'], ['EWA_APPROVED', 'EwaRequest', null, 'ama.owusu'],
    ['LOCATION_UPDATED', 'BusinessLocation', null, 'abby'], ['LOCATION_DEACTIVATED', 'BusinessLocation', null, 'abby'], ['AD_PUBLISHED', 'BusinessAdPost', null, 'abby'],
    ['PAYROLL_DISBURSED', 'PayrollRecord', null, 'abby'], ['RESERVATION_OVERRIDE', 'Reservation', null, 'adwoa.sarpong'], ['EMPLOYEE_UPDATED', 'Employee', null, 'abby'],
  ];
  let audit = empty ? [] : Array.from({ length: 40 }, (_, i) => {
    const [action, targetType, , actorName] = AUDIT[i % AUDIT.length];
    return {
      id: uuid(9000 + i), actorId: actorName === 'abby' ? 20 : 100 + (i % 9), actorName: i % 11 === 10 ? null : actorName, action, targetType,
      targetId: i % 13 === 12 ? null : uuid(9500 + i),
      metadata: { ...(action === 'EMPLOYEE_CREATED' ? { name: PEOPLE[i % PEOPLE.length], role: pick(ASSIGNABLE_ROLES, i) } : {}), ...(action.startsWith('BUSINESS_') ? { isPausedByOwner: action === 'BUSINESS_PAUSED' } : {}), businessProfileId: BIZ, _bizAudit: true },
      ipAddress: `41.66.${200 + (i % 40)}.${10 + i}`, createdAt: hoursAgo(3 + i * 19),
    };
  });
  const addAudit = (action, targetType, targetId, metadata = {}) => {
    audit = [{ id: uuid(9900 + audit.length + (seq += 1)), actorId: isOwner ? 20 : who.user.id, actorName: isOwner ? 'abby' : 'kofi', action, targetType, targetId, metadata: { ...metadata, businessProfileId: BIZ, _bizAudit: true }, ipAddress: '41.66.200.10', createdAt: new Date().toISOString() }, ...audit];
  };
  let customTemplates = [];

  // ── Messaging channels ──────────────────────────────────────────────────────
  const msg = empty
    ? { waConnected: false, waPhoneNumber: '', smsConnected: false, smsSenderId: '', smsProvider: '', lastTestNumber: '', lastTestAt: null }
    : { waConnected: true, waPhoneNumber: '+233245550142', smsConnected: false, smsSenderId: '', smsProvider: '', lastTestNumber: '+233245550199', lastTestAt: daysAgo(9) };
  // The GET routes find the business by the caller's own ownership (req.businessProfileId is not set on them).
  const msgSees = () => isOwner;

  // ── Groups ──────────────────────────────────────────────────────────────────
  const GROUP = [
    { id: BIZ, name: bizProfile.businessName, type: CATEGORY, revenue: 38210, orders: 142, employees: 9, rating: 4.6, delta: 12, location: profile.address },
    { id: 'biz-2', name: "Abby's Guest House", type: 'HOSPITALITY', revenue: 21450.5, orders: 58, employees: 6, rating: 4.3, delta: -8, location: 'East Legon, Accra' },
    { id: 'biz-3', name: 'Abby Express Transit', type: 'LOGISTICS', revenue: 9120, orders: 33, employees: 4, rating: 0, delta: 0, location: '—' },
  ];

  // ── Storefront analytics (services/storefrontService.js getAnalytics) ───────
  const storefrontAnalytics = (days) => {
    if (empty) {
      return {
        summary: { totalEvents: 0, totalViews: 0, totalWidgetViews: 0, totalCTAClicks: 0, totalProductTaps: 0, uniqueVisitors: 0, avgCTR: '0' },
        byEventType: {}, timeSeries: [], widgetEngagement: [], ctaBreakdown: {}, trafficSources: {},
        orderStats: { totalOrders: 0, totalOrderValue: 0, pendingOrders: 0 },
      };
    }
    const byEventType = { storefront_view: 0, widget_view: 0, cta_click: 0, product_tap: 0, follow_click: 0, share_click: 0, review_click: 0, message_click: 0 };
    const timeSeries = [];
    for (let d = days - 1; d >= 0; d--) {
      const weekend = [0, 6].includes(new Date(Date.now() - d * DAY).getDay());
      const sv = 14 + ((d * 5 + 3) % 17) + (weekend ? 9 : 0);
      const wv = 22 + ((d * 7 + 1) % 19) + (weekend ? 11 : 0);
      const cta = 3 + ((d * 3) % 7); const tap = 2 + ((d * 5) % 6);
      const follow = (d * 2) % 3; const share = d % 4 === 0 ? 2 : 0; const review = d % 5 === 0 ? 1 : 0; const message = d % 3 === 0 ? 1 : 0;
      byEventType.storefront_view += sv; byEventType.widget_view += wv; byEventType.cta_click += cta; byEventType.product_tap += tap;
      byEventType.follow_click += follow; byEventType.share_click += share; byEventType.review_click += review; byEventType.message_click += message;
      timeSeries.push({ date: new Date(Date.now() - d * DAY).toISOString().split('T')[0], views: sv + wv, clicks: cta + tap, interactions: follow + share + review + message });
    }
    const split = (total, weights) => {
      const sum = weights.reduce((a, b) => a + b, 0);
      const parts = weights.map((w) => Math.floor((total * w) / sum));
      parts[0] += total - parts.reduce((a, b) => a + b, 0);
      return parts;
    };
    const wTypes = ['hero_header', 'product_grid', 'action_buttons', 'review_carousel', 'contact_card', 'location_map'];
    const wViews = split(byEventType.widget_view, [30, 26, 18, 12, 8, 6]);
    const wClicks = split(byEventType.cta_click, [20, 0, 50, 0, 20, 10]);
    const wTaps = split(byEventType.product_tap, [0, 100, 0, 0, 0, 0]);
    const widgetEngagement = wTypes.map((widgetType, i) => ({ widgetType, views: wViews[i], clicks: wClicks[i], taps: wTaps[i], total: wViews[i] + wClicks[i] + wTaps[i] }))
      .sort((a, b) => b.total - a.total);
    const ctaNames = ['order', 'book', 'call', 'directions', 'follow', 'share', 'message'];
    const ctaParts = split(byEventType.cta_click, [40, 18, 14, 12, 8, 5, 3]);
    const ctaBreakdown = Object.fromEntries(ctaNames.map((n, i) => [n, ctaParts[i]]));
    const srcNames = ['direct', 'qr', 'instagram', 'whatsapp', 'google'];
    const srcParts = split(byEventType.storefront_view, [34, 26, 18, 14, 8]);
    const trafficSources = Object.fromEntries(srcNames.map((n, i) => [n, srcParts[i]]));
    const totalOrders = Math.round(days * 1.4);
    return {
      summary: {
        totalEvents: Object.values(byEventType).reduce((a, b) => a + b, 0), totalViews: byEventType.storefront_view,
        totalWidgetViews: byEventType.widget_view, totalCTAClicks: byEventType.cta_click, totalProductTaps: byEventType.product_tap,
        uniqueVisitors: Math.round(byEventType.storefront_view * 0.62), avgCTR: (byEventType.cta_click / byEventType.storefront_view * 100).toFixed(1),
      },
      byEventType, timeSeries, widgetEngagement, ctaBreakdown, trafficSources,
      orderStats: { totalOrders, totalOrderValue: totalOrders * 14.25, pendingOrders: 2 },
    };
  };

  // ── Web ordering: the lists the QR codes are made from ──────────────────────
  const floorTables = () => tables.filter((t) => t.isActive && t.locationId === (locations[0] || {}).id).sort((a, b) => a.label.localeCompare(b.label))
    .map((t) => ({ id: t.id, label: t.label, locationId: t.locationId, isActive: t.isActive, metadata: t.metadata, status: 'OPEN', dineInTabs: [], currentTab: null }));
  const STATUS_OF_ROOM = ['AVAILABLE', 'OCCUPIED', 'DIRTY', 'AVAILABLE', 'CLEANING', 'RESERVED', 'MAINTENANCE', 'AVAILABLE', 'OCCUPIED', 'AVAILABLE', 'DIRTY', 'AVAILABLE'];
  const rooms = empty ? [] : Array.from({ length: 12 }, (_, i) => ({
    id: uuid(10_000 + i), businessProfileId: BIZ, locationId: null, roomNumber: `${Math.floor(i / 6) + 1}0${(i % 6) + 1}`,
    roomType: ['STANDARD', 'DELUXE', 'SUITE', 'EXECUTIVE'][i % 4], floor: Math.floor(i / 6) + 1, capacity: 2 + (i % 3 === 2 ? 2 : 0),
    bedConfig: ['1 KING', '2 QUEEN', '1 QUEEN + 1 SINGLE'][i % 3], status: STATUS_OF_ROOM[i],
    basePriceUsdc: dec(38 + (i % 4) * 14, 8), weekendPriceUsdc: i % 2 ? dec(48 + (i % 4) * 14, 8) : null,
    amenities: ['AC', 'WIFI', 'TV'].concat(i % 3 === 0 ? ['BALCONY'] : []), imageUrls: [],
    currentReservationId: null, checkedInAt: null, checkoutDueAt: null, lastInspectedAt: daysAgo(i % 6), notes: null,
    createdAt: daysAgo(300), updatedAt: daysAgo(i % 5),
  }));
  const routeTemplates = empty ? [] : [
    ['Accra to Kumasi', 'Accra', 'Kumasi', 120, 300, ['07:00', '13:00']], ['Accra to Cape Coast', 'Accra', 'Cape Coast', 70, 150, ['08:30']],
    ['Accra to Takoradi', 'Accra', 'Takoradi', 95, 270, ['06:00', '14:00']], ['Kumasi to Tamale', 'Kumasi', 'Tamale', 140, 360, ['06:30']],
    ['Accra to Ho', 'Accra', 'Ho', 60, 180, ['09:00', '15:30']],
  ].map(([name, origin, destination, fare, mins, times], i) => ({
    id: uuid(11_000 + i), businessProfileId: BIZ, name, origin, destination, typicalFareUsdc: dec(fare / 15.5, 8), typicalDurationMins: mins,
    vehicleId: uuid(11_500 + (i % 2)), defaultDepartureTimes: times, notes: null, isActive: true, createdAt: daysAgo(200 - i * 20), updatedAt: daysAgo(30),
    vehicle: {
      id: uuid(11_500 + (i % 2)), businessProfileId: BIZ, type: 'VAN', make: 'Toyota', model: 'HiAce', year: 2021 + (i % 2), color: 'White',
      licensePlate: `GR-${4410 + i * 37}-2${i % 2}`, capacity: 15, imageUrl: null, isActive: true, driverName: PEOPLE[5 + i],
      driverPhone: `+23327${String(5550100 + i).padStart(7, '0')}`, driverPhotoUrl: null, metadata: null, createdAt: daysAgo(400), updatedAt: daysAgo(40),
    },
  }));
  const THEMES = [
    ['classic_light', 'Classic Light', 'FREE', 0, '#6C4FD1'], ['classic_dark', 'Classic Dark', 'FREE', 0, '#8B7BE8'],
    ['ember', 'Ember', 'NITRO_BRONZE', 500, '#E2603D'], ['forest', 'Forest', 'NITRO_BRONZE', 500, '#2F8F5B'],
  ].map(([key, name, tier, minAzmStake, accent], i) => ({
    id: uuid(12_000 + i), key, name, description: null, tier, minAzmStake, category: 'UNIVERSAL', tokenSet: { accent, background: '#FFFFFF', text: '#15141A' },
    typography: { fontFamily: 'Inter' }, borderRadius: 'medium', spacingScale: 1, previewImageUrl: null, isActive: true, displayOrder: i,
    createdAt: daysAgo(500), updatedAt: daysAgo(100),
  }));

  // ── Routes ──────────────────────────────────────────────────────────────────
  const r = (verb, pattern, feed, answer) => ({ verb, pattern, feed, full: false, answer });
  const routes = [

    // ═════════ Analytics ═════════
    // routes/businessOSRoutes.js GET /api/business-os/analytics/predictive — requirePermission('analytics.view'); { success, forecast: [{date, forecast, dow}], churnRisk: [{customerId, score, severity, lastOrder}], inventoryAlerts: [InventoryItem + ratio + severity] }
    r('GET', /^\/api\/business-os\/analytics\/predictive$/, 'analytics', () => need('analytics.view')
      || ok({ success: true, forecast: forecast(), churnRisk: NO_CHURN ? [] : churnRisk(), inventoryAlerts: inventoryAlerts() })),
    // routes/businessOSRoutes.js GET /api/business-os/analytics/customer?startDate&endDate — requirePermission('analytics.view'); { data: { totalOrders, uniqueCustomers, repeatRate, avgOrderValue, avgRating, reviewCount } } (no success key)
    r('GET', /^\/api\/business-os\/analytics\/customer$/, 'analytics', (m, body, url) => {
      const denial = need('analytics.view'); if (denial) return denial;
      const p = params(url);
      const from = p.get('startDate'); const to = p.get('endDate');
      const list = from && to ? orders.filter((o) => new Date(o.createdAt) >= new Date(from) && new Date(o.createdAt) <= new Date(to)) : orders;
      const byCustomer = {};
      list.forEach((o) => { (byCustomer[o.customerId] = byCustomer[o.customerId] || []).push(o); });
      const customers = Object.keys(byCustomer).length;
      const repeatRate = (Object.values(byCustomer).filter((a) => a.length > 1).length / Math.max(customers, 1)) * 100;
      if (PAID_TOTALS) {
        const paid = list.filter((o) => ['PAID', 'DELIVERED', 'COMPLETED'].includes(o.status));
        const ghsOrders = paid.filter((o) => o.currency === 'GHS');
        const usdcOrders = paid.filter((o) => o.currency !== 'GHS');
        const revenueUsdc = usdcOrders.reduce((s, o) => s + parseFloat(o.amountUsdc || 0), 0);
        const revenueGhs = ghsOrders.reduce((s, o) => s + parseFloat(o.amountGhs || 0), 0);
        const paidCustomers = new Set(paid.map((o) => o.customerId)).size;
        return ok({ data: {
          totalOrders: paid.length, uniqueCustomers: paidCustomers, repeatRate,
          avgOrderValue: usdcOrders.length ? revenueUsdc / usdcOrders.length : 0,
          avgOrderValueGhs: ghsOrders.length ? revenueGhs / ghsOrders.length : 0,
          revenueUsdc: revenueUsdc.toFixed(8), revenueGhs: revenueGhs.toFixed(2), ordersUsdc: usdcOrders.length, ordersGhs: ghsOrders.length,
          avgRating: reviewSum / Math.max(reviewCount, 1), reviewCount,
        } });
      }
      const avgOrderValue = list.reduce((s, o) => s + parseFloat(o.amountUsdc || 0), 0) / Math.max(list.length, 1);
      return ok({ data: { totalOrders: list.length, uniqueCustomers: customers, repeatRate, avgOrderValue, avgRating: reviewSum / Math.max(reviewCount, 1), reviewCount } });
    }),

    // ═════════ Marketing: promotions ═════════
    // routes/businessOSRoutes.js GET /api/business-os/marketing/promotions — requirePermission(marketing.view | marketing.promotions.manage); { data: [BusinessPromotion] } (no success key; Decimals as numbers; usage is usageCount)
    r('GET', /^\/api\/business-os\/marketing\/promotions$/, 'promotions', () => need(...PROMO_READ)
      || ok({ data: [...promos].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) })),
    // routes/businessOSRoutes.js POST /api/business-os/marketing/promotions — requirePermission(marketing.publish | marketing.promotions.manage); create({ ...req.body }); { data: promo }
    r('POST', /^\/api\/business-os\/marketing\/promotions$/, 'promo-write', (m, body) => {
      const denial = need(...PROMO_WRITE); if (denial) return denial;
      const data = coercePromo(body || {});
      const fault = promoFault('businessPromotion.create', data, true); if (fault) return fault;
      const row = writePromo(promoRow(promos.length + 50, {
        id: uuid(1500 + (seq += 1)), code: null, name: '', discountValue: 0, startDate: null, endDate: null, isActive: true,
        createdAt: new Date().toISOString(), notes: null,
      }), data);
      promos = [row, ...promos];
      addAudit('PROMOTION_PUBLISHED', 'BusinessPromotion', row.id, { name: row.name });
      return ok({ data: row });
    }),
    // routes/businessOSRoutes.js PATCH /api/business-os/marketing/promotions/:id — requirePermission(marketing.publish | marketing.promotions.manage); updateMany on { id, businessProfileId }; 404 { message } with no success key
    r('PATCH', /^\/api\/business-os\/marketing\/promotions\/([^/]+)$/, 'promo-write', (m, body) => {
      const denial = need(...PROMO_WRITE); if (denial) return denial;
      const row = promos.find((p) => p.id === m[1]);
      if (!row) return { status: 404, body: { message: 'Promotion not found' } };
      const WHITELIST = ['name', 'code', 'discountType', 'discountValue', 'buyQuantity', 'getQuantity', 'scope', 'minSpendUsdc', 'amountOffGhs', 'minSpendGhs', 'applicableProductIds', 'startDate', 'endDate', 'usageLimit', 'perCustomerLimit', 'isActive', 'notes'];
      const data = {};
      WHITELIST.forEach((k) => { if (body && body[k] !== undefined) data[k] = body[k]; });
      if (data.discountValue !== undefined) data.discountValue = parseFloat(data.discountValue);
      const fault = promoFault('businessPromotion.updateMany', data, false); if (fault) return fault;
      const next = writePromo(row, data);
      promos = promos.map((p) => (p.id === row.id ? next : p));
      return ok({ data: next });
    }),
    // routes/businessOSRoutes.js DELETE /api/business-os/marketing/promotions/:id — requirePermission(marketing.publish | marketing.promotions.manage); soft: isActive=false, endDate=now; { ok: true }
    r('DELETE', /^\/api\/business-os\/marketing\/promotions\/([^/]+)$/, 'promo-write', (m) => {
      const denial = need(...PROMO_WRITE); if (denial) return denial;
      const row = promos.find((p) => p.id === m[1]);
      if (!row) return { status: 404, body: { message: 'Promotion not found' } };
      promos = promos.map((p) => (p.id === row.id ? { ...p, isActive: false, endDate: new Date().toISOString(), updatedAt: new Date().toISOString() } : p));
      return ok({ ok: true });
    }),

    // ═════════ Marketing: ads (/api/ad-posts) ═════════
    // routes/adPostRoutes.js GET /api/ad-posts/active/:businessProfileId — public; { success, ads: [BusinessAdPost] } (those that have not expired, newest first)
    r('GET', /^\/api\/ad-posts\/active\/([^/]+)$/, 'ads', (m) => ok({ success: true, ads: m[1] === BIZ ? [...adPosts].filter((a) => new Date(a.expiresAt) > new Date()).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) : [] })),
    // routes/adPostRoutes.js POST /api/ad-posts — kybGate; controllers/adPostController.js create → services/marketplace/adPostService.js createAdPost: needs title and body, runs 24 hours, trusts the businessProfileId in the body (no ownership check); 201 the BusinessAdPost
    r('POST', /^\/api\/ad-posts$/, 'ads-write', (m, body) => {
      const gate = kybGate(); if (gate) return gate;
      const b = body || {};
      if (!b.businessProfileId) return invalid('businessProfileId is required.');
      if (!b.title) return invalid('title is required.');
      if (!b.bodyText) return invalid('body is required.');
      if (b.businessProfileId !== BIZ) return invalid('Business not found.');
      if (profile.isSuspended) return invalid('Cannot post ads while suspended.');
      const ad = {
        id: uuid(2600 + (seq += 1)), businessProfileId: BIZ, templateType: b.templateType || 'GENERAL', title: b.title, bodyText: b.bodyText,
        mediaUrl: b.mediaUrl || profile.logoUrl || null, ctaLabel: b.ctaLabel || null, ctaTarget: b.ctaTarget || null, storyId: 100 + seq,
        status: 'ACTIVE', expiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString(), createdAt: new Date().toISOString(),
      };
      adPosts = [ad, ...adPosts];
      addAudit('AD_PUBLISHED', 'BusinessAdPost', ad.id, { title: ad.title });
      return created(ad);
    }),
    // routes/adPostRoutes.js DELETE /api/ad-posts/:id — protect only; services/businessAdService.js removeAdPost finds the business by the caller's OWN ownership: 400 'Business profile not found.' for staff and admins; { success }
    r('DELETE', /^\/api\/ad-posts\/([^/]+)$/, 'ads-write', (m) => {
      if (!isOwner) return invalid('Business profile not found.');
      if (!adPosts.some((a) => a.id === m[1])) return invalid('Ad post not found.');
      adPosts = adPosts.filter((a) => a.id !== m[1]);
      return ok({ success: true });
    }),

    // ═════════ Marketing: followers and broadcasts ═════════
    // routes/businessOSRoutes.js GET /api/business-os/marketing/followers — requirePermission(marketing.view | followers.broadcast); { data: { total, wantNews, newThisMonth } }
    r('GET', /^\/api\/business-os\/marketing\/followers$/, 'followers', () => need('marketing.view', 'followers.broadcast')
      || ok({ data: empty ? { total: 0, wantNews: 0, newThisMonth: 0 } : { total: 214, wantNews: 201, newThisMonth: 27 } })),
    // routes/businessOSRoutes.js GET /api/business-os/marketing/broadcast/history — requirePermission(marketing.view | followers.broadcast); services/marketplace/shopNews.js: { success, broadcasts: [{id,title,message,recipientCount,sentAt}], total, page, totalPages, perWeek, leftThisWeek, nextAt }
    r('GET', /^\/api\/business-os\/marketing\/broadcast\/history$/, 'broadcasts', () => {
      const denial = need('marketing.view', 'followers.broadcast'); if (denial) return denial;
      return ok({ success: true, broadcasts: [...broadcasts].sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt)), total: broadcasts.length, page: 1, totalPages: 1, perWeek: 3, leftThisWeek: Math.max(0, 3 - newsThisWeek()), nextAt: newsThisWeek() < 3 ? null : new Date(Date.now() + 2 * DAY).toISOString() });
    }),
    // routes/businessOSRoutes.js POST /api/business-os/marketing/broadcast — requirePermission(marketing.publish | followers.broadcast); 400 { message } with no message; 3 in 7 days, then 429; { ok, sentTo }
    r('POST', /^\/api\/business-os\/marketing\/broadcast$/, 'promo-write', (m, body) => {
      const denial = need('marketing.publish', 'followers.broadcast'); if (denial) return denial;
      if (!body || !String(body.message || '').trim()) return { status: 400, body: { message: 'Message required' } };
      if (newsThisWeek() >= 3) return { status: 429, body: { message: 'Broadcast limit reached (3 per week). Try again later.' } };
      broadcasts = [{ id: uuid(2100 + (seq += 1)), title: body.title || null, message: body.message, recipientCount: 201, sentAt: new Date().toISOString() }, ...broadcasts];
      return ok({ ok: true, sentTo: 201 });
    }),

    // ═════════ Showcase ═════════
    // routes/showcaseRoutes.js GET /api/showcases/:businessProfileId — public; { success, items: [BusinessShowcase] } (active only, by displayOrder)
    r('GET', /^\/api\/showcases\/([^/]+)$/, 'showcase', (m) => ok({ success: true, items: m[1] === BIZ ? activeSlides() : [] })),
    // routes/showcaseRoutes.js POST /api/showcases/reorder — kybGate, then owner or marketing.publish | showcase.manage | storefront.manage; body { slides: [{id, sortOrder}] }; { success }
    r('POST', /^\/api\/showcases\/reorder$/, 'showcase-write', (m, body) => {
      const gate = kybGate() || showcaseActor(null); if (gate) return gate;
      const list = body && Array.isArray(body.orderedIds) ? body.orderedIds.map((id, i) => ({ id, displayOrder: i }))
        : body && Array.isArray(body.slides) ? body.slides.map((s, i) => ({ id: s && s.id, displayOrder: Number.isInteger(s && (s.sortOrder ?? s.displayOrder)) ? (s.sortOrder ?? s.displayOrder) : i })) : null;
      if (!list) return fail(400, 'Send the slides in their new order.', { code: 'INVALID_ORDER' });
      const ids = list.map((o) => o.id);
      if (!ids.length || ids.length > 100 || ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length || list.some((o) => o.displayOrder < 0 || o.displayOrder > 10000)) {
        return fail(400, 'The new order is not valid.', { code: 'INVALID_ORDER' });
      }
      if (ids.some((id) => !slides.some((s) => s.id === id))) return fail(404, 'Slide not found.', { code: 'NOT_FOUND' });
      slides = slides.map((s) => { const o = list.find((x) => x.id === s.id); return o ? { ...s, displayOrder: o.displayOrder } : s; });
      return ok({ success: true });
    }),
    // routes/showcaseRoutes.js POST /api/showcases — kybGate, then the showcase actor; mediaUrl must be http(s); 30 active at most; 201 { success, item }
    r('POST', /^\/api\/showcases$/, 'showcase-write', (m, body) => {
      const gate = kybGate() || showcaseActor((body || {}).businessProfileId || null); if (gate) return gate;
      const { mediaUrl, mediaType, thumbnailUrl } = body || {};
      if (!isHttpUrl(mediaUrl)) return fail(400, 'A photo or video link is required.', { code: 'INVALID_MEDIA_URL' });
      if (thumbnailUrl != null && thumbnailUrl !== '' && !isHttpUrl(thumbnailUrl)) return fail(400, 'The thumbnail link is not valid.', { code: 'INVALID_THUMBNAIL_URL' });
      const kind = String(mediaType || 'IMAGE').toUpperCase();
      if (!['IMAGE', 'VIDEO'].includes(kind)) return fail(400, 'Media must be a photo or a video.', { code: 'INVALID_MEDIA_TYPE' });
      const active = activeSlides();
      if (active.length >= 30) return fail(409, 'A showcase holds up to 30 slides. Remove one first.', { code: 'SHOWCASE_FULL' });
      const item = {
        id: uuid(3200 + (seq += 1)), businessProfileId: BIZ, mediaUrl, mediaType: kind, thumbnailUrl: thumbnailUrl || null,
        caption: typeof body.caption === 'string' && body.caption.trim() ? body.caption.trim() : null,
        displayOrder: active.length ? Math.max(...active.map((s) => s.displayOrder)) + 1 : 0, isActive: true, createdAt: new Date().toISOString(),
      };
      slides = [...slides, item];
      return created({ success: true, item });
    }),
    // routes/showcaseRoutes.js DELETE /api/showcases/:id — kybGate, showcase actor; hides the slide (isActive false); { success }
    r('DELETE', /^\/api\/showcases\/([^/]+)$/, 'showcase-write', (m) => {
      const gate = kybGate() || showcaseActor(null); if (gate) return gate;
      const slide = slides.find((s) => s.id === m[1] && s.isActive);
      if (!slide) return fail(404, 'Slide not found.', { code: 'NOT_FOUND' });
      slides = slides.map((s) => (s.id === slide.id ? { ...s, isActive: false } : s));
      return ok({ success: true });
    }),
    // routes/showcaseRoutes.js POST /api/showcases/:id/publish — kybGate, showcase actor naming its own business; saves the active slides as a version; 201 { success, version }
    r('POST', /^\/api\/showcases\/([^/]+)\/publish$/, 'showcase-write', (m, body) => {
      const gate = kybGate() || showcaseActor(m[1]); if (gate) return gate;
      const label = body && body.label;
      if (label != null && (typeof label !== 'string' || label.length > 200)) return fail(400, 'A label is at most 200 characters.', { code: 'INVALID_LABEL' });
      const active = activeSlides();
      if (active.length === 0) return fail(400, 'Add a slide before saving a version.', { code: 'SHOWCASE_EMPTY' });
      const version = { id: uuid(3600 + (seq += 1)), businessProfileId: BIZ, snapshot: snapshotOf(active), label: label ? label.trim() : null, publishedBy: String(who.user.id), createdAt: new Date().toISOString() };
      versions = [version, ...versions];
      return created({ success: true, version });
    }),
    // routes/showcaseRoutes.js GET /api/showcases/:id/versions — kybGate, showcase actor; { success, versions: [{id, label, publishedBy, createdAt, slideCount}] } newest first
    r('GET', /^\/api\/showcases\/([^/]+)\/versions$/, 'versions', (m) => {
      const gate = kybGate() || showcaseActor(m[1]); if (gate) return gate;
      return ok({
        success: true,
        versions: [...versions].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 50)
          .map((v) => ({ id: v.id, label: v.label, publishedBy: v.publishedBy, createdAt: v.createdAt, slideCount: Array.isArray(v.snapshot) ? v.snapshot.length : 0 })),
      });
    }),
    // routes/showcaseRoutes.js POST /api/showcases/:id/revert/:versionId — kybGate, showcase actor; replaces every slide (new ids) and saves a version; { success, message }. The server keeps only http(s) media; the seeded slides here are drawn inline (data:), so those are kept too.
    r('POST', /^\/api\/showcases\/([^/]+)\/revert\/([^/]+)$/, 'showcase-write', (m) => {
      const gate = kybGate() || showcaseActor(m[1]); if (gate) return gate;
      const version = versions.find((v) => v.id === m[2]);
      if (!version) return fail(404, 'Version not found.', { code: 'NOT_FOUND' });
      const snap = (Array.isArray(version.snapshot) ? version.snapshot : []).filter((s) => s && (isHttpUrl(s.mediaUrl) || String(s.mediaUrl).startsWith('data:image/')));
      slides = snap.map((s, i) => ({
        id: uuid(3300 + (seq += 1)), businessProfileId: BIZ, mediaUrl: s.mediaUrl, mediaType: ['IMAGE', 'VIDEO'].includes(s.mediaType) ? s.mediaType : 'IMAGE',
        thumbnailUrl: s.thumbnailUrl || null, caption: typeof s.caption === 'string' ? s.caption.slice(0, 500) : null,
        displayOrder: Number.isInteger(s.displayOrder) ? s.displayOrder : i, isActive: s.isActive !== false, createdAt: new Date().toISOString(),
      }));
      versions = [{ id: uuid(3700 + (seq += 1)), businessProfileId: BIZ, snapshot: snap, label: `Reverted to ${new Date(version.createdAt).toISOString().slice(0, 16).replace('T', ' ')}`, publishedBy: String(who.user.id), createdAt: new Date().toISOString() }, ...versions];
      return ok({ success: true, message: 'Showcase restored.' });
    }),

    // ═════════ Web ordering ═════════
    // routes/storefrontRoutes.js GET /api/storefront/:id/render — public, cached; 404 { success, message } with no published layout; { success, data: { business, experience, theme: { tokenSet }, layout, publishedAt } }
    r('GET', /^\/api\/storefront\/([^/]+)\/render$/, 'storefront', (m) => {
      if (m[1] !== BIZ || empty) return notFound('Storefront not available.');
      return ok({
        success: true,
        data: {
          business: { name: bizProfile.businessName, category: CATEGORY, logoUrl: null, coverPhotoUrl: null, averageRating: 4.6, phoneNumber: profile.phoneNumber, escrowProtectionAvailable: escrowAvailable() },
          // experienceBlueprintService.defaultsForCategory(FOOD_BEVERAGE); other categories differ and are not followed here
          experience: {
            schemaVersion: 1, preset: 'DINING_JOURNEY', navigation: { mode: 'CONTEXTUAL', showProgress: true, allowDirectJump: false },
            detail: { presentation: 'DISH_DOSSIER', showGallery: true, showSpecifications: true, showOptions: true, showQuantity: true },
            customerContext: { enabled: true, tableNumber: true, serviceMode: true, passenger: false },
            commit: { style: 'PAPER_RIP', persistentTray: true }, motion: { tempo: 'BALANCED', reducedMotionSafe: true },
          },
          theme: { id: THEMES[2].id, key: THEMES[2].key, name: THEMES[2].name, tokenSet: THEMES[2].tokenSet, typography: THEMES[2].typography, borderRadius: THEMES[2].borderRadius, spacingScale: THEMES[2].spacingScale },
          layout: {
            schemaVersion: 1, gridColumns: 4,
            tiles: [
              { id: 'tile_hero01', widgetType: 'hero_header', position: { row: 0, col: 0, rowSpan: 2, colSpan: 4 }, props: {} },
              { id: 'tile_grid01', widgetType: 'product_grid', position: { row: 2, col: 0, rowSpan: 4, colSpan: 4 }, props: {} },
            ],
          },
          publishedAt: daysAgo(14),
        },
      });
    }),
    // routes/storefrontRoutes.js GET /api/storefront/themes — public; { success, data: [BusinessStorefrontTheme] } (the Web Ordering page's fallback; it ignores the answer)
    r('GET', /^\/api\/storefront\/themes$/, 'storefront', () => ok({ success: true, data: THEMES })),
    // routes/businessOSRoutes.js GET /api/business-os/restaurant/tables — requirePermission('restaurant.tables.manage'); { success, tables: [{id,label,locationId,isActive,metadata,status,dineInTabs,currentTab}] }
    r('GET', /^\/api\/business-os\/restaurant\/tables$/, 'tables', () => need('restaurant.tables.manage') || ok({ success: true, tables: floorTables() })),
    // routes/businessOSRoutes.js GET /api/business-os/hotel/rooms — requirePermission('hotel.rooms.view'); { success, rooms: [HotelRoom] }
    r('GET', /^\/api\/business-os\/hotel\/rooms$/, 'rooms', (m, body, url) => {
      const denial = need('hotel.rooms.view'); if (denial) return denial;
      const p = params(url);
      return ok({ success: true, rooms: rooms.filter((x) => (!p.get('status') || x.status === p.get('status')) && (!p.get('roomType') || x.roomType === p.get('roomType'))) });
    }),
    // routes/businessOSRoutes.js GET /api/business-os/transit/routes — requirePermission('transit.trips.view'); { success, templates: [TransitRouteTemplate + vehicle] } (not `routes`)
    r('GET', /^\/api\/business-os\/transit\/routes$/, 'routes', () => need('transit.trips.view') || ok({ success: true, templates: routeTemplates })),

    // ═════════ Storefront analytics ═════════
    // routes/storefrontRoutes.js GET /api/storefront/me/analytics?days= — requirePermission('storefront.manage'), then reads req.user.businessProfileId, which the JWT never carries: always 400 { success, message }. ?ideal answers { success, data } as it would with the business resolved
    r('GET', /^\/api\/storefront\/me\/analytics$/, 'sfanalytics', (m, body, url) => {
      const denial = need('storefront.manage'); if (denial) return denial;
      if (!IDEAL) return invalid('Business profile required.');
      return ok({ success: true, data: storefrontAnalytics(parseInt(params(url).get('days'), 10) || 30) });
    }),

    // ═════════ Business profile (Settings, Marketing, Web Ordering) ═════════
    // routes/businessRoutes.js PATCH /api/business/profile — Zod edge schema first (400 { success, errors }), then controllers/businessController.js updateBusinessProfile: owner or settings.manage (403 otherwise; an admin is neither), services/businessService.js UPDATABLE_FIELDS only, 400 'No valid fields to update.' when none; { success, businessProfile }
    r('PATCH', /^\/api\/business\/profile$/, 'settings-write', (m, body) => {
      const b = body || {};
      const errors = {};
      if (b.businessName !== undefined) {
        const name = typeof b.businessName === 'string' ? b.businessName.trim() : null;
        if (name === null) errors.businessName = ['Expected string, received ' + typeof b.businessName];
        else if (name.length < 2 || name.length > 100) errors.businessName = ['businessName must be 2–100 chars.'];
      }
      if (b.description !== undefined && typeof b.description === 'string' && b.description.length > 500) errors.description = ['description must be max 500 chars.'];
      ['category', 'website', 'logoUrl', 'phoneNumber', 'contactEmail', 'address', 'country'].forEach((k) => {
        if (b[k] !== undefined && typeof b[k] !== 'string') errors[k] = ['Expected string, received ' + (b[k] === null ? 'null' : typeof b[k])];
      });
      if (b.offerEscrowProtection !== undefined && typeof b.offerEscrowProtection !== 'boolean') errors.offerEscrowProtection = ['Expected boolean, received ' + typeof b.offerEscrowProtection];
      if (Object.keys(errors).length) return { status: 400, body: { success: false, errors } };
      if (!actorOk('settings.manage')) return refused('You do not have permission to edit this business.');
      const UPDATABLE = ['businessName', 'description', 'website', 'logoUrl', 'phoneNumber', 'contactEmail', 'address', 'country', 'category', 'coverPhotoUrl', 'adAccentColor', 'offerEscrowProtection', 'offeredCategories'];
      const data = {};
      for (const [key, value] of Object.entries(b)) {
        if (!UPDATABLE.includes(key)) continue;
        if (key === 'category') { if (VALID_CATEGORIES.includes(value)) data.category = value; continue; }
        if (key === 'businessName') { data.businessName = String(value || '').trim(); continue; }
        if (key === 'adAccentColor') {
          if (value === null || value === '') { data.adAccentColor = null; continue; }
          if (!/^#[0-9A-Fa-f]{6}$/.test(value)) return invalid('adAccentColor must be a 6-digit hex color like "#FFAA00".');
          data.adAccentColor = value; continue;
        }
        if (key === 'offeredCategories') {
          const list = value === null ? [] : value;
          for (const c of list) if (!VALID_CATEGORIES.includes(c)) return invalid(`offeredCategories contains an unknown category: ${c}`);
          data.offeredCategories = [...new Set(list)]; continue;
        }
        if (key === 'offerEscrowProtection') {
          data.businessMeta = { ...(profile.businessMeta || {}), escrowProtection: { ...((profile.businessMeta || {}).escrowProtection || {}), enabled: value } };
          continue;
        }
        data[key] = value;
      }
      if (Object.keys(data).length === 0) return invalid('No valid fields to update.');
      const finalCategory = data.category ?? profile.category;
      if ((data.offeredCategories ?? profile.offeredCategories).includes(finalCategory)) {
        return invalid(`offeredCategories must not repeat the primary category (${finalCategory}); it lists only ADDITIONAL offerings.`);
      }
      Object.assign(profile, data, { updatedAt: new Date().toISOString() });
      addAudit('SETTINGS_UPDATED', 'BUSINESS_PROFILE', BIZ, { fields: Object.keys(data) });
      return ok({ success: true, businessProfile: { ...profile, escrowProtectionAvailable: escrowAvailable() } });
    }),
    // routes/businessRoutes.js GET /api/business/me → controllers/businessController.js getMyBusiness: owner or staff of the business (404 for an admin, who is neither); { success, business (+ user, escrowProtectionAvailable), access: { isOwner, permissions } }
    r('GET', /^\/api\/business\/me$/, 'profile', () => {
      if (isAdmin && !isOwner) return notFound('You have no business profile.');
      return ok({
        success: true,
        business: {
          ...profile, escrowProtectionAvailable: escrowAvailable(),
          user: isOwner ? { id: bizProfile.userId, username: 'abby', profilePictureUrl: null, azamanId: 'AZM-ABBY-20', kycStatus: 'VERIFIED' } : { username: 'abby' },
        },
        access: { isOwner, permissions: isOwner ? ['*'] : ALL_KEYS.filter((k) => holds(k)) },
      });
    }),
    // routes/oracleRoutes.js GET /api/oracle/rates — public; { success, data: { pair, liveUsdToGhs, liveRetailRate, ... } } (the cedi figure beside a dollar one on the Storefront Analytics cards)
    r('GET', /^\/api\/oracle\/rates$/, 'oracle', () => ok({
      success: true,
      data: {
        pair: 'USDC/GHS', settlementCurrency: 'USDC', displayCurrency: 'GHS', liveUsdToGhs: 15.42, liveRetailRate: 15.78, liveCorporateRate: 15.61,
        bankMargin: 3, thirdPartyMargin: 2, rateSource: 'YELLOWCARD', lastSync: minutesAgo(4), lastExternalSync: minutesAgo(4),
        lastAdminSetAt: null, lastEchoAt: null, externalRateAgeSeconds: 240, isFresh: true, rateFreshnessMaxAgeSeconds: 900,
        refreshIntervalSeconds: 600, savedRate: null,
      },
    })),

    // ═════════ Locations ═════════
    // controllers/businessLocationController.js GET /api/business/locations — owner or locations.manage | restaurant.tables.manage | reservations.view | reservations.manage; 404 'No business profile found.' for an admin; { success, locations: [BusinessLocation + tables(active)] } (all of them, inactive too; latitude and longitude are Decimals, so JSON numbers)
    r('GET', /^\/api\/business\/locations$/, 'locations', () => locActor(['locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage'])
      || ok({ success: true, locations: [...locations].sort((a, b) => (Number(b.isPrimary) - Number(a.isPrimary)) || (new Date(a.createdAt) - new Date(b.createdAt))).map(withTables) })),
    // controllers/businessLocationController.js POST /api/business/locations — locations.manage; services/businessLocationService.js createLocation (no label/address check of its own); 201 { success, location }
    r('POST', /^\/api\/business\/locations$/, 'location-write', (m, body) => {
      const denial = locActor(['locations.manage']); if (denial) return denial;
      const b = body || {};
      // Coordinates are optional (backend #484): both missing is an online-only location; one alone is refused.
      const noPoint = (b.latitude === undefined || b.latitude === null) && (b.longitude === undefined || b.longitude === null);
      const lat = noPoint ? null : parseFloat(b.latitude); const lng = noPoint ? null : parseFloat(b.longitude);
      if (!noPoint && (Number.isNaN(lat) || lat < -90 || lat > 90)) return invalid('Invalid latitude.');
      if (!noPoint && (Number.isNaN(lng) || lng < -180 || lng > 180)) return invalid('Invalid longitude.');
      if (locations.length >= 20) return invalid('Max 20 locations per business.');
      const gallery = Array.isArray(b.galleryUrls) ? b.galleryUrls.slice(0, 10).map((u) => String(u).trim()).filter(Boolean) : [];
      if (b.isPrimary) locations = locations.map((l) => (l.isPrimary ? { ...l, isPrimary: false } : l));
      const loc = locRow(locations.length + 20, {
        id: uuid(4600 + (seq += 1)), label: String(b.label).trim().slice(0, 100), address: String(b.address).trim().slice(0, 255),
        city: b.city ? String(b.city).slice(0, 100) : null, region: b.region ? String(b.region).slice(0, 100) : null, country: b.country ? String(b.country).slice(0, 2) : null,
        latitude: noPoint ? null : dec(lat, 7), longitude: noPoint ? null : dec(lng, 7), phoneNumber: b.phoneNumber ? String(b.phoneNumber).slice(0, 20) : null,
        operatingHours: b.operatingHours || null, galleryUrls: gallery.length ? gallery : null, isPrimary: !!b.isPrimary, isActive: true,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });
      locations = [...locations, loc];
      addAudit('LOCATION_CREATED', 'BusinessLocation', loc.id, { label: loc.label });
      return created({ success: true, location: loc });
    }),
    // controllers/businessLocationController.js PATCH /api/business/locations/:id — locations.manage; the point moves as a pair (both numbers, or both empty to take it away); { success, location }
    r('PATCH', /^\/api\/business\/locations\/([^/]+)$/, 'location-write', (m, body) => {
      const denial = locActor(['locations.manage']); if (denial) return denial;
      const loc = locations.find((l) => l.id === m[1]);
      if (!loc) return notFound('Location not found or not owned by this business.');
      const FIELDS = ['label', 'address', 'city', 'region', 'country', 'phoneNumber', 'operatingHours', 'galleryUrls', 'isPrimary', 'isActive'];
      const data = {};
      for (const [k, v] of Object.entries(body || {})) {
        if (!FIELDS.includes(k)) continue;
        data[k] = k === 'galleryUrls' ? (Array.isArray(v) ? v.slice(0, 10).map((u) => String(u).trim()).filter(Boolean) : null) : v;
      }
      if ('latitude' in (body || {}) || 'longitude' in (body || {})) {
        const none = (v) => v === null || v === undefined || String(v).trim() === '';
        if (none(body.latitude) !== none(body.longitude)) return invalid('Give both latitude and longitude, or neither.');
        data.latitude = none(body.latitude) ? null : Number(body.latitude);
        data.longitude = none(body.longitude) ? null : Number(body.longitude);
      }
      if (Object.keys(data).length === 0) return invalid('No valid fields to update.');
      if (data.isPrimary === true) locations = locations.map((l) => (l.id !== loc.id && l.isPrimary ? { ...l, isPrimary: false } : l));
      const next = { ...loc, ...data, updatedAt: new Date().toISOString() };
      locations = locations.map((l) => (l.id === loc.id ? next : l));
      addAudit('LOCATION_UPDATED', 'BusinessLocation', loc.id, { label: next.label });
      return ok({ success: true, location: next });
    }),
    // controllers/businessLocationController.js DELETE /api/business/locations/:id — locations.manage; soft (isActive false); { success }
    r('DELETE', /^\/api\/business\/locations\/([^/]+)$/, 'location-write', (m) => {
      const denial = locActor(['locations.manage']); if (denial) return denial;
      const loc = locations.find((l) => l.id === m[1]);
      if (!loc) return notFound('Location not found.');
      locations = locations.map((l) => (l.id === loc.id ? { ...l, isActive: false, updatedAt: new Date().toISOString() } : l));
      addAudit('LOCATION_DEACTIVATED', 'BusinessLocation', loc.id, { label: loc.label });
      return ok({ success: true });
    }),
    // controllers/businessLocationController.js GET /api/business/locations/:id/tables — restaurant.tables.manage | restaurant.dinein.manage | locations.manage; { success, tables: [BusinessTable] } (active only, by label)
    r('GET', /^\/api\/business\/locations\/([^/]+)\/tables$/, 'loctables', (m) => {
      const denial = locActor(['restaurant.tables.manage', 'restaurant.dinein.manage', 'locations.manage']); if (denial) return denial;
      if (!locations.some((l) => l.id === m[1])) return notFound('Location not found.');
      return ok({ success: true, tables: tables.filter((t) => t.locationId === m[1] && t.isActive).sort((a, b) => a.label.localeCompare(b.label)) });
    }),
    // controllers/businessLocationController.js POST /api/business/locations/:id/tables — restaurant.tables.manage | locations.manage; label unique per location, deleted tables included (409); 201 { success, table }
    r('POST', /^\/api\/business\/locations\/([^/]+)\/tables$/, 'location-write', (m, body) => {
      const denial = locActor(['restaurant.tables.manage', 'locations.manage']); if (denial) return denial;
      if (!locations.some((l) => l.id === m[1])) return notFound('Location not found or not owned by this business.');
      const label = String((body || {}).label || '').trim().slice(0, 50);
      if (!label) return invalid('Table label is required.');
      if (tables.some((t) => t.locationId === m[1] && t.label === label)) return fail(409, 'A table with this label already exists at this location.');
      const table = { id: uuid(4700 + (seq += 1)), locationId: m[1], label, isActive: true, metadata: null, createdAt: new Date().toISOString() };
      tables = [...tables, table];
      return created({ success: true, table });
    }),
    // controllers/businessLocationController.js DELETE /api/business/tables/:id — restaurant.tables.manage | locations.manage; soft; { success }
    r('DELETE', /^\/api\/business\/tables\/([^/]+)$/, 'location-write', (m) => {
      const denial = locActor(['restaurant.tables.manage', 'locations.manage']); if (denial) return denial;
      const table = tables.find((t) => t.id === m[1]);
      if (!table) return notFound('Table not found.');
      tables = tables.map((t) => (t.id === table.id ? { ...t, isActive: false } : t));
      return ok({ success: true });
    }),
    // routes/businessOSRoutes.js GET /api/business-os/locations/:id/hours-exceptions — requirePermission('locations.manage'); { success, exceptions } by date
    r('GET', /^\/api\/business-os\/locations\/([^/]+)\/hours-exceptions$/, 'exceptions', (m) => {
      const denial = need('locations.manage'); if (denial) return denial;
      if (!locations.some((l) => l.id === m[1])) return notFound('Location not found.');
      return ok({ success: true, exceptions: exceptions.filter((e) => e.locationId === m[1]).sort((a, b) => new Date(a.date) - new Date(b.date)) });
    }),
    // routes/businessOSRoutes.js POST /api/business-os/locations/:id/hours-exceptions — requirePermission('locations.manage'); 400 'date is required.'; upsert on (location, date); { success, exception }
    r('POST', /^\/api\/business-os\/locations\/([^/]+)\/hours-exceptions$/, 'location-write', (m, body) => {
      const denial = need('locations.manage'); if (denial) return denial;
      if (!locations.some((l) => l.id === m[1])) return notFound('Location not found.');
      const b = body || {};
      if (!b.date) return invalid('date is required.');
      const day = new Date(Date.UTC(new Date(b.date).getUTCFullYear(), new Date(b.date).getUTCMonth(), new Date(b.date).getUTCDate())).toISOString();
      const existing = exceptions.find((e) => e.locationId === m[1] && e.date === day);
      const row = { id: existing ? existing.id : uuid(4800 + (seq += 1)), locationId: m[1], date: day, isClosed: !!b.isClosed, openTime: b.openTime ?? null, closeTime: b.closeTime ?? null, note: b.note ?? null, createdAt: existing ? existing.createdAt : new Date().toISOString(), updatedAt: new Date().toISOString() };
      exceptions = existing ? exceptions.map((e) => (e.id === existing.id ? row : e)) : [...exceptions, row];
      return ok({ success: true, exception: row });
    }),
    // routes/businessOSRoutes.js DELETE /api/business-os/locations/:id/hours-exceptions/:exceptionId — requirePermission('locations.manage'); { success, message }
    r('DELETE', /^\/api\/business-os\/locations\/([^/]+)\/hours-exceptions\/([^/]+)$/, 'location-write', (m) => {
      const denial = need('locations.manage'); if (denial) return denial;
      if (!locations.some((l) => l.id === m[1])) return notFound('Location not found.');
      if (!exceptions.some((e) => e.id === m[2])) return invalid('\nInvalid `prisma.businessLocationHoursException.delete()` invocation:\n\nAn operation failed because it depends on one or more records that were required but not found. No record was found for a delete.');
      exceptions = exceptions.filter((e) => e.id !== m[2]);
      return ok({ success: true, message: 'Exception deleted.' });
    }),

    // ═════════ Business groups ═════════
    // routes/businessOSRoutes.js GET /api/business-os/group-stats — protect only; services/businessOS/businessGroupService.js getGroupStats finds the businesses the CALLER owns (staff and admins own none: zeros); { success, totalRevenue, totalOrders, totalEmployees, avgRating, businesses: [{id,name,type,revenue,orders,employees,rating,delta,location}] }
    r('GET', /^\/api\/business-os\/group-stats$/, 'groups', () => {
      if (!isOwner || empty) return ok({ success: true, totalRevenue: 0, totalOrders: 0, totalEmployees: 0, avgRating: 0, businesses: [] });
      const rated = GROUP.filter((b) => b.rating > 0);
      return ok({
        success: true, totalRevenue: GROUP.reduce((s, b) => s + b.revenue, 0), totalOrders: GROUP.reduce((s, b) => s + b.orders, 0),
        totalEmployees: GROUP.reduce((s, b) => s + b.employees, 0), avgRating: Math.round((rated.reduce((s, b) => s + b.rating, 0) / rated.length) * 10) / 10, businesses: GROUP,
      });
    }),

    // ═════════ Messaging channels ═════════
    // routes/businessOSRoutes.js GET /api/business-os/messaging-config — protect only; finds the business by the caller's own ownership (staff and admins get all-false); { open, waConnected, waPhoneNumber, smsConnected, smsSenderId, smsProvider, lastTestNumber, lastTestAt } (no success key)
    r('GET', /^\/api\/business-os\/messaging-config$/, 'msg-config', () => ok(msgSees()
      ? { open: true, waConnected: msg.waConnected, waPhoneNumber: msg.waPhoneNumber, smsConnected: msg.smsConnected, smsSenderId: msg.smsSenderId, smsProvider: msg.smsProvider, lastTestNumber: msg.lastTestNumber, lastTestAt: msg.lastTestAt }
      : { open: true, waConnected: false, smsConnected: false })),
    // routes/businessOSRoutes.js GET /api/business-os/messaging-config/preferences — protect only; the caller's own business; { preferences } (no success key)
    r('GET', /^\/api\/business-os\/messaging-config\/preferences$/, 'msg-prefs', () => ok({ preferences: msgSees() && prefRow ? prefRow : {} })),
    // routes/businessOSRoutes.js GET /api/business-os/messaging-stats — protect only; the caller's own business; { whatsapp, sms, messages, whatsappCount, smsCount, failed } (cedi cost as numbers)
    r('GET', /^\/api\/business-os\/messaging-stats$/, 'msg-stats', () => ok(msgSees() && !empty
      ? { whatsapp: 13.3, sms: 11.6, messages: 612, whatsappCount: 380, smsCount: 232, failed: 7 }
      : { whatsapp: 0, sms: 0, messages: 0 })),
    // routes/businessOSRoutes.js POST /api/business-os/messaging-config/whatsapp — requirePermission('settings.manage'); { success, waConnected, waPhoneNumber }. The portal sends these as GET (see GET below)
    r('POST', /^\/api\/business-os\/messaging-config\/whatsapp$/, 'msg-write', (m, body) => {
      const denial = need('settings.manage'); if (denial) return denial;
      const b = body || {};
      if (b.action === 'disconnect') { msg.waConnected = false; return ok({ success: true, waConnected: false }); }
      if (!b.phoneNumber || !b.apiKey) return invalid('Phone number and API key required');
      Object.assign(msg, { waConnected: true, waPhoneNumber: b.phoneNumber });
      return ok({ success: true, waConnected: true, waPhoneNumber: b.phoneNumber });
    }),
    // routes/businessOSRoutes.js POST /api/business-os/messaging-config/sms — requirePermission('settings.manage'); { success, smsConnected, smsSenderId }
    r('POST', /^\/api\/business-os\/messaging-config\/sms$/, 'msg-write', (m, body) => {
      const denial = need('settings.manage'); if (denial) return denial;
      const b = body || {};
      if (b.action === 'disconnect') { msg.smsConnected = false; return ok({ success: true, smsConnected: false }); }
      if (!b.apiKey || !b.senderId) return invalid('API key and sender ID required');
      Object.assign(msg, { smsConnected: true, smsSenderId: b.senderId, smsProvider: b.provider || 'africas_talking' });
      return ok({ success: true, smsConnected: true, smsSenderId: b.senderId });
    }),
    // routes/businessOSRoutes.js POST /api/business-os/messaging-config/test — requirePermission('settings.manage'); { success, message }
    r('POST', /^\/api\/business-os\/messaging-config\/test$/, 'msg-write', (m, body) => {
      const denial = need('settings.manage'); if (denial) return denial;
      const b = body || {};
      if (!b.phoneNumber) return invalid('Phone number required');
      if (empty) return invalid('No messaging config found');
      const connected = b.channel === 'whatsapp' ? msg.waConnected : b.channel === 'sms' ? msg.smsConnected : false;
      if (!connected) return invalid(`Channel ${b.channel} is not connected`);
      Object.assign(msg, { lastTestNumber: b.phoneNumber, lastTestAt: new Date().toISOString() });
      return ok({ success: true, message: `Test message sent to ${b.phoneNumber}` });
    }),
    // routes/businessOSRoutes.js PATCH /api/business-os/messaging-config/preferences — requirePermission('settings.manage'); merges into the shared preferences row; { success, preferences }
    r('PATCH', /^\/api\/business-os\/messaging-config\/preferences$/, 'msg-write', (m, body) => {
      const denial = need('settings.manage'); if (denial) return denial;
      if (!body || !body.preferences) return invalid('Preferences required');
      prefRow = { ...(prefRow || {}), ...body.preferences };
      return ok({ success: true, preferences: prefRow });
    }),
    // MessagingChannels.jsx calls request(path, 'PATCH', body): apiCore reads its second argument as the options object, so these go out as bodiless GETs. The server has no GET on these three paths: index.js's 404 { success, error, path }
    r('GET', /^\/api\/business-os\/messaging-config\/(whatsapp|sms|test)$/, 'msg-write', (m, body, url) => endpointMissing(url)),

    // ═════════ Settings: roles, team, notifications, activity, pause, export ═════════
    // routes/businessOSRoutes.js GET /api/business-os/permission-templates — protect only; { success, templates, employeeTemplates, permissionKeys, allKeys }. Custom templates saved by the POST are not in this list
    r('GET', /^\/api\/business-os\/permission-templates$/, 'templates', () => ok({
      success: true,
      templates: ROLE_TEMPLATES,
      employeeTemplates: Object.fromEntries(ASSIGNABLE_ROLES.map((role) => [role, EMPLOYEE_ROLE_PERMS[role]])),
      permissionKeys: PERMISSION_KEYS,
      allKeys: ALL_KEYS,
    })),
    // routes/businessOSRoutes.js POST /api/business-os/permission-templates — requirePermission('settings.manage'); 400 without name and permissions[]; { success, template }
    r('POST', /^\/api\/business-os\/permission-templates$/, 'settings-write', (m, body) => {
      const denial = need('settings.manage'); if (denial) return denial;
      const b = body || {};
      if (!b.name || !Array.isArray(b.permissions)) return invalid('name and permissions[] are required.');
      const template = { name: b.name, permissions: b.permissions, description: b.description || '', system: false, createdAt: new Date().toISOString() };
      customTemplates = [...customTemplates.filter((t) => t.name !== b.name), template];
      return ok({ success: true, template });
    }),
    // routes/businessOSRoutes.js GET /api/business-os/employees — requirePermission('employees.view'); { success, employees: [BusinessEmployee + user { id, username, email }] } (no fullName or email on the row itself; terminated staff are listed)
    r('GET', /^\/api\/business-os\/employees$/, 'team', (m, body, url) => {
      const denial = need('employees.view'); if (denial) return denial;
      const p = params(url);
      return ok({ success: true, employees: employees.filter((e) => (!p.get('role') || e.role === p.get('role')) && (!p.get('status') || e.status === p.get('status'))).sort(teamOrder) });
    }),
    // routes/businessOSRoutes.js POST /api/business-os/employees — requirePermission('employees.create'); services/businessOS/employeeService.js addEmployee; 201 { success, employee }
    r('POST', /^\/api\/business-os\/employees$/, 'team-write', (m, body) => {
      const denial = need('employees.create'); if (denial) return denial;
      const b = body || {};
      const role = b.role === undefined ? 'STAFF' : b.role;
      if (role === 'OWNER') return invalid('OWNER is not an assignable employee role — owner authority derives from business ownership. Refusing.');
      if (!ASSIGNABLE_ROLES.includes(role)) return invalid(`Unknown employee role "${role}". Allowed: ${ASSIGNABLE_ROLES.join(', ')}`);
      const perms = [...new Set(b.permissions || EMPLOYEE_ROLE_PERMS[role])];
      if (perms.includes('*')) return invalid("Wildcard ('*') is reserved for business owners and admins — it cannot be granted to an employee. Refusing.");
      const unknown = perms.filter((k) => !ALL_KEYS.includes(k));
      if (unknown.length) return invalid(`Unknown permission key(s): ${unknown.join(', ')}. Grants must use the canonical catalog.`);
      const beyond = ceilingBeyond(perms);
      if (beyond.length) return invalid(`Employee creation: delegation ceiling exceeded — you cannot grant permission(s) you do not hold (${beyond.join(', ')}).`);
      const handle = String(b.azmId ?? b.userId ?? '').trim().replace(/^@/, '');
      if (!handle) return invalid("User not found. Provide the employee's Azaman username, email, or user ID.");
      const account = ACCOUNTS.find((a) => a.username === handle || a.email === handle) || employees.map((e) => e.user).find((u) => u.username === handle || u.email === handle);
      if (!account) return invalid(`No Azaman account found for "${handle}".`);
      if (employees.some((e) => e.userId === account.id)) return invalid('User is already an employee of this business.');
      const row = {
        id: uuid(8500 + (seq += 1)), businessProfileId: BIZ, userId: account.id, role, status: 'ACTIVE', title: b.title ?? null, department: b.department ?? null,
        payrollType: b.payrollType || 'SALARY', salaryAmount: b.salaryAmount ? dec(b.salaryAmount, 8) : null, hourlyRate: b.hourlyRate ? dec(b.hourlyRate, 8) : null,
        paymentPreference: b.paymentPreference || 'AZAMAN_BALANCE', smartRouteId: null, permissions: perms, totalShifts: 0, totalHours: 0, lateCount: 0, noShowCount: 0,
        rating: 5, ratingCount: 0, accruedWages: dec(0, 8), withdrawnEarly: dec(0, 8), ewaEligible: true, hireDate: new Date().toISOString(), terminationDate: null,
        emergencyContact: b.emergencyContact ?? null, notes: b.notes ?? null, pinCode: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        user: { id: account.id, username: account.username, email: account.email },
      };
      employees = [...employees, row];
      addAudit('EMPLOYEE_CREATED', 'Employee', row.id, { name: undefined, email: account.email, role });
      return created({ success: true, employee: row });
    }),
    // routes/businessOSRoutes.js PATCH /api/business-os/employees/:id/role — requirePermission('employees.permissions'); employeeService.updateRole reseeds the rights from the role; { success, employee }
    r('PATCH', /^\/api\/business-os\/employees\/([^/]+)\/role$/, 'team-write', (m, body) => {
      const denial = need('employees.permissions'); if (denial) return denial;
      const role = body && body.role;
      if (!role || typeof role !== 'string') return invalid('A target role is required.');
      if (role === 'OWNER') return invalid('OWNER is not an assignable employee role — owner authority derives from business ownership. Refusing.');
      if (!ASSIGNABLE_ROLES.includes(role)) return invalid(`Unknown employee role "${role}". Allowed: ${ASSIGNABLE_ROLES.join(', ')}`);
      const beyond = ceilingBeyond(EMPLOYEE_ROLE_PERMS[role]);
      if (beyond.length) return invalid(`Role change: delegation ceiling exceeded — you cannot grant permission(s) you do not hold (${beyond.join(', ')}).`);
      const row = employees.find((e) => e.id === m[1]);
      if (!row) return invalid('Employee not found.');
      const next = { ...row, role, permissions: [...EMPLOYEE_ROLE_PERMS[role]], updatedAt: new Date().toISOString() };
      employees = employees.map((e) => (e.id === row.id ? next : e));
      addAudit('EMPLOYEE_ROLE_CHANGED', 'Employee', row.id, { role });
      return ok({ success: true, employee: next });
    }),
    // routes/businessOSRoutes.js POST /api/business-os/employees/:id/permissions — requirePermission('employees.permissions'); employeeService.updatePermissions: no '*', canonical keys only, new grants within the actor's own rights; { success, employee }
    r('POST', /^\/api\/business-os\/employees\/([^/]+)\/permissions$/, 'team-write', (m, body) => {
      const denial = need('employees.permissions'); if (denial) return denial;
      if (!body || !Array.isArray(body.permissions)) return invalid('Permissions must be an array.');
      const row = employees.find((e) => e.id === m[1]);
      if (!row) return invalid('Employee not found.');
      const next = [...new Set(body.permissions)]; // (the server also folds legacy snake_case keys into dotted ones)
      if (next.includes('*')) return invalid("Wildcard ('*') is reserved for business owners and admins — it cannot be granted to an employee. Refusing.");
      const unknown = next.filter((k) => !ALL_KEYS.includes(k));
      if (unknown.length) return invalid(`Unknown permission key(s): ${unknown.join(', ')}. Grants must use the canonical catalog.`);
      const beyond = ceilingBeyond(next.filter((k) => !row.permissions.includes(k)));
      if (beyond.length) return invalid(`Delegation ceiling exceeded: you cannot grant permission(s) you do not hold (${beyond.join(', ')}).`);
      if (!isOwner && !isAdmin && row.userId === who.user.id && next.some((k) => !row.permissions.includes(k))) return invalid('You cannot add permissions to your own employee record. Refusing self-elevation.');
      const updated = { ...row, permissions: next, updatedAt: new Date().toISOString() };
      employees = employees.map((e) => (e.id === row.id ? updated : e));
      addAudit('PERMISSION_CHANGED', 'Employee', row.id, { permissions: next });
      return ok({ success: true, employee: updated });
    }),
    // routes/businessOSRoutes.js DELETE /api/business-os/employees/:id — requirePermission('employees.terminate'); employeeService.terminateEmployee marks the row TERMINATED (it stays in the list); 403 for yourself or someone above you; { success }
    r('DELETE', /^\/api\/business-os\/employees\/([^/]+)$/, 'team-write', (m) => {
      const denial = need('employees.terminate'); if (denial) return denial;
      const row = employees.find((e) => e.id === m[1]);
      if (!row) return invalid('Employee not found.');
      const blocked = mayManage(row, 'Terminating this employee'); if (blocked) return blocked;
      employees = employees.map((e) => (e.id === row.id ? { ...e, status: 'TERMINATED', terminationDate: new Date().toISOString(), updatedAt: new Date().toISOString() } : e));
      addAudit('EMPLOYEE_TERMINATED', 'Employee', row.id, {});
      return ok({ success: true });
    }),
    // routes/businessOSRoutes.js GET /api/business-os/notification-preferences — requirePermission('notifications.view'); { success, preferences } (the stored row as is, defaults only when there is none)
    r('GET', /^\/api\/business-os\/notification-preferences$/, 'notif-prefs', () => need('notifications.view')
      || ok({ success: true, preferences: prefRow || NOTIF_DEFAULTS })),
    // routes/businessOSRoutes.js PATCH /api/business-os/notification-preferences — requirePermission('settings.manage'); REPLACES the stored row; 400 without preferences; { success, preferences }
    r('PATCH', /^\/api\/business-os\/notification-preferences$/, 'settings-write', (m, body) => {
      const denial = need('settings.manage'); if (denial) return denial;
      if (!body || !body.preferences || typeof body.preferences !== 'object') return invalid('preferences object is required.');
      prefRow = body.preferences;
      return ok({ success: true, preferences: prefRow });
    }),
    // routes/businessOSRoutes.js GET /api/business-os/audit-log?page&limit&actorId&action&startDate&endDate — requirePermission('audit.view'); { success, entries, pagination: { page, limit, total, pages } }
    r('GET', /^\/api\/business-os\/audit-log$/, 'audit', (m, body, url) => {
      const denial = need('audit.view'); if (denial) return denial;
      const p = params(url);
      const page = Math.max(1, parseInt(p.get('page') || '1', 10));
      const limit = Math.min(200, parseInt(p.get('limit'), 10) || 50);
      let list = audit;
      if (p.get('actorId')) {
        const id = Number(p.get('actorId'));
        if (Number.isNaN(id)) return prismaFault('auditLog.findMany', 'Invalid value for argument `actorId`: Expected Int, provided NaN.');
        list = list.filter((e) => e.actorId === id);
      }
      if (p.get('action')) list = list.filter((e) => e.action.toLowerCase().includes(p.get('action').toLowerCase()));
      if (p.get('targetType')) list = list.filter((e) => e.targetType === p.get('targetType'));
      if (p.get('startDate')) list = list.filter((e) => new Date(e.createdAt) >= new Date(p.get('startDate')));
      if (p.get('endDate')) list = list.filter((e) => new Date(e.createdAt) <= new Date(p.get('endDate')));
      return ok({ success: true, entries: list.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: list.length, pages: Math.ceil(list.length / limit) } });
    }),
    // routes/businessOSRoutes.js PATCH /api/business-os/pause — requirePermission('settings.manage'); { success, isPausedByOwner }
    r('PATCH', /^\/api\/business-os\/pause$/, 'settings-write', (m, body) => {
      const denial = need('settings.manage'); if (denial) return denial;
      profile.isPausedByOwner = !!(body && body.paused);
      addAudit(profile.isPausedByOwner ? 'BUSINESS_PAUSED' : 'BUSINESS_UNPAUSED', 'BUSINESS_PROFILE', BIZ, { isPausedByOwner: profile.isPausedByOwner });
      return ok({ success: true, isPausedByOwner: profile.isPausedByOwner });
    }),
    // routes/businessOSRoutes.js GET /api/business-os/export — requirePermission(settings.manage | finance.export); a zip (application/zip). serve.js can only answer JSON, so the stand-in sends a small JSON file in its place.
    r('GET', /^\/api\/business-os\/export$/, 'settings-write', () => need('settings.manage', 'finance.export')
      || ok({ note: 'The real server sends a zip of orders.csv, invoices.csv, reviews.csv, employees.csv, products.csv and manifest.json.' })),
    // routes/businessRoutes.js GET /api/business/:bizId → controllers/businessController.js getBusinessByBizId — public; { success, business (+ user, escrowProtectionAvailable) }; 404 'Business not found.' for an unknown or suspended one
    r('GET', /^\/api\/business\/(BIZ-[^/]+)$/, 'profile', (m) => (m[1] !== bizProfile.bizId || profile.isSuspended
      ? notFound('Business not found.')
      : ok({
        success: true,
        business: { ...profile, escrowProtectionAvailable: escrowAvailable(), user: { id: bizProfile.userId, username: 'abby', profilePictureUrl: null, azamanId: 'AZM-ABBY-20', kycStatus: 'VERIFIED' } },
      }))),

    // routes/businessRoutes.js GET /api/business/:bizId/locations → controllers/businessLocationController.js getPublicLocations — public; 404 'Business not found.' for an unknown or suspended one; { success, locations } (active only, primary first, with tables and upcomingHoursExceptions; no note, no createdAt)
    r('GET', /^\/api\/business\/(BIZ-[^/]+)\/locations$/, 'public-locations', (m) => (m[1] !== bizProfile.bizId || profile.isSuspended
      ? notFound('Business not found.')
      : ok({
        success: true,
        locations: locations.filter((l) => l.isActive)
          .sort((a, b) => (Number(b.isPrimary) - Number(a.isPrimary)) || (new Date(a.createdAt) - new Date(b.createdAt)))
          .map((l) => ({ id: l.id, label: l.label, address: l.address, city: l.city, region: l.region, country: l.country, latitude: l.latitude, longitude: l.longitude, phoneNumber: l.phoneNumber, operatingHours: l.operatingHours, galleryUrls: l.galleryUrls, isPrimary: l.isPrimary, upcomingHoursExceptions: [] })),
      }))),

    // ═════════ Verification (KYB) ═════════
    // controllers/businessKybController.js getKybStatus — protect only; finds the business by the caller's OWN ownership: 403 for staff and admins; { success, kybStatus, documents }
    r('GET', /^\/api\/business\/kyb\/status$/, 'kyb', () => (isOwner
      ? ok({ success: true, kybStatus: kyb.status, documents: [...kyb.docs].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) })
      : fail(403, 'You do not own a business profile.'))),
    // controllers/businessKybController.js submitKybDocuments — owner only; 400 on bad documents; 201 { success, documents, skipped, kybStatus }
    r('POST', /^\/api\/business\/kyb\/submit$/, 'kyb-write', (m, body) => {
      if (!isOwner) return fail(403, 'You do not own a business profile.');
      if (kyb.status === 'VERIFIED') return invalid('KYB already approved.');
      const documents = body && body.documents;
      if (!Array.isArray(documents) || documents.length === 0) return invalid('documents must be a non-empty array.');
      if (documents.length > 10) return invalid('A maximum of 10 documents may be submitted at once.');
      for (const doc of documents) {
        if (!doc || !DOC_TYPES.includes(doc.documentType)) return invalid(`Each document needs a valid documentType. Valid: ${DOC_TYPES.join(', ')}`);
        if (!doc.documentUrl || typeof doc.documentUrl !== 'string' || doc.documentUrl.trim().length === 0) return invalid('Each document needs a non-empty documentUrl.');
      }
      const saved = []; const skipped = [];
      for (const doc of documents) {
        const existing = kyb.docs.find((d) => d.documentType === doc.documentType);
        if (existing && existing.status === 'APPROVED') { skipped.push(doc.documentType); continue; }
        const row = existing
          ? { ...existing, documentUrl: doc.documentUrl.trim(), status: 'PENDING', reviewedById: null, reviewNotes: null, reviewedAt: null, updatedAt: new Date().toISOString() }
          : { id: uuid(9200 + (seq += 1)), businessProfileId: BIZ, documentType: doc.documentType, documentUrl: doc.documentUrl.trim(), status: 'PENDING', reviewedById: null, reviewNotes: null, reviewedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        kyb.docs = existing ? kyb.docs.map((d) => (d.id === existing.id ? row : d)) : [...kyb.docs, row];
        saved.push(row);
      }
      if (kyb.status === 'UNVERIFIED' || kyb.status === 'REJECTED') { kyb.status = 'PENDING'; profile.kybStatus = 'PENDING'; }
      addAudit('KYB_SUBMITTED', 'BUSINESS_PROFILE', BIZ, {});
      return created({ success: true, documents: saved, skipped, kybStatus: kyb.status });
    }),
  ];
  return { routes };
}
