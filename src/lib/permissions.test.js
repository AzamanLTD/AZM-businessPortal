// src/lib/permissions.test.js
// =============================================================================
// Permissions & Role Integrity — regression suite for the
// fix/permissions-role-integrity pass.
//
// Contracts covered:
//   1. Every permission key the portal uses (route gates, nav items) is a
//      REAL key in the AZM-backend catalog (config/permissionTemplates.js).
//      The P1 defect class of this audit was invented keys the backend never
//      issues (orders.create, inventory.manage, kitchen.*, tables.*,
//      team.manage, products.manage) which over-hid actions the server would
//      have allowed.
//   2. apiCore invalidates the permission cache on any 403 — the
//      server-refusal-driven convergence that keeps a mid-session role
//      downgrade from advertising revoked capabilities indefinitely.
//   3. permissionCache set/get/invalidate + invalidation event.
//   4. gateFor longest-prefix matching (nested routes inherit the parent
//      backend contract).
// =============================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';

// The canonical catalog from AZM-backend config/permissionTemplates.js
// (current main). This is the authority: if a portal key is not in here, the
// backend can never grant it and gating on it over-hides a real capability.
const BACKEND_CATALOG = [
  'analytics.view', 'audit.view', 'devices.manage', 'employees.create', 'employees.permissions',
  'employees.terminate', 'employees.update', 'employees.view', 'ewa.approve',
  'ewa.manage', 'feedback.give', 'feedback.view', 'finance.export',
  'finance.ledger.manage', 'finance.payouts.manage', 'finance.view',
  'followers.broadcast', 'customers.messages', 'hotel.folio.post', 'hotel.folio.settle', 'hotel.folio.view',
  'hotel.events.admit', 'hotel.front_desk.manage', 'hotel.guests.view',
  'fuel.board.manage',
  'hotel.housekeeping.inspect', 'hotel.housekeeping.manage', 'hotel.rates.manage',
  'hotel.rooms.manage', 'hotel.rooms.view', 'invoices.manage', 'invoices.view',
  'invoices.void', 'locations.manage', 'marketing.promotions.manage',
  'marketing.publish', 'marketing.view', 'notifications.view', 'orders.manage',
  'orders.refund', 'orders.view', 'payroll.disburse', 'payroll.process',
  'payroll.view', 'reservations.manage', 'reservations.override_price',
  'reservations.view', 'restaurant.dinein.manage', 'restaurant.inventory.manage',
  'restaurant.inventory.view', 'restaurant.kitchen.manage',
  'restaurant.kitchen.view', 'restaurant.menu.manage', 'restaurant.menu.view',
  // AZM-backend #466 (waiter floor) and #469 (restaurant reports).
  'restaurant.floor.serve', 'restaurant.floor.assign', 'restaurant.reports.view',
  'restaurant.tables.manage', 'retail.manage', 'retail.view', 'reviews.respond',
  'reviews.view', 'settings.manage', 'shifts.approve_swap',
  'shifts.approve_timeoff', 'shifts.create', 'shifts.delete', 'shifts.publish',
  'shifts.update', 'shifts.view', 'showcase.manage', 'storefront.manage',
  'transit.cargo.manage', 'transit.cargo.view', 'transit.counter.sell',
  'transit.drivers.manage', 'transit.fleet.manage', 'transit.fleet.view',
  'transit.maintenance.manage', 'transit.manifests.manage',
  'transit.manifests.view', 'transit.trips.manage', 'transit.trips.view',
  // Azaman Presence (backend branch feat/presence-beacons, module "Presence").
  'presence.view', 'presence.beacons.manage',
];

const { disconnectSocket, updateSocketToken } = vi.hoisted(() => ({
  disconnectSocket: vi.fn(),
  updateSocketToken: vi.fn(),
}));

vi.mock('./socket', () => ({
  disconnectSocket,
  updateSocketToken,
  getSocket: () => null,
  on: () => {},
  off: () => {},
  emit: () => {},
}));

import { ROUTE_GATES, gateFor } from '@/App';
import { gateIn } from './routeGates';
import { DOMAINS } from './nav';
import {
  getCachedPermissions,
  setCachedPermissions,
  invalidatePermissionCache,
  onPermissionsInvalidated,
} from './permissionCache';

describe('route gates mirror the backend permission catalog', () => {
  it('every gated permission key is a real backend key', () => {
    // A gate's permission is a key, or a list meaning any of the keys.
    const unknown = ROUTE_GATES
      .filter(g => g.permission)
      .flatMap(g => [].concat(g.permission))
      .filter(k => !BACKEND_CATALOG.includes(k));
    expect(unknown).toEqual([]);
    expect(ROUTE_GATES.some(g => Array.isArray(g.permission))).toBe(true);
  });

  it('covers every nav route that the nav gates by permission', () => {
    const navPaths = [];
    const walk = n => {
      if (n && Array.isArray(n.items)) n.items.forEach(i => { if (i.to) navPaths.push(i); });
    };
    DOMAINS.forEach(d => (d.groups || []).forEach(g => walk(g)));

    // Every nav item that carries a perm or ownerOnly flag must have a
    // matching route gate (so direct URL access gets the same refusal as the
    // hidden nav item would have given).
    const gatedNavItems = navPaths.filter(i => i.perm || i.ownerOnly);
    expect(gatedNavItems.length).toBeGreaterThan(20);
    for (const item of gatedNavItems) {
      const gate = gateFor(item.to);
      expect(gate, `no route gate for gated nav item ${item.to}`).not.toBeNull();
      if (item.ownerOnly) expect(gate.ownerOnly, `${item.to} nav says ownerOnly but route does not`).toBe(true);
      if (item.perm) expect(gate.permission, `${item.to} nav perm must match route gate`).toEqual(item.perm);
    }
  });

  it('every nav perm key is a real backend key', () => {
    const perms = [];
    DOMAINS.forEach(d => (d.groups || []).forEach(g =>
      (g.items || []).forEach(i => { if (i.perm) perms.push(...[].concat(i.perm)); })));
    const unknown = perms.filter(p => !BACKEND_CATALOG.includes(p));
    expect(unknown).toEqual([]);
  });

  it('gateFor uses longest-prefix matching for nested routes', () => {
    expect(gateFor('/finance').permission).toBe('finance.view');
    expect(gateFor('/finance/payouts').permission).toBe('finance.view');
    // Staff with a read right are answered orders and invoices (main).
    expect(gateFor('/orders/:id').permission).toEqual(['orders.view', 'orders.manage']);
    expect(gateFor('/invoices').permission).toEqual(['invoices.view', 'invoices.manage']);
    expect(gateFor('/products').permission).toContain('retail.view');
    // The storefront routes are gated by storefront.manage on the backend.
    expect(gateFor('/storefront/experience').permission).toBe('storefront.manage');
    // Front-desk staff act for the business (backend businessActor).
    // The reservation list is answered to any of RESERVATION_READ (businessRoutes.js:58).
    expect(gateFor('/reservations').permission).toEqual(['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view']);
    expect(gateFor('/checkin').permission).toBe('reservations.manage');
    expect(gateFor('/restaurant-inventory').permission).toBe('restaurant.inventory.view');
    // Ungated surfaces stay ungated — we mirror the backend, nothing else.
    expect(gateFor('/')).toBeNull();
    expect(gateFor('/settings')).toBeNull();
    // Staff read the notices of their own work (services/businessNoticeReaders on the backend).
    expect(gateFor('/notifications').permission).toBe('notifications.view');
    expect(gateFor('/notifications').ownerOnly).toBeUndefined();
    // Staff who may manage locations are answered (businessLocationController).
    expect(gateFor('/locations').permission).toBe('locations.manage');
    // Customer chats are private (backend customers.messages).
    expect(gateFor('/messages').permission).toBe('customers.messages');
  });

  it('takes the longest matching gate whatever the order of the list', () => {
    const gates = [
      { path: '/finance', permission: 'finance.view' },
      { path: '/finance/disputes', permission: ['orders.view', 'orders.manage'] },
      { path: '/fin', permission: 'nope' },
    ];
    expect(gateIn(gates, '/finance/disputes').permission).toEqual(['orders.view', 'orders.manage']);
    expect(gateIn(gates, '/finance/disputes/d1').permission).toEqual(['orders.view', 'orders.manage']);
    expect(gateIn([...gates].reverse(), '/finance/disputes').permission).toEqual(['orders.view', 'orders.manage']);
    expect(gateIn(gates, '/finance?tab=payouts').permission).toBe('finance.view');
    expect(gateIn(gates, '/financed')).toBeNull();
    expect(gateFor('/marketing/web-ordering').permission).toBe('marketing.view');
  });

  it('gates the settings messaging and developer surfaces on settings.manage', () => {
    // Backend contract: every messaging-config mutation requires
    // settings.manage; the developer surface mirrors the same key as UX
    // until the backend security fix lands (its API only enforces auth).
    for (const p of ['/settings/messaging', '/settings/developer']) {
      const gate = gateFor(p);
      expect(gate, `${p} must have a route gate`).not.toBeNull();
      expect(gate.permission, `${p} must gate on settings.manage`).toBe('settings.manage');
      expect(gate.ownerOnly, `${p} is permission-gated, not owner-only`).toBeUndefined();
    }
  });

  it('direct URL access and nav visibility agree for the settings surfaces', () => {
    const navPaths = [];
    const walk = n => { if (n && Array.isArray(n.items)) n.items.forEach(i => { if (i.to) navPaths.push(i); }); };
    DOMAINS.forEach(d => (d.groups || []).forEach(g => walk(g)));
    // Messaging is out of the menu until messages can leave from a business's
    // own account; its address keeps its gate.
    expect(navPaths.find(i => i.to === '/settings/messaging')).toBeUndefined();
    for (const p of ['/settings/developer']) {
      const item = navPaths.find(i => i.to === p);
      expect(item, `${p} must be in the nav`).toBeDefined();
      const gate = gateFor(p);
      // Consistency: the nav hides exactly what the route gate refuses.
      expect(item.perm, `${p} nav perm must equal route gate`).toBe(gate.permission);
      expect(item.ownerOnly).toBeUndefined();
    }
    // Both surfaces resolve for /settings/:id-style nested access the same way.
    expect(gateFor('/settings/messaging/history').permission).toBe('settings.manage');
  });

  it('never gates on the pre-fix invented keys', () => {
    const invented = ['orders.create', 'inventory.manage', 'inventory.view',
      'kitchen.view', 'kitchen.manage', 'tables.manage', 'tables.view',
      'team.manage', 'products.manage'];
    const used = ROUTE_GATES.map(g => g.permission).filter(Boolean)
      .concat(DOMAINS.flatMap(d => (d.groups || []).flatMap(g => (g.items || []).map(i => i.perm).filter(Boolean))));
    for (const bad of invented) {
      expect(used, `invented key ${bad} resurrected`).not.toContain(bad);
    }
  });
});

describe('permissionCache', () => {
  beforeEach(() => {
    invalidatePermissionCache();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('stores and returns a per-business set', () => {
    setCachedPermissions('biz-1', ['orders.manage']);
    expect(getCachedPermissions('biz-1')).toEqual(['orders.manage']);
    // Another business has no cached set yet.
    expect(getCachedPermissions('biz-2')).toBeNull();
  });

  it('invalidatePermissionCache clears the cache and emits the event', () => {
    setCachedPermissions('biz-1', ['orders.manage']);
    let fired = 0;
    const off = onPermissionsInvalidated(() => { fired += 1; });
    invalidatePermissionCache();
    expect(getCachedPermissions('biz-1')).toBeNull();
    expect(fired).toBe(1);
    off();
    invalidatePermissionCache();
    expect(fired).toBe(1); // listener removed
  });

  it('a server 403 that names a right invalidates the cached permission view', async () => {
    const { request } = await import('./apiCore');
    setCachedPermissions('biz-1', ['finance.view', 'orders.refund']);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      json: async () => ({ message: 'You do not have permission to perform this action. Required: orders.refund', requiredPermission: 'orders.refund' }),
    }));

    let fired = 0;
    const off = onPermissionsInvalidated(() => { fired += 1; });

    const err = await request('/api/business-os/orders/o1/refund', { method: 'POST' }).catch((e) => e);
    expect(err.message).toMatch(/Required: orders.refund/);
    expect(err.requiredPermission).toBe('orders.refund');

    // The stale cached set is proven wrong by the server's own refusal.
    expect(getCachedPermissions('biz-1')).toBeNull();
    expect(fired).toBe(1);
    off();
  });

  it('a 403 that names no right (not verified, owner only) does not cost a rights request', async () => {
    const { request } = await import('./apiCore');
    setCachedPermissions('biz-1', ['finance.view']);
    let fired = 0;
    const off = onPermissionsInvalidated(() => { fired += 1; });
    for (const body of [
      { success: false, code: 'KYB_REQUIRED', message: 'Business verification required.' },
      { success: false, message: 'You do not own a business profile.' },
      { success: false, code: 'ADMIN_IMPERSONATION_FORBIDDEN', message: 'Admins cannot do this for a business.' },
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden', json: async () => body }));
      const err = await request('/api/business-os/x').catch((e) => e);
      expect(err.statusCode).toBe(403);
    }
    expect(fired).toBe(0);
    expect(getCachedPermissions('biz-1')).toEqual(['finance.view']);
    off();
  });

  it('a non-permission failure (500) does NOT invalidate the cache', async () => {
    const { request } = await import('./apiCore');
    setCachedPermissions('biz-1', ['finance.view']);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Server error',
      json: async () => ({ message: 'boom' }),
    }));

    await expect(request('/api/business-os/finance/summary')).rejects.toThrow('boom');
    expect(getCachedPermissions('biz-1')).toEqual(['finance.view']);
  });
});
