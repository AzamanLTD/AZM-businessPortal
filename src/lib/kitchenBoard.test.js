// The kitchen display, read as the server sends it, and the API client's
// kitchen calls as the server takes them. The answers below are the real
// routes' shapes (routes/businessOSRoutes.js, restaurant/kds*).

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  KITCHEN_STATUSES, POLL_FALLBACK_MS, POLL_SAFETY_MS, boardPollInterval, boardStations, eventInScope, filterByStation,
  groupByColumn, kitchenSummary, pendingByTab, stillHeld, ticketsFrom, upsertTicket, visibleColumns, withHoldEvent, withTicket,
} from './kitchenBoard';

const ticket = (over) => ({
  id: 'k1', ticketNumber: 1, status: 'NEW', station: 'HOT', isRush: false, sentAt: '2026-11-28T20:00:00Z',
  items: [{ id: 'i1', name: 'Jollof', quantity: 2, station: 'GRILL', status: 'NEW', modifiers: [] }], ...over,
});

describe('the tickets on the board', () => {
  it('are in board.allOrders', () => {
    const answer = { success: true, board: { allOrders: [ticket()], byStation: {}, totalActive: 1, rushCount: 0 } };
    expect(ticketsFrom(answer)).toHaveLength(1);
    expect(ticketsFrom(answer)[0].ticketNumber).toBe(1);
  });

  it('are none when the answer has no board', () => {
    expect(ticketsFrom({ success: true })).toEqual([]);
    expect(ticketsFrom(undefined)).toEqual([]);
  });
});

describe('the figures over the board', () => {
  const now = Date.parse('2026-11-28T20:25:00Z');
  const stats = { success: true, stats: { totalOrders: 30, newCount: 2, preparingCount: 1, readyCount: 0, servedCount: 27, cancelledCount: 0, rushCount: 1, avgPrepTimeMinutes: 14.4 } };

  it('counts what is being cooked, by station, and the longest wait', () => {
    const tickets = [
      ticket({ id: 'a', sentAt: '2026-11-28T20:00:00Z' }),                                                     // GRILL, waiting 25 min
      ticket({ id: 'b', status: 'PREPARING', sentAt: '2026-11-28T20:15:00Z', items: [
        { id: 'x', station: 'GRILL', status: 'NEW' }, { id: 'y', station: 'BAR', status: 'NEW' }] }),           // two stations
      ticket({ id: 'c', status: 'SERVED', sentAt: '2026-11-28T19:00:00Z' }),                                   // not being cooked
    ];
    expect(kitchenSummary(stats, tickets, now)).toEqual({
      avgTicketTime: 14, activeCount: 2, queueCount: { GRILL: 2, BAR: 1 }, longestWait: 25,
    });
  });

  it('says nothing is waiting, not "0 minutes", when nothing is', () => {
    const out = kitchenSummary(stats, [ticket({ status: 'SERVED' })], now);
    expect(out.activeCount).toBe(0);
    expect(out.longestWait).toBeNull();
    expect(out.queueCount).toEqual({});
  });

  it('has no average when the server has none', () => {
    expect(kitchenSummary({ success: true, stats: { avgPrepTimeMinutes: 0 } }, [], now).avgTicketTime).toBeNull();
    expect(kitchenSummary(undefined, [], now).avgTicketTime).toBeNull();
  });
});

describe('the board in columns', () => {
  const board = [
    ticket({ id: 'p', status: 'PENDING', ticketNumber: 11 }),
    ticket({ id: 'h', status: 'HELD', ticketNumber: 12 }),
    ticket({ id: 'n', status: 'NEW', ticketNumber: 13 }),
    ticket({ id: 'c', status: 'PREPARING', ticketNumber: 14 }),
    ticket({ id: 'r', status: 'READY', ticketNumber: 15 }),
    ticket({ id: 's', status: 'SERVED', ticketNumber: 16 }),
  ];

  it('puts each live ticket in its column, waiter and hold columns included, and leaves served ones out', () => {
    const columns = groupByColumn(board);
    expect(Object.fromEntries(Object.entries(columns).map(([k, v]) => [k, v.map((t) => t.id)]))).toEqual({
      PENDING: ['p'], HELD: ['h'], NEW: ['n'], PREPARING: ['c'], READY: ['r'],
    });
  });

  it('draws the waiter column for a confirm-first restaurant and the held column while on hold, or when they hold tickets', () => {
    const none = groupByColumn([]);
    const names = (cols) => cols.map((c) => c.status);
    expect(names(visibleColumns(none, { kitchenRouting: 'AUTO', holdActive: false }))).toEqual(['NEW', 'PREPARING', 'READY']);
    expect(names(visibleColumns(none, { kitchenRouting: 'CONFIRM', holdActive: true }))).toEqual(['PENDING', 'HELD', 'NEW', 'PREPARING', 'READY']);
    expect(names(visibleColumns(groupByColumn(board), { kitchenRouting: 'AUTO', holdActive: false }))).toEqual(['PENDING', 'HELD', 'NEW', 'PREPARING', 'READY']);
  });

  it('knows the statuses the server takes, waiting and held included', () => {
    expect(KITCHEN_STATUSES).toEqual(expect.arrayContaining(['PENDING', 'HELD', 'NEW', 'PREPARING', 'READY', 'SERVED', 'CANCELLED']));
  });
});

describe('the station filter', () => {
  const mixed = ticket({ id: 'm', station: 'HOT', items: [
    { id: 'a', name: 'Kebab', station: 'GRILL', status: 'NEW' },
    { id: 'b', name: 'Sobolo', station: 'DRINKS', status: 'NEW' },
    { id: 'c', name: 'Soup', station: null, status: 'NEW' },
  ] });
  const drinks = ticket({ id: 'd', items: [{ id: 'x', name: 'Beer', station: 'DRINKS', status: 'NEW' }] });

  it('keeps every ticket whole for All', () => {
    expect(filterByStation([mixed, drinks], 'ALL')).toEqual([mixed, drinks]);
  });

  it('keeps only the lines cooked at the station, and drops tickets with none there', () => {
    const grill = filterByStation([mixed, drinks], 'GRILL');
    expect(grill.map((t) => t.id)).toEqual(['m']);
    expect(grill[0].items.map((i) => i.id)).toEqual(['a']);
    expect(filterByStation([mixed, drinks], 'DRINKS').map((t) => t.items.map((i) => i.id))).toEqual([['b'], ['x']]);
  });

  it('counts a line with no station of its own at its ticket\'s station', () => {
    expect(filterByStation([mixed], 'HOT')[0].items.map((i) => i.id)).toEqual(['c']);
  });

  it('offers the server\'s stations as chips, else the ones on the tickets', () => {
    expect(boardStations({ board: { allOrders: [mixed], stations: ['PASTRY', 'GRILL'] } })).toEqual(['GRILL', 'PASTRY']);
    expect(boardStations({ board: { allOrders: [mixed, drinks] } })).toEqual(['DRINKS', 'GRILL', 'HOT']);
  });
});

describe('tickets from the socket', () => {
  const a = ticket({ id: 'a', ticketNumber: 3 });
  const b = ticket({ id: 'b', ticketNumber: 4 });

  it('adds a new ticket in the server\'s order: rush first, then ticket number', () => {
    const rush = ticket({ id: 'z', ticketNumber: 9, isRush: true });
    expect(upsertTicket([a, b], rush).map((t) => t.id)).toEqual(['z', 'a', 'b']);
    expect(upsertTicket([b], a).map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('replaces a ticket it already has, by id, never twice', () => {
    const moved = { ...a, status: 'PREPARING' };
    const out = upsertTicket([a, b], moved);
    expect(out).toHaveLength(2);
    expect(out.find((t) => t.id === 'a').status).toBe('PREPARING');
  });

  it('takes a served or cancelled ticket off the board', () => {
    expect(upsertTicket([a, b], { ...a, status: 'SERVED' }).map((t) => t.id)).toEqual(['b']);
    expect(upsertTicket([a, b], { ...b, status: 'CANCELLED' }).map((t) => t.id)).toEqual(['a']);
    const same = [a, b];
    expect(upsertTicket(same, ticket({ id: 'q', status: 'SERVED' }))).toBe(same);
  });

  it('keeps only what a list keeps (the counter keeps the waiting ones)', () => {
    const waiting = ticket({ id: 'w', status: 'PENDING' });
    expect(upsertTicket([waiting], { ...waiting, status: 'NEW' }, ['PENDING'])).toEqual([]);
  });

  it('works on the cached board answer, and leaves nothing cached as nothing', () => {
    const cached = { success: true, board: { allOrders: [a], rushCount: 0 } };
    const next = withTicket(cached, b);
    expect(ticketsFrom(next).map((t) => t.id)).toEqual(['a', 'b']);
    expect(next.board.rushCount).toBe(0);
    expect(withTicket(undefined, b)).toBeUndefined();
  });

  it('takes a branch\'s events only on that branch\'s board', () => {
    expect(eventInScope({ locationId: 'L1', order: a }, null)).toBe(true);
    expect(eventInScope({ locationId: 'L1', order: a }, 'L1')).toBe(true);
    expect(eventInScope({ locationId: 'L2', order: a }, 'L1')).toBe(false);
  });
});

describe('the hold, from its event', () => {
  const cached = { success: true, settings: { kitchenRouting: 'CONFIRM', hold: { locationId: null, holdActive: false, businessWide: true }, queuedCount: 0 } };

  it('takes the hold the event names when it is the hold on screen', () => {
    const next = withHoldEvent(cached, { locationId: null, holdActive: true, holdSetById: 4, holdSetByName: 'ama', holdSetAt: '2026-12-07T19:00:00Z', queuedCount: 2 });
    expect(next.settings.hold).toMatchObject({ holdActive: true, holdSetByName: 'ama', businessWide: true });
    expect(next.settings.queuedCount).toBe(2);
    expect(next.settings.kitchenRouting).toBe('CONFIRM');
  });

  it('asks again (null) for another branch\'s hold, or when nothing is cached', () => {
    expect(withHoldEvent(cached, { locationId: 'L1', holdActive: true })).toBeNull();
    expect(withHoldEvent(undefined, { locationId: null, holdActive: true })).toBeNull();
  });
});

describe('when to ask the server again', () => {
  it('every 15 s while the kitchen room is not live', () => {
    expect(boardPollInterval({ connected: false, joined: false })).toBe(POLL_FALLBACK_MS);
    expect(boardPollInterval({ connected: true, joined: false })).toBe(POLL_FALLBACK_MS);
    expect(boardPollInterval({ connected: false, joined: true })).toBe(POLL_FALLBACK_MS);
    expect(POLL_FALLBACK_MS).toBe(15_000);
  });

  it('only as a slow safety net while it is', () => {
    expect(boardPollInterval({ connected: true, joined: true })).toBe(POLL_SAFETY_MS);
    expect(POLL_SAFETY_MS).toBeGreaterThanOrEqual(120_000);
  });
});

describe('the counter\'s waiting tickets', () => {
  it('groups waiting tickets by their tab, oldest first, and leaves the rest out', () => {
    const t = (id, tabId, sentAt, status = 'PENDING', extra = {}) => ticket({ id, status, sentAt, dineInTab: tabId ? { id: tabId, status: 'OPEN', guestLabel: null, customer: null, table: { id: `t-${tabId}`, label: `Table ${tabId}` } } : null, ...extra });
    const groups = pendingByTab([
      t('1', 'B', '2026-12-07T19:10:00Z'),
      t('2', 'A', '2026-12-07T19:05:00Z'),
      t('3', 'B', '2026-12-07T19:12:00Z'),
      t('4', 'A', '2026-12-07T19:00:00Z', 'NEW'),
      t('5', null, '2026-12-07T19:20:00Z', 'PENDING', { tableNumber: null }),
    ]);
    expect(groups.map((g) => [g.tabId, g.place, g.tickets.map((x) => x.id)])).toEqual([
      ['A', 'Table A', ['2']], ['B', 'Table B', ['1', '3']], [null, 'Bar / counter', ['5']],
    ]);
  });

  it('drops a released or declined ticket from those picked', () => {
    expect(stillHeld(new Set(['a', 'b', 'c']), [ticket({ id: 'a', status: 'HELD' }), ticket({ id: 'b', status: 'NEW' })])).toEqual(['a']);
  });
});

describe('the kitchen calls, as the server takes them', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  const withFetch = async (answer = { success: true, board: { allOrders: [] } }) => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      calls.push({ path: String(url).replace(/^https?:\/\/[^/]+/, ''), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      return new Response(JSON.stringify(typeof answer === 'function' ? answer(String(url)) : answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    const api = await import('./marketplaceApi');
    return { calls, api };
  };

  it('asks for the cooking queue with no status, and for one status by name', async () => {
    const { calls, api } = await withFetch();
    await api.restaurantOpsApi.kitchenOrders({});
    await api.restaurantOpsApi.kitchenOrders({ status: 'SERVED' });
    expect(calls.map((c) => c.path)).toEqual(['/api/business-os/restaurant/kds', '/api/business-os/restaurant/kds?status=SERVED']);
  });

  it('builds "all" from each status, because the server has no such filter', async () => {
    const { calls, api } = await withFetch((url) => ({ success: true, board: { allOrders: [{ id: new URL(url).searchParams.get('status') }] } }));
    const all = await api.restaurantOpsApi.kitchenOrders({ status: 'ALL' });
    expect(calls.map((c) => c.path).sort()).toEqual(KITCHEN_STATUSES.map((s) => `/api/business-os/restaurant/kds?status=${s}`).sort());
    expect(ticketsFrom(all).map((t) => t.id).sort()).toEqual([...KITCHEN_STATUSES].sort());
  });

  it('never sends a station, or a status the server does not know', async () => {
    const { calls, api } = await withFetch();
    await api.restaurantOpsApi.kitchenOrders({ status: 'ACTIVE', station: 'GRILL' });
    expect(calls[0].path).toBe('/api/business-os/restaurant/kds');
  });

  it('confirms, declines, serves, marks out, holds and releases on the routes and with the fields the server reads', async () => {
    const { calls, api } = await withFetch({ success: true });
    const k = api.restaurantOpsApi;
    await k.confirmKitchenOrder('k1');
    await k.confirmKitchenTab('tab-9');
    await k.declineKitchenOrder('k2');
    await k.serveKitchenOrder('k3');
    await k.markItemOut('k4', 'i7');
    await k.getKitchenSettings({});
    await k.updateKitchenSettings({ kitchenRouting: 'AUTO' });
    await k.setKitchenHold({ on: true });
    await k.setKitchenHold({ on: false, releaseQueued: false });
    await k.releaseHeldOrders({ orderIds: ['a', 'b'] });
    await k.releaseHeldOrders({});
    await k.setSectionStation('sec-1', 'GRILL');
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', '/api/business-os/restaurant/kds/k1/confirm', null],
      ['POST', '/api/business-os/restaurant/kds/confirm-tab', { dineInTabId: 'tab-9' }],
      ['POST', '/api/business-os/restaurant/kds/k2/decline', {}],
      ['POST', '/api/business-os/restaurant/kds/k3/served', null],
      ['POST', '/api/business-os/restaurant/kds/k4/items/i7/out', null],
      ['GET', '/api/business-os/restaurant/kitchen/settings', null],
      ['PUT', '/api/business-os/restaurant/kitchen/settings', { kitchenRouting: 'AUTO' }],
      ['POST', '/api/business-os/restaurant/kitchen/hold', { on: true }],
      ['POST', '/api/business-os/restaurant/kitchen/hold', { on: false, releaseQueued: false }],
      ['POST', '/api/business-os/restaurant/kitchen/release', { orderIds: ['a', 'b'] }],
      ['POST', '/api/business-os/restaurant/kitchen/release', {}],
      ['PATCH', '/api/business-os/restaurant/sections/sec-1/station', { station: 'GRILL' }],
    ]);
  });

  it('assigns a chef by employeeId, the field the server reads', async () => {
    const { calls, api } = await withFetch({ success: true, order: {} });
    await api.restaurantOpsApi.assignChef('k1', 'emp-9');
    expect(calls[0]).toMatchObject({ path: '/api/business-os/restaurant/kds/k1/assign-chef', method: 'POST', body: { employeeId: 'emp-9' } });
  });

  it('searches guests with `query`, the parameter the server reads', async () => {
    const { calls, api } = await withFetch({ success: true, guests: [] });
    await api.marketplaceApi.searchGuest('ama s');
    expect(calls[0].path).toBe('/api/dine-in/guests/search?query=ama%20s');
  });

  it('opens a cedi tab by saying so, and a USDC tab by saying nothing', async () => {
    const { calls, api } = await withFetch({ id: 'tab-1', items: [] });
    await api.marketplaceApi.openDineInTab('biz-1', 'AZM-1', { locationId: 'loc-1', tableId: 't4', currency: 'GHS' });
    await api.marketplaceApi.openDineInTab('biz-1', 'AZM-2', {});
    expect(calls[0].body).toMatchObject({ customerAzamanId: 'AZM-1', locationId: 'loc-1', tableId: 't4', currency: 'GHS' });
    expect(calls[1].body).not.toHaveProperty('currency');
  });

  it('closes a tab with cash in cedis, with its key, and sends no total of its own', async () => {
    const { calls, api } = await withFetch({ success: true, tab: {}, currency: 'GHS', subtotal: 409.5, taxTotal: 10.24, grandTotal: 419.74, change: 0.26 });
    await api.marketplaceApi.cashCloseDineInTab({ tabId: 'tab-1', cashReceived: '420.00', idempotencyKey: 'key-1' });
    expect(calls[0]).toMatchObject({ path: '/api/business-os/pos/cash-close-tab', method: 'POST' });
    expect(calls[0].body).toEqual({ tabId: 'tab-1', cashReceived: '420.00', idempotencyKey: 'key-1', currency: 'GHS' });
  });
});
