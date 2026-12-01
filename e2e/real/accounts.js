// e2e/real/accounts.js
// =============================================================================
// Who the real-backend suite signs in as, and how. Plain Node (the global
// setup runs it outside the page environment). Test infrastructure only.
//
// The backend is REAL_API_URL: a LOCAL backend with the demo seed
// (prisma/seed-demo.js), then this suite's own seed (e2e/real/seed-db.cjs).
// There are three businesses (a hotel, a restaurant, a transit company), each
// with its own owner; the suite adds its own staff to them through each
// owner's employee routes.
// =============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const API = (process.env.REAL_API_URL || '').replace(/\/+$/, '');
export const enabled = Boolean(API);

/** The suite writes to the businesses it signs in to: a local server only. */
export function assertLocal() {
  if (!API) return;
  const host = new URL(API).hostname;
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host) && !host.endsWith('.localhost') && !host.endsWith('.test')) {
    throw new Error(`REAL_API_URL must be a local test backend, not ${host}. The suite writes to the businesses it signs in to.`);
  }
}

const DEMO_PASSWORD = 'Demo1234!';

/** The three businesses, by the category the server keeps. */
export const HOTEL = 'HOSPITALITY';
export const RESTAURANT = 'FOOD_BEVERAGE';
export const TRANSIT = 'LOGISTICS';

/**
 * The owner of each business. The demo seed gives all three to
 * demo-owner@azm.azm, and the server answers an owner of several businesses
 * for the oldest, always (backend services/ownedBusiness.js): the hotel. So
 * e2e/real/seed-db.cjs moves the restaurant and the transit company to an
 * owner each. Keep these in step with MOVES there.
 */
export const OWNERS = {
  [HOTEL]: { key: 'hotelOwner', email: 'demo-owner@azm.azm', password: DEMO_PASSWORD },
  [RESTAURANT]: { key: 'restaurantOwner', email: 'demo-owner-restaurant@azm.azm', password: DEMO_PASSWORD },
  [TRANSIT]: { key: 'transitOwner', email: 'demo-owner-transit@azm.azm', password: DEMO_PASSWORD },
};

/**
 * The hotel's owner also owns this business, which the seed made after the
 * hotel (seed-db.cjs REAL_E2E_SECOND_BUSINESS; keep the two in step): an
 * owner of several businesses, for checking which one they are answered for.
 */
export const SECOND_BUSINESS = { bizId: 'BIZ-778000001', businessName: "Real E2E: the hotel owner's newer business", category: TRANSIT };

/** An admin (local credentials from the environment). */
export const ADMIN = process.env.REAL_ADMIN_EMAIL && process.env.REAL_ADMIN_PASSWORD
  ? { key: 'admin', email: process.env.REAL_ADMIN_EMAIL, password: process.env.REAL_ADMIN_PASSWORD }
  : null;

/**
 * Staff the suite adds through the owner's own employee routes
 * (POST /api/business-os/employees), each with the rights named here and no
 * others. Demo customers are used because they work nowhere yet.
 */
export const STAFF = {
  frontDesk: {
    key: 'frontDesk', email: 'demo-customer1@azm.azm', password: DEMO_PASSWORD, business: HOTEL,
    role: 'RECEPTIONIST', title: 'Front desk',
    permissions: ['hotel.front_desk.manage', 'hotel.guests.view', 'reservations.view', 'reservations.manage', 'hotel.rooms.view', 'hotel.housekeeping.manage'],
  },
  // A manager who looks after people but holds no payroll right: they may
  // change a colleague's title, never their pay.
  manager: {
    key: 'manager', email: 'demo-customer2@azm.azm', password: DEMO_PASSWORD, business: HOTEL,
    role: 'MANAGER', title: 'Duty manager',
    permissions: ['employees.view', 'employees.update', 'shifts.view'],
  },
  kitchen: {
    key: 'kitchen', email: 'demo-customer3@azm.azm', password: DEMO_PASSWORD, business: RESTAURANT,
    role: 'CHEF', title: 'Sous chef',
    permissions: ['restaurant.kitchen.view', 'restaurant.kitchen.manage', 'restaurant.menu.view', 'restaurant.menu.manage', 'orders.view', 'orders.manage', 'restaurant.dinein.manage', 'restaurant.inventory.view'],
  },
  transitOps: {
    key: 'transitOps', email: 'demo-customer4@azm.azm', password: DEMO_PASSWORD, business: TRANSIT,
    role: 'STAFF', title: 'Operations',
    permissions: ['transit.trips.view', 'transit.trips.manage', 'transit.fleet.view', 'transit.manifests.view', 'transit.manifests.manage', 'transit.drivers.manage', 'transit.cargo.view'],
  },
  money: {
    key: 'money', email: 'demo-customer5@azm.azm', password: DEMO_PASSWORD, business: RESTAURANT,
    role: 'STAFF', title: 'Accounts',
    permissions: ['invoices.view', 'invoices.manage', 'finance.view', 'analytics.view', 'retail.view', 'retail.manage'],
  },
};

/** Seeded staff who hold only "View shifts" (seed-demo.js): staff WITHOUT a right. */
export const WITHOUT = {
  hotel: { key: 'hotelNoRights', email: 'demo-emp1@azm.azm', password: DEMO_PASSWORD, business: HOTEL },
  restaurant: { key: 'restaurantNoRights', email: 'demo-emp3@azm.azm', password: DEMO_PASSWORD, business: RESTAURANT },
  transit: { key: 'transitNoRights', email: 'demo-emp4@azm.azm', password: DEMO_PASSWORD, business: TRANSIT },
};

// ── Sessions ─────────────────────────────────────────────────────────────────
// Signing in is limited to five a minute for one address (authLimiter), so a
// session is signed in once and kept in a file every test file reads.

const STATE_FILE = path.join(os.tmpdir(), `azaman-real-${API.replace(/[^a-z0-9]+/gi, '_')}.json`);
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
const writeState = (state) => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
export const remember = (key, value) => { const s = readState(); s[key] = value; writeState(s); };
export const recall = (key) => readState()[key];
export function forgetAll() { try { fs.unlinkSync(STATE_FILE); } catch { /* none */ } }

const rawFetch = (...args) => (globalThis.__rawFetch || globalThis.fetch)(...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The claims of an access token (the server signs them; read here only to know who signed in). */
export function claimsOf(token) {
  const part = String(token || '').split('.')[1];
  if (!part) return {};
  return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

async function signIn(person) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await rawFetch(`${API}/api/auth/business-session/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-client': 'business-portal' },
      body: JSON.stringify({ email: person.email, password: person.password }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 429) { await sleep(61_000); continue; }
    if (!res.ok || !body.accessToken) throw new Error(`Sign-in as ${person.email} failed: ${res.status} ${body.message || ''}`);
    return { token: body.accessToken, user: body.user, exp: claimsOf(body.accessToken).exp };
  }
  throw new Error(`Sign-in as ${person.email} kept being refused for too many attempts.`);
}

/** A live session for a person: { token, user, claims }. Signs in again when it is close to expiring. */
export async function session(person) {
  const key = `session:${person.email}`;
  const kept = recall(key);
  const now = Math.floor(Date.now() / 1000);
  if (kept && kept.exp - now > 120) return { ...kept, claims: claimsOf(kept.token) };
  const fresh = await signIn(person);
  remember(key, fresh);
  return { ...fresh, claims: claimsOf(fresh.token) };
}

/** A request to the backend as a person (setup and checks; the pages use the portal's own client). */
export async function api(s, method, p, body, { business } = {}) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}` };
  if (business) headers['x-admin-business-id'] = business;
  const res = await rawFetch(`${API}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

export async function mustApi(s, method, p, body, opts) {
  const r = await api(s, method, p, body, opts);
  if (!r.ok) throw new Error(`${method} ${p} answered ${r.status}: ${r.data?.message || JSON.stringify(r.data).slice(0, 200)}`);
  return r.data;
}

// ── The owner of each business ───────────────────────────────────────────────

/** The business the server answers this person for (GET /api/business/me). */
export async function ownerBusiness(s) {
  const me = await mustApi(s, 'GET', '/api/business/me');
  return me.business;
}

/**
 * The owner of the business of this category, signed in, and that business
 * as the server answers it. Refuses to go on when the server answers for
 * another kind of business: the database was not prepared with
 * e2e/real/seed-db.cjs, and every page would be checked against the wrong
 * business.
 */
export async function ownerOf(category) {
  const person = OWNERS[category];
  if (!person) throw new Error(`No owner is known for a ${category} business.`);
  let s;
  try {
    s = await session(person);
  } catch (err) {
    throw new Error(`${err.message}. Prepare the local database with e2e/real/seed-db.cjs (after the demo seed).`);
  }
  const business = await ownerBusiness(s);
  if (business?.category !== category) {
    throw new Error(`${person.email} is answered for ${business?.businessName || 'no business'} (${business?.category || 'none'}), not their ${category} business. Prepare the local database with e2e/real/seed-db.cjs (after the demo seed).`);
  }
  return { session: s, business };
}
