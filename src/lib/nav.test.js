import { describe, it, expect } from 'vitest';

// The portal's map (src/lib/nav.js): categories, their sections, the sections'
// pages, cut to what one person may see. Every bar, the jump palette and the
// page registry read this one list.

import { DOMAINS, barCategories, locate, resolveNav, sectionHref } from './nav';
import { gateFor } from './routeGates';

const KINDS = ['RESTAURANT', 'HOTEL', 'TRANSIT', 'RETAIL', 'FUEL', 'SERVICES', 'GENERAL'];
const owner = (businessType) => resolveNav({ businessType, hasPermission: () => false, isOwner: true });
const staff = (businessType, rights) => resolveNav({
  businessType, isOwner: false, hasPermission: (perm) => [].concat(perm).some((p) => rights.includes(p)),
});
const pages = (nav) => nav.flatMap((c) => c.groups.flatMap((s) => s.items.map((i) => i.to)));
const sectionIds = (nav, category) => nav.find((c) => c.id === category)?.groups.map((s) => s.id) || [];

describe('the map, for each kind of business', () => {
  it('the bottom bar has five categories at most, and Settings is never one', () => {
    for (const kind of KINDS) {
      const bar = barCategories(owner(kind));
      expect(bar.length).toBeLessThanOrEqual(5);
      expect(bar.map((c) => c.id)).toEqual(['home', 'operations', 'money', 'people', 'growth']);
    }
  });

  it('Payouts is on the map only while the server pays businesses out', () => {
    const see = (moneyActions) => pages(resolveNav({ businessType: 'RETAIL', hasPermission: () => true, isOwner: true, moneyActions }));
    expect(see(undefined)).not.toContain('/finance/payouts');
    expect(see({ businessPayout: false })).not.toContain('/finance/payouts');
    expect(see({ businessPayout: true })).toContain('/finance/payouts');
  });

  it('no page is listed twice for one business, so where a person is is never in doubt', () => {
    for (const kind of KINDS) {
      const all = pages(owner(kind));
      expect(all.length, kind).toBe(new Set(all).size);
    }
  });

  it("operations are the business's own", () => {
    expect(sectionIds(owner('RESTAURANT'), 'operations')).toEqual(['till', 'orders', 'floor', 'kitchen', 'stock']);
    // A hotel and a ride business sell rooms and seats, not shelves: no Products section. A hotel has no dining room
    // of its own: one that also runs a restaurant is a second business of kind Eat.
    expect(sectionIds(owner('HOTEL'), 'operations')).toEqual(['front-desk', 'stays', 'rooms', 'orders']);
    // A station sells at the till; no products or stock pages for now.
    expect(sectionIds(owner('FUEL'), 'operations')).toEqual(['till', 'orders']);
    expect(sectionIds(owner('TRANSIT'), 'operations')).toEqual(['trips', 'fleet', 'cargo', 'orders']);
    // A shop rings up its stock at the till, as a restaurant does its takeaway.
    expect(sectionIds(owner('RETAIL'), 'operations')).toEqual(['till', 'orders', 'products']);
    for (const kind of ['SERVICES', 'GENERAL']) {
      expect(sectionIds(owner(kind), 'operations')).toEqual(['orders', 'products']);
    }
  });

  it('payments to check: the owner of every kind, and whoever the server gave a count', () => {
    for (const kind of KINDS) expect(sectionIds(owner(kind), 'money').slice(0, 2), kind).toEqual(['overview', 'payments']);
    const money = (counts) => resolveNav({ businessType: 'TRANSIT', isOwner: false, hasPermission: () => false, counts }).find((c) => c.id === 'money');
    expect(money({})).toBeUndefined();
    expect(money({ paymentsToCheck: undefined })).toBeUndefined();
    // Nothing to check now is not the same as not allowed.
    expect(money({ paymentsToCheck: 0 }).groups.map((s) => s.id)).toEqual(['payments']);
  });

  it('a page shown only to some kinds of business is shown only to them, in every bar', () => {
    expect(pages(owner('RETAIL'))).not.toContain('/guests');            // the guest book is the restaurant's
    expect(pages(owner('HOTEL'))).not.toContain('/guests');
    expect(pages(owner('RESTAURANT'))).toContain('/guests');
    expect(pages(owner('HOTEL'))).toContain('/settings/stays');
    expect(pages(owner('RESTAURANT'))).not.toContain('/settings/stays');
    expect(pages(owner('HOTEL'))).not.toContain('/pos');
    expect(pages(owner('TRANSIT'))).toContain('/transit-manifests');
    expect(pages(owner('RESTAURANT'))).not.toContain('/transit');
  });

  it('a fuel station gets the common pages and the till, none of the hotel, restaurant or transit tools', () => {
    const all = pages(owner('FUEL'));
    expect(all).toEqual(expect.arrayContaining(['/', '/finance', '/employees', '/storefront', '/settings']));
    expect(all).toContain('/pos');
    expect(all).toContain('/fuel-board');
    expect(pages(staff('FUEL', ['fuel.board.manage']))).toContain('/fuel-board');
    expect(pages(staff('FUEL', ['orders.manage']))).not.toContain('/fuel-board');
    expect(pages(owner('RETAIL'))).not.toContain('/fuel-board');
    for (const gone of ['/hotel-rooms', '/restaurant-kitchen', '/transit', '/guests', '/products', '/retail-inventory']) expect(all).not.toContain(gone);
  });

  it('the icon of Operations is the kind of business', () => {
    const icon = (kind) => owner(kind).find((c) => c.id === 'operations').icon;
    expect(icon('HOTEL')).not.toBe(icon('RETAIL'));
    expect(icon('RESTAURANT')).not.toBe(icon('TRANSIT'));
  });
});

describe('who sees what', () => {
  it('the owner sees every page the business has', () => {
    const nav = owner('RESTAURANT');
    expect(pages(nav)).toContain('/notifications');
    expect(pages(nav)).toContain('/kyb');
    expect(pages(nav)).toContain('/onboarding');
  });

  it('staff see what their rights open, and a category with nothing open is not shown', () => {
    const nav = staff('RESTAURANT', ['orders.view', 'restaurant.kitchen.view']);
    expect(barCategories(nav).map((c) => c.id)).toEqual(['home', 'operations', 'money']);
    expect(sectionIds(nav, 'operations')).toEqual(['orders', 'kitchen']);
    expect(sectionIds(nav, 'money')).toEqual(['disputes']);
    expect(pages(nav)).not.toContain('/notifications'); // needs notifications.view
    expect(pages(staff('RESTAURANT', ['orders.view', 'notifications.view']))).toContain('/notifications');
    expect(pages(nav)).not.toContain('/kyb');
    expect(pages(nav)).not.toContain('/onboarding');
  });

  it('staff with no rights at all have Today, the team chat and the settings anyone may open', () => {
    const nav = staff('HOTEL', []);
    expect(barCategories(nav).map((c) => c.id)).toEqual(['home']);
    expect(pages(nav)).toEqual(['/', '/team-chat', '/settings', '/settings/appearance', '/groups']);
  });

  it('an admin looking in is shown every page of the business, to be switched off where refused', () => {
    const nav = resolveNav({ businessType: 'HOTEL', hasPermission: () => false, isOwner: false, isAdminView: true });
    expect(pages(nav)).toEqual(pages(owner('HOTEL')));
  });

  it('a section opens at its first page the person may open', () => {
    const settings = owner('GENERAL').find((c) => c.id === 'settings').groups[0];
    expect(sectionHref(settings)).toBe('/settings');
    expect(sectionHref(settings, (to) => (to === '/settings' ? 'refused' : null))).toBe('/settings/appearance');
    expect(sectionHref(settings, () => 'refused')).toBe(null);
  });
});

describe('where an address is on the map', () => {
  const nav = owner('RESTAURANT');
  const at = (path) => {
    const here = locate(nav, path);
    return here && [here.category.id, here.section.id, here.item.to];
  };

  it('the longest page address it starts with', () => {
    expect(at('/')).toEqual(['home', 'today', '/']);
    expect(at('/finance')).toEqual(['money', 'overview', '/finance']);
    expect(at('/finance/pnl')).toEqual(['money', 'pnl', '/finance/pnl']);
    expect(at('/orders/ord-42')).toEqual(['operations', 'orders', '/orders']);
    expect(at('/storefront/analytics')).toEqual(['growth', 'storefront', '/storefront/analytics']);
    expect(at('/settings/appearance')).toEqual(['settings', 'business', '/settings/appearance']);
    expect(at('/dine-in?table=4')).toEqual(['operations', 'floor', '/dine-in']);
  });

  it('a page of the bar, and nothing for an address on no bar', () => {
    // The menu is a page of a restaurant's bar, in its Stock section.
    expect(at('/products')).toEqual(['operations', 'stock', '/products']);
    expect(at('/nowhere')).toBe(null);
  });
});

describe('the map and the routes agree', () => {
  it('a page the map gates is gated the same way at its address', () => {
    const listed = DOMAINS.flatMap((c) => c.groups.flatMap((s) => s.items));
    for (const item of listed.filter((i) => i.perm || i.ownerOnly)) {
      const gate = gateFor(item.to);
      expect(gate, item.to).not.toBeNull();
      if (item.perm) expect(gate.permission, item.to).toEqual(item.perm);
      if (item.ownerOnly) expect(gate.ownerOnly, item.to).toBe(true);
    }
  });
});

it('opens the counter for Ride sellers without granting trip management', () => {
  const nav = staff('TRANSIT', ['transit.counter.sell']);
  expect(pages(nav)).toContain('/transit-counter');
  expect(pages(nav)).not.toContain('/transit');
  expect(pages(staff('TRANSIT', ['transit.trips.manage']))).not.toContain('/transit-counter');
  expect(pages(owner('RETAIL'))).not.toContain('/transit-counter');
});
