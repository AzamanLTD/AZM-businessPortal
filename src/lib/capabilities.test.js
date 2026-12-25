import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// What each kind of business has in the portal (src/lib/capabilities.js), the
// one list. Nothing that belongs to one kind may show in another: not in the
// bars, not at a direct address, not on Today.

import {
  KINDS, PAGES, WIDGETS, FEEDS, businessTypeOf, hasWidget, kindsOfPage, pageAvailable, pagesOf, sellingWords, todayFeedsFor,
} from './capabilities';
import { DOMAINS, resolveNav } from './nav';
import { ROUTE_GATES } from './routeGates';
import { HOME_TILES, tilesFor } from '@/components/home/ActionTiles';
import { todayTiles } from '@/components/today/Panes';
import { needsYouItems } from '@/components/today/verticals';
import { templatesFor } from '@/components/storefront/TemplateGallery';
import { ALL_PAGES } from '@/components/desk/pages';

const owner = (businessType) => resolveNav({ businessType, hasPermission: () => false, isOwner: true });
const pagesInNav = (nav) => nav.flatMap((c) => c.groups.flatMap((s) => s.items.map((i) => i.to)));

describe('every page is classified', () => {
  const source = readFileSync(resolve(__dirname, '../App.jsx'), 'utf8');
  const routes = [...source.matchAll(/<Route path="(\/[^"]*)"/g)].map((m) => m[1]).filter((p) => !p.includes(':'));

  it('finds the routes of the app to check', () => {
    expect(routes.length).toBeGreaterThan(40);
  });

  it('every route of the app is in the capability map', () => {
    const unclassified = routes.filter((p) => kindsOfPage(p) === null);
    expect(unclassified, `add these to PAGES in src/lib/capabilities.js: ${unclassified.join(', ')}`).toEqual([]);
  });

  it('every page of every bar, every route gate, every desk page and every jump chip is in the map', () => {
    const listed = DOMAINS.flatMap((c) => c.groups.flatMap((s) => s.items.map((i) => i.to)));
    const gates = ROUTE_GATES.map((g) => g.path);
    const desk = ALL_PAGES.map((p) => p.key);
    const tiles = Object.values(HOME_TILES).flat().map((t) => t.to.split('?')[0]);
    const unclassified = [...new Set([...listed, ...gates, ...desk, ...tiles])].filter((p) => kindsOfPage(p) === null);
    expect(unclassified, `unclassified: ${unclassified.join(', ')}`).toEqual([]);
  });

  it('no page is given to a kind of business that does not exist, and Real Estate is not one', () => {
    for (const [path, kinds] of Object.entries(PAGES)) {
      if (kinds === 'all') continue;
      for (const k of kinds) expect(KINDS, `${path} names ${k}`).toContain(k);
    }
    expect(KINDS).not.toContain('REAL_ESTATE');
  });
});

describe('the bars show only what the map gives the kind', () => {
  it('every page in every bar is a page the kind has', () => {
    for (const kind of KINDS) {
      for (const to of pagesInNav(owner(kind))) expect(pageAvailable(kind, to), `${kind} has ${to}`).toBe(true);
    }
  });

  it('a section or page drawn for a kind is one that kind has', () => {
    for (const domain of DOMAINS) {
      for (const group of domain.groups) {
        // A section drawn for a kind has at least one page that kind has: no empty section is promised.
        for (const kind of group.vertical || []) {
          expect(group.items.some((i) => pageAvailable(kind, i.to)), `${group.id} is drawn for ${kind}, which has none of its pages`).toBe(true);
        }
        for (const item of group.items) {
          for (const kind of item.vertical || []) {
            expect(pageAvailable(kind, item.to), `${group.id}: ${item.to} is drawn for ${kind}, which does not have it`).toBe(true);
          }
        }
      }
    }
  });

  const LEAKS = {
    RESTAURANT: ['/transit', '/transit-fleet', '/transit-cargo', '/hotel-rooms', '/hotel-housekeeping', '/hotel-front-desk', '/settings/stays', '/retail-inventory', '/checkin'],
    RETAIL: ['/transit', '/hotel-rooms', '/settings/stays', '/restaurant-kitchen', '/restaurant-tables', '/dine-in', '/guests', '/reservations', '/checkin'],
    // A hotel has no dining room of its own: a hotel that also runs a restaurant is a second business of kind Eat.
    HOTEL: ['/transit', '/pos', '/products', '/retail-inventory', '/dine-in', '/guests', '/restaurant-kitchen', '/restaurant-tables', '/restaurant-table-codes', '/restaurant-reports', '/restaurant-inventory'],
    TRANSIT: ['/hotel-rooms', '/settings/stays', '/restaurant-kitchen', '/dine-in', '/guests', '/pos', '/products', '/retail-inventory', '/reservations'],
    // A station has the till and nothing else of the shelf or the kitchen for now.
    FUEL: ['/transit', '/hotel-rooms', '/restaurant-kitchen', '/dine-in', '/products', '/retail-inventory', '/reservations', '/checkin', '/guests'],
    SERVICES: ['/transit', '/hotel-rooms', '/restaurant-kitchen', '/dine-in', '/pos', '/retail-inventory', '/guests', '/checkin'],
    GENERAL: ['/transit', '/hotel-rooms', '/restaurant-kitchen', '/dine-in', '/pos', '/reservations', '/checkin', '/guests'],
  };
  for (const [kind, gone] of Object.entries(LEAKS)) {
    it(`${kind} has none of another kind's pages, in a bar or at an address`, () => {
      const shown = pagesInNav(owner(kind));
      for (const to of gone) {
        expect(shown, `${kind} bar lists ${to}`).not.toContain(to);
        expect(pageAvailable(kind, to), `${kind} may open ${to}`).toBe(false);
      }
    });
  }

  it('each kind keeps the pages it owns', () => {
    const has = (kind) => pagesInNav(owner(kind));
    expect(has('RESTAURANT')).toEqual(expect.arrayContaining(['/pos', '/restaurant-kitchen', '/restaurant-tables', '/dine-in', '/products', '/table-bookings', '/guests', '/restaurant-inventory']));
    expect(has('RETAIL')).toEqual(expect.arrayContaining(['/pos', '/products', '/retail-inventory']));
    expect(has('HOTEL')).toEqual(expect.arrayContaining(['/hotel-front-desk', '/hotel-rooms', '/hotel-housekeeping', '/checkin', '/reservations', '/settings/stays']));
    expect(has('FUEL')).toContain('/pos');
    expect(pageAvailable('TRANSIT', '/checkin')).toBe(true); // reached by address, not from the bar
    // Its bookings are of tables, on their own page; an old link to /reservations still opens (and is sent on).
    expect(has('RESTAURANT')).not.toContain('/reservations');
    expect(pageAvailable('RESTAURANT', '/reservations')).toBe(true);
    for (const kind of KINDS.filter((k) => k !== 'RESTAURANT')) expect(pageAvailable(kind, '/table-bookings'), kind).toBe(false);
    expect(has('TRANSIT')).toEqual(expect.arrayContaining(['/transit', '/transit-fleet', '/transit-drivers', '/transit-manifests', '/transit-cargo']));
  });

  it('the platform pages are every business\'s', () => {
    for (const kind of KINDS) {
      for (const to of ['/', '/orders', '/finance', '/finance/payouts', '/invoices', '/employees', '/storefront', '/reviews', '/settings', '/messages', '/analytics']) {
        expect(pageAvailable(kind, to), `${kind} has ${to}`).toBe(true);
      }
    }
  });

  it('an address inside a page has the page\'s kinds, and an address on no list is not hidden here', () => {
    expect(pageAvailable('RETAIL', '/hotel-rooms/12')).toBe(false);
    expect(pageAvailable('HOTEL', '/hotel-rooms/12')).toBe(true);
    expect(pageAvailable('HOTEL', '/orders/ord-1')).toBe(true);
    expect(kindsOfPage('/nowhere')).toBe(null);
    expect(pageAvailable('RETAIL', '/nowhere')).toBe(true);
  });

  it('pagesOf lists exactly the pages a kind has', () => {
    expect(pagesOf('FUEL')).not.toContain('/transit');
    expect(pagesOf('TRANSIT')).toContain('/transit');
  });
});

describe('one business is one kind on every page', () => {
  it('reads whichever field the server filled, and never a second kind', () => {
    expect(businessTypeOf({ category: 'FOOD_BEVERAGE' })).toBe('RESTAURANT');
    expect(businessTypeOf({ business_type: 'RETAIL' })).toBe('RETAIL');
    expect(businessTypeOf({ businessType: 'HOTEL' })).toBe('HOTEL');
    expect(businessTypeOf({ category: 'LOGISTICS' })).toBe('TRANSIT');
    expect(businessTypeOf({ category: 'FUEL' })).toBe('FUEL');
    expect(businessTypeOf({ category: 'OTHER', business_type: 'RESTAURANT' })).toBe('RESTAURANT');
    expect(businessTypeOf(null)).toBe('GENERAL');
    expect(businessTypeOf({ category: 'REAL_ESTATE' })).toBe('HOTEL');
  });
});

// ── Today ────────────────────────────────────────────────────────────────────
const ready = (data) => ({ state: 'ready', data });
const off = { state: 'off', data: null };
const everyFeed = {
  orders: ready({ pendingOrders: 2, disputedOrders: 1 }),
  today: null,
  reviews: off,
  kitchen: ready({ cooking: 2, longestWait: 5 }),
  tabs: ready({ open: 2, askedForBill: 0, awaitingPayment: 1 }),
  soldOut: ready({ count: 1, names: ['Jollof'] }),
  frontDesk: ready({ arrivals: 1, departures: 1, inHouse: 3, availableRooms: 4 }),
  housekeeping: ready({ toClean: 2, failed: 0, toInspect: 0 }),
  trips: ready([]),
  lowStock: ready({ count: 1, names: ['Rice'] }),
  moneyToday: false,
  reviewsAsked: false,
  tripsCapped: false,
};
const feedsFor = { ...everyFeed, invoices: ready({ sent: 1 }), reservations: ready({ pending: 1 }), alerts: ready([{ type: 'LOW_STOCK' }]) };

describe('Today, for each kind of business', () => {
  const TILE_IDS = {
    RESTAURANT: ['kitchen', 'tabs', 'sold-out'],
    RETAIL: ['shelf-low'],
    HOTEL: ['arrivals', 'departures', 'in-house', 'housekeeping'],
    TRANSIT: ['active-trips', 'seats-taken'],
    FUEL: [],
    SERVICES: [],
    GENERAL: [],
  };
  for (const kind of KINDS) {
    it(`${kind} has its own tiles and no other kind's`, () => {
      const ids = todayTiles({ type: kind, feeds: everyFeed, cedi: { rate: null } }).map((t) => t.id);
      expect(ids).toEqual(TILE_IDS[kind]);
      for (const id of ids) expect(hasWidget(kind, id), `${kind} has the ${id} tile`).toBe(true);
    });
  }

  const NEEDS = {
    RESTAURANT: ['orders-waiting', 'orders-disputed', 'invoices-unpaid', 'tabs-to-pay', 'reservations-pending', 'low-stock'],
    HOTEL: ['rooms-to-check', 'returned-cleans', 'inspect-cleans', 'orders-waiting', 'orders-disputed', 'invoices-unpaid', 'reservations-pending'],
    SERVICES: ['orders-waiting', 'orders-disputed', 'invoices-unpaid', 'reservations-pending'],
    RETAIL: ['orders-waiting', 'orders-disputed', 'invoices-unpaid', 'low-stock'],
    TRANSIT: ['boarding-now', 'orders-waiting', 'orders-disputed', 'invoices-unpaid'],
    FUEL: ['orders-waiting', 'orders-disputed', 'invoices-unpaid'],
    GENERAL: ['orders-waiting', 'orders-disputed', 'invoices-unpaid'],
  };
  for (const kind of KINDS) {
    it(`what needs ${kind} is only what ${kind} has`, () => {
      const ids = needsYouItems(kind, feedsFor).map((i) => i.id);
      expect(ids).toEqual(NEEDS[kind]);
      // Every link leads to a page the kind has.
      for (const item of needsYouItems(kind, feedsFor)) expect(pageAvailable(kind, item.to.split('?')[0]), `${kind}: ${item.to}`).toBe(true);
    });
  }

  it('asks the server only for the feeds the kind has', () => {
    const all = () => true;
    const asked = (kind) => Object.entries(todayFeedsFor(kind, all)).filter(([, on]) => on).map(([id]) => id).sort();
    expect(asked('RESTAURANT')).toEqual(['kitchen', 'soldOut', 'tabs']);
    expect(asked('HOTEL')).toEqual(['frontDesk', 'housekeeping']);
    expect(asked('RETAIL')).toEqual(['lowStock']);
    expect(asked('TRANSIT')).toEqual(['trips']);
    for (const kind of ['FUEL', 'SERVICES', 'GENERAL']) expect(asked(kind)).toEqual([]);
    expect(Object.keys(todayFeedsFor('FUEL', all)).sort()).toEqual(Object.keys(FEEDS).sort());
  });

  it('asks nothing a person may not read', () => {
    expect(Object.values(todayFeedsFor('RESTAURANT', () => false)).some(Boolean)).toBe(false);
  });

  it('every widget id is classified, and Fuel\'s forecourt and Eat\'s floor are their own', () => {
    expect(WIDGETS.forecourt).toEqual(['FUEL']);
    expect(hasWidget('RESTAURANT', 'forecourt')).toBe(false);
    expect(hasWidget('FUEL', 'floor-preview')).toBe(false);
    expect(hasWidget('RETAIL', 'open-the-counter')).toBe(false);
    expect(hasWidget('HOTEL', 'open-the-counter')).toBe(false);
    expect(hasWidget('RESTAURANT', 'open-the-counter')).toBe(true);
    expect(hasWidget('RESTAURANT', 'a-widget-nobody-listed')).toBe(false);
  });

  it('the jump chips lead only to pages the kind has', () => {
    const everyone = () => true;
    for (const kind of KINDS) {
      for (const tile of tilesFor(kind, everyone, true, () => true, 20)) {
        expect(pageAvailable(kind, tile.to.split('?')[0]), `${kind}: ${tile.to}`).toBe(true);
      }
    }
    const to = (kind) => tilesFor(kind, everyone, true, () => true, 20).map((t) => t.to.split('?')[0]);
    expect(to('RETAIL')).not.toContain('/reservations');
    expect(to('TRANSIT')).not.toContain('/products');
    expect(to('RESTAURANT')).toContain('/products');
  });
});

describe('forms and editors', () => {
  it('a storefront starts only from templates of its own kind', () => {
    for (const kind of ['RESTAURANT', 'HOTEL', 'TRANSIT', 'RETAIL']) {
      const own = templatesFor(kind);
      expect(own.length).toBeGreaterThan(0);
      for (const t of own) expect(t.businessType).toBe(kind);
    }
    // A kind with none of its own gets the plain ones, never another trade's.
    for (const kind of ['FUEL', 'GENERAL']) {
      for (const t of templatesFor(kind)) expect(t.businessType).toBe('SERVICES');
    }
  });

  it('only a restaurant sells a menu; everyone else sells products', () => {
    expect(sellingWords('RESTAURANT').lede).toMatch(/menu/);
    for (const kind of ['RETAIL', 'SERVICES', 'GENERAL']) {
      const words = sellingWords(kind);
      expect(JSON.stringify(Object.values(words)), kind).not.toMatch(/menu|guest/i);
    }
  });
});
