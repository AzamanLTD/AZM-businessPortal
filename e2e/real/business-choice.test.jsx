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
//   2. anyone else acts for the business they OWN, found with
//      businessProfile.findFirst({ where: { userId } }) and no order;
//   3. else for their ACTIVE employment.
// An owner sends nothing that chooses, and the server would read nothing.
//
// What the portal does: an admin's choice is kept in admin_selected_biz and
// sent as x-admin-business-id on every request (lib/apiCore.js); an owner
// or member of staff works in whatever GET /api/business/me answers, and
// the portal checks that again after each change they make
// (lib/AuthContext.jsx loadProfile), so the screen never shows one business
// under another's name.
// =============================================================================

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

import {
  ADMIN, OWNER, HOTEL, RESTAURANT, TRANSIT, api, enabled, mustApi, ownerActsFor, recall, session,
} from './accounts.js';

vi.mock('@/lib/socket', () => ({
  connectSocket: () => ({ connected: false, once() {}, on() {}, off() {}, emit() {} }),
  joinUserRoom() {}, disconnectSocket() {}, updateSocketToken() {}, getSocket: () => null,
}));

const { AuthProvider, useAuth } = await import('@/lib/AuthContext');
const { request } = await import('@/lib/api');
const { queryClient } = await import('@/lib/query-client');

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

afterEach(async () => {
  if (auth?.authed) await act(async () => { await auth.logout().catch(() => {}); });
  cleanup();
  queryClient.clear();
  localStorage.clear();
});

describe.skipIf(!enabled)('which business the server acts for', () => {
  let businesses;
  beforeAll(() => { businesses = recall('businesses'); });

  it('the owner is answered for one business, and every route agrees on which', async () => {
    const { session: owner, business } = await ownerActsFor(RESTAURANT);
    // GET /api/business/me (resolveBusinessActor) and a requirePermission
    // route name the same business.
    const products = await mustApi(owner, 'GET', '/api/business/products?limit=50');
    expect((products.products || []).every((p) => p.businessProfileId === business.id)).toBe(true);
    const stats = await mustApi(owner, 'GET', '/api/business/orders/stats');
    expect(stats.stats.totalOrders).toBeGreaterThanOrEqual(5); // the restaurant's five seeded orders
  });

  // SERVER FAULT: an owner of several businesses cannot choose which one a
  // request acts for. The only choice the server reads is x-admin-business-id,
  // and only from an ADMIN (middleware/adminBusinessScope.js:48); for anyone
  // else resolveBusinessContext takes findFirst({ where: { userId } }) with no
  // order (middleware/requirePermission.js:72-75). When that is fixed this
  // test starts failing: turn it into a plain `it` and give the portal a
  // business picker for owners.
  it.fails('an owner can choose which of their businesses a request acts for', async () => {
    const { session: owner } = await ownerActsFor(HOTEL);
    const asked = await api(owner, 'GET', '/api/business/products?limit=50', undefined, { business: businesses[RESTAURANT].id });
    expect((asked.data.products || []).some((p) => p.businessProfileId === businesses[RESTAURANT].id)).toBe(true);
  });

  it('an admin is answered for the business they chose, on the routes behind requirePermission', async () => {
    const admin = await session(ADMIN);
    for (const category of [RESTAURANT, TRANSIT]) {
      const id = businesses[category].id;
      const stats = await mustApi(admin, 'GET', '/api/business-os/invoices/stats', undefined, { business: id });
      expect(stats.success).toBe(true);
    }
    const restaurant = await mustApi(admin, 'GET', '/api/business-os/invoices/stats', undefined, { business: businesses[RESTAURANT].id });
    expect(restaurant.stats.sent + restaurant.stats.paid).toBeGreaterThan(0);
    // ...and refused, not answered for someone else, where the route finds
    // the business by the caller (services/businessActor.js).
    const orders = await api(admin, 'GET', '/api/business/orders/stats', undefined, { business: businesses[RESTAURANT].id });
    expect(orders.status).toBe(403);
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

describe.skipIf(!enabled)('the portal, signed in as an owner', () => {
  it('when the server starts answering for another of the owner\'s businesses, shows that one and says so', async () => {
    await ownerActsFor(HOTEL);
    await signInThroughThePortal(OWNER);
    await waitFor(() => expect(screen.getByTestId('business')).toHaveTextContent(recall('businesses')[HOTEL].name));

    // The server moves the owner (a write to a business row is enough; see
    // accounts.js ownerActsFor). The portal checks after a change it makes,
    // as after saving the look (lib/theme.jsx calls refreshProfile).
    await ownerActsFor(RESTAURANT);
    await act(async () => { await auth.refreshProfile(); });

    expect(screen.getByTestId('business')).toHaveTextContent(recall('businesses')[RESTAURANT].name);
    expect(screen.getByTestId('moved')).toHaveTextContent(`${recall('businesses')[HOTEL].name} -> ${recall('businesses')[RESTAURANT].name}`);
  });
});
