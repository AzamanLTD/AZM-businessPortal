// e2e/real/business-choice.test.jsx
// =============================================================================
// Which business a request acts for, against the real server.
//
// How the server decides (backend middleware/requirePermission.js
// resolveBusinessContext, used by requirePermission and, without the admin
// scope, by services/businessActor.js resolveBusinessActor):
//   1. an ADMIN whose x-admin-business-id names a real business
//      (middleware/adminBusinessScope.js) acts for that business, on routes
//      behind requirePermission only;
//   2. anyone else acts for the business they OWN; an owner of several acts
//      for the OLDEST (createdAt, then id: services/ownedBusiness.js), on
//      every route, whatever is written to any of their businesses;
//   3. else for their ACTIVE employment.
// An owner sends nothing that chooses, and the server reads nothing that
// would: choosing among several is not offered (a product decision still to
// be made). If it ever is, the tests that pin "always the oldest" below must
// change with it, and the portal needs a business picker for owners.
//
// The suite's businesses each have their own owner (accounts.js OWNERS); the
// hotel's owner also owns a newer business (accounts.js SECOND_BUSINESS,
// made by e2e/real/seed-db.cjs), so the rule for an owner of several is
// checked here. Who owns which business, and since when, is read from the
// admin's business list, so those checks need the suite's admin.
//
// What the portal does: an admin's choice is kept in admin_selected_biz and
// sent as x-admin-business-id on every request (lib/apiCore.js); an owner
// or member of staff works in whatever GET /api/business/me answers, shown
// by name, and the portal checks that again after each change they make
// (lib/AuthContext.jsx loadProfile). What it does when that answer names
// another business (it shows the new one and says so) cannot be brought
// about on the real server any more; src/test/auth-context.test.jsx covers it.
// =============================================================================

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

import {
  ADMIN, OWNERS, SECOND_BUSINESS, HOTEL, RESTAURANT, TRANSIT,
  api, enabled, mustApi, ownerBusiness, ownerOf, recall, session,
} from './accounts.js';

vi.mock('@/lib/socket', () => ({
  connectSocket: () => ({ connected: false, once() {}, on() {}, off() {}, emit() {} }),
  joinUserRoom() {}, disconnectSocket() {}, updateSocketToken() {}, getSocket: () => null,
}));
const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast, ToastHost: () => null, useToast: () => toast, ToastProvider: ({ children }) => children }));

const { AuthProvider, useAuth } = await import('@/lib/AuthContext');
const { request, businessOS } = await import('@/lib/api');
const { queryClient } = await import('@/lib/query-client');
const { asOwner, openPage, expectHonestPage, pageText } = await import('./kit.jsx');

let auth = null;
function Probe() {
  auth = useAuth();
  return (
    <div>
      <output data-testid="loading">{String(auth.loading)}</output>
      <output data-testid="is-admin">{String(auth.isAdmin)}</output>
      <output data-testid="business">{auth.bizProfile?.businessName || ''}</output>
      <output data-testid="moved">{auth.businessMoved ? `${auth.businessMoved.fromName} -> ${auth.businessMoved.toName}` : ''}</output>
    </div>
  );
}

async function signInThroughThePortal(person) {
  render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'), { timeout: 20_000 });
  await act(async () => { await auth.login(person.email, person.password); });
}

const ledger = () => globalThis.__ledger;
const headerOf = (entry, name) => (entry.headers && typeof entry.headers.get === 'function' ? entry.headers.get(name) : entry.headers?.[name]) || null;

/**
 * The hotel owner's businesses, as the admin's business list has them: the
 * hotel, and the newer one the seed made. What makes this an owner of
 * several, with the hotel the oldest.
 */
async function hotelOwnersBusinesses() {
  const owner = await session(OWNERS[HOTEL]);
  const list = await mustApi(await session(ADMIN), 'GET', '/api/admin/marketplace-businesses');
  const theirs = (list.businesses || []).filter((b) => b.userId === owner.claims.id);
  const hotel = theirs.find((b) => b.id === recall('businesses')[HOTEL].id);
  const newer = theirs.find((b) => b.bizId === SECOND_BUSINESS.bizId);
  expect(hotel, `${OWNERS[HOTEL].email} owns the hotel`).toBeTruthy();
  expect(newer, `${OWNERS[HOTEL].email} also owns ${SECOND_BUSINESS.businessName} (e2e/real/seed-db.cjs)`).toBeTruthy();
  expect(new Date(hotel.createdAt).getTime()).toBeLessThan(new Date(newer.createdAt).getTime());
  return { owner, hotel, newer };
}

/** The businesses the staff list a route behind requirePermission answers belong to (GET /api/business-os/employees). */
async function staffOf(person, named) {
  const list = await mustApi(person, 'GET', '/api/business-os/employees', undefined, named ? { business: named } : undefined);
  expect((list.employees || []).length, "the hotel's seeded staff are listed").toBeGreaterThan(0);
  return [...new Set(list.employees.map((e) => e.businessProfileId))];
}

// The look a business has when none was saved (lib/theme.jsx's default).
const PLAIN_LOOK = { preset: null, accent: '#1f6f5c', paper: 'warm', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false };

/**
 * Rewrite a business's own values unchanged: the writes that, while the
 * server took an owner's business with no order, could make another of
 * their businesses answer the next request. The owner saves their current
 * business's look again; the admin sets the newer business's overbooking
 * switch to what it already is.
 */
async function rewriteBoth(owner, newer) {
  const current = await ownerBusiness(owner);
  await mustApi(owner, 'PUT', '/api/business-os/portal-look', { look: current.businessMeta?.portalLook || PLAIN_LOOK });
  const admin = await session(ADMIN);
  const detail = await mustApi(admin, 'GET', `/api/admin/marketplace-businesses/${newer.id}`);
  await mustApi(admin, 'PATCH', '/api/business-os/overbooking', { allowed: Boolean(detail.business?.allowOverbooking) }, { business: newer.id });
}

afterEach(async () => {
  if (auth?.authed) await act(async () => { await auth.logout().catch(() => {}); });
  cleanup();
  queryClient.clear();
  localStorage.clear();
});

describe.skipIf(!enabled)('which business the server acts for', () => {
  let businesses;
  beforeAll(() => { businesses = recall('businesses'); });

  it('each owner is answered for their own business, and every route agrees on which', async () => {
    for (const category of [HOTEL, RESTAURANT, TRANSIT]) {
      const { session: owner, business } = await ownerOf(category);
      expect(business.id).toBe(businesses[category].id);
      // GET /api/business/me (resolveBusinessActor) and the product list
      // name the same business.
      const products = await mustApi(owner, 'GET', '/api/business/products?limit=50');
      expect((products.products || []).every((p) => p.businessProfileId === business.id)).toBe(true);
    }
    const { session: restaurantOwner, business: restaurant } = await ownerOf(RESTAURANT);
    const menu = await mustApi(restaurantOwner, 'GET', '/api/business/products?limit=50');
    expect((menu.products || []).filter((p) => p.businessProfileId === restaurant.id).length).toBeGreaterThan(0);
    const stats = await mustApi(restaurantOwner, 'GET', '/api/business/orders/stats');
    expect(stats.stats.totalOrders).toBeGreaterThanOrEqual(5); // the restaurant's five seeded orders
  });

  it.skipIf(!ADMIN)('an owner of several businesses is answered for the oldest, every time, whatever is written to either', async () => {
    const { owner, hotel, newer } = await hotelOwnersBusinesses();
    for (let round = 0; round < 6; round += 1) {
      await rewriteBoth(owner, newer);
      const me = await ownerBusiness(owner);
      expect(me.id, `round ${round + 1}: GET /api/business/me`).toBe(hotel.id);
      // A route behind requirePermission (resolveBusinessContext) agrees:
      // the staff it lists are the hotel's (the newer business has none).
      expect(await staffOf(owner), `round ${round + 1}: GET /api/business-os/employees`).toEqual([hotel.id]);
    }
  });

  it.skipIf(!ADMIN)("an owner's x-admin-business-id is not read: they are answered for their oldest business, not the one named", async () => {
    const { owner, hotel, newer } = await hotelOwnersBusinesses();
    const plain = await mustApi(owner, 'GET', '/api/business-os/invoices/stats');
    // Their own newer business, and another owner's restaurant.
    for (const named of [newer.id, businesses[RESTAURANT].id]) {
      const me = await mustApi(owner, 'GET', '/api/business/me', undefined, { business: named });
      expect(me.business.id).toBe(hotel.id);
      const products = await api(owner, 'GET', '/api/business/products?limit=50', undefined, { business: named });
      expect(products.status).toBe(200);
      expect((products.data.products || []).some((p) => p.businessProfileId === named)).toBe(false);
      const stats = await mustApi(owner, 'GET', '/api/business-os/invoices/stats', undefined, { business: named });
      expect(stats.stats).toEqual(plain.stats);
      expect(await staffOf(owner, named)).toEqual([hotel.id]);
    }
  });

  it.skipIf(!ADMIN)('an admin is answered for the business they chose, on the routes behind requirePermission', async () => {
    const admin = await session(ADMIN);
    for (const category of [RESTAURANT, TRANSIT]) {
      const id = businesses[category].id;
      const stats = await mustApi(admin, 'GET', '/api/business-os/invoices/stats', undefined, { business: id });
      expect(stats.success).toBe(true);
    }
    const restaurant = await mustApi(admin, 'GET', '/api/business-os/invoices/stats', undefined, { business: businesses[RESTAURANT].id });
    expect(restaurant.stats.sent + restaurant.stats.paid).toBeGreaterThan(0);
    // ...and, where the route finds the business by the caller
    // (services/businessActor.js), answered for the business they chose,
    // never for someone else's: as its owner is (backend #423; these routes
    // used to refuse an admin).
    for (const category of [RESTAURANT, TRANSIT]) {
      const viaAdmin = await mustApi(admin, 'GET', '/api/business/orders/stats', undefined, { business: businesses[category].id });
      const { session: owner } = await ownerOf(category);
      const own = await mustApi(owner, 'GET', '/api/business/orders/stats');
      expect(viaAdmin.stats, `the ${category} business's order figures`).toEqual(own.stats);
    }
  });
});

describe.skipIf(!enabled || !ADMIN)('the portal, signed in as an admin', () => {
  it('knows the admin from the signed token although the login answer leaves the role out', async () => {
    await signInThroughThePortal(ADMIN);
    await waitFor(() => expect(screen.getByTestId('is-admin')).toHaveTextContent('true'));
    expect(auth.isAdmin).toBe(true);
    expect(auth.selectedBusinessId).toBeNull();
  });

  it('acts for the business the admin picked, on every request, and moves with the next pick', async () => {
    await signInThroughThePortal(ADMIN);
    await waitFor(() => expect(auth.isAdmin).toBe(true));
    const businesses = recall('businesses');
    const admin = await session(ADMIN);

    for (const category of [RESTAURANT, TRANSIT, HOTEL]) {
      const id = businesses[category].id;
      await act(async () => { await auth.selectBusiness(id, { targetName: businesses[category].name }); });
      await waitFor(() => expect(auth.selectedBusinessId).toBe(id));
      expect(screen.getByTestId('business')).toHaveTextContent(businesses[category].name);

      ledger().requests.length = 0;
      const viaPortal = await request('/api/business-os/invoices/stats');
      const direct = await mustApi(admin, 'GET', '/api/business-os/invoices/stats', undefined, { business: id });
      expect(viaPortal.stats).toEqual(direct.stats);
      const sent = ledger().requests.filter((r) => r.path.startsWith('/api/'));
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.map((r) => headerOf(r, 'x-admin-business-id'))).toEqual(sent.map(() => id));
    }
  });
});

describe.skipIf(!enabled || !ADMIN)('the portal, signed in as an owner of several businesses', () => {
  it('shows the oldest, by name, and stays on it after a change to either business', async () => {
    const { owner, hotel, newer } = await hotelOwnersBusinesses();
    await signInThroughThePortal(OWNERS[HOTEL]);
    await waitFor(() => expect(screen.getByTestId('business')).toHaveTextContent(hotel.businessName));

    // A change the owner makes through the portal's own client (as the
    // Appearance page saves the look, which then checks the business again:
    // lib/theme.jsx refreshProfile), and one to the newer business.
    const look = auth.bizProfile.businessMeta?.portalLook || PLAIN_LOOK;
    await act(async () => { await businessOS.savePortalLook(look); });
    await rewriteBoth(owner, newer);
    await act(async () => { await auth.refreshProfile(); });

    expect(screen.getByTestId('business')).toHaveTextContent(hotel.businessName);
    expect(screen.getByTestId('business')).not.toHaveTextContent(newer.businessName);
    expect(screen.getByTestId('moved')).toHaveTextContent(/^$/);
  });

  it("names the oldest business at the head of the owner's home page, never the newer one", async () => {
    const { hotel, newer } = await hotelOwnersBusinesses();
    await openPage('/', await asOwner(HOTEL));
    expectHonestPage('the hotel owner at /');
    const heading = screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent).join(' | ');
    expect(heading).toContain(hotel.businessName);
    expect(pageText()).not.toContain(newer.businessName);
  });
});
