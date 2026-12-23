// The kitchen display, read as the server sends it, and the API client's
// kitchen calls as the server takes them. The answers below are the real
// routes' shapes (routes/businessOSRoutes.js, restaurant/kds*).

import { afterEach, describe, expect, it, vi } from 'vitest';

import { KITCHEN_STATUSES, kitchenSummary, moreHandedOver, railColumns, ticketAge, ticketsFrom, waitingTickets } from './kitchenBoard';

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
      avgTicketTime: 14, activeCount: 2, queueCount: { GRILL: 2, BAR: 1 }, rushCount: 0, longestWait: 25,
    });
  });

  it('leaves tickets that are not in the kitchen, or already on the pass, out of the cooking figures', () => {
    const tickets = ['PENDING', 'HELD', 'READY'].map((status) => ticket({ id: status, status, isRush: true }));
    expect(kitchenSummary(stats, tickets, now)).toMatchObject({ activeCount: 0, queueCount: {}, rushCount: 0, longestWait: null });
    expect(kitchenSummary(stats, [...tickets, ticket({ isRush: true })], now).rushCount).toBe(1);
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

describe('the order on the rail', () => {
  const at = (id, status, minute, isRush = false) => ticket({ id, status, isRush, sentAt: `2026-11-28T20:${minute}:00Z` });
  const ids = (list) => list.map((t) => t.id);

  it('puts rush tickets first in every working column, then the oldest', () => {
    const three = (status) => [at('new', status, '20'), at('old', status, '05'), at('rush', status, '25', true)];
    const cols = railColumns({ cooking: [...three('NEW'), ...three('PREPARING')], ready: three('READY') });
    for (const col of cols.slice(0, 3)) expect(ids(col.tickets)).toEqual(['rush', 'old', 'new']);
  });

  it('keeps PENDING and HELD tickets out of the working columns and lists them as waiting, rush first', () => {
    const live = [at('p', 'PENDING', '01'), at('h', 'HELD', '09', true), at('n', 'NEW', '02')];
    expect(railColumns({ cooking: live }).flatMap((c) => ids(c.tickets))).toEqual(['n']);
    expect(ids(waitingTickets(live))).toEqual(['h', 'p']);
    expect(waitingTickets(undefined)).toEqual([]);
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

describe('a ticket\'s age against its target', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const ago = (m) => new Date(now - m * 60_000).toISOString();

  it('takes the target from targetPrepMinutes, over target at or past it', () => {
    const t = (m, target) => ticketAge({ status: 'PREPARING', sentAt: ago(m), targetPrepMinutes: target }, now);
    expect(t(5, 20)).toMatchObject({ target: 20, over: false, tone: 'fresh' });
    expect(t(12, 20)).toMatchObject({ over: false, tone: 'cream' });
    expect(t(20, 20)).toMatchObject({ over: true, tone: 'amber' });
  });

  it('has no target, and no claim, when targetPrepMinutes is null or 0, never a zero', () => {
    for (const given of [null, 0, undefined, '']) {
      const age = ticketAge({ status: 'NEW', sentAt: ago(90), targetPrepMinutes: given }, now);
      expect(age.target).toBeNull();
      expect(age.over).toBe(false);
      expect(age.tone).toBe('fresh');
    }
  });

  it('reads an older server that sends only prepTimeMinutes', () => {
    expect(ticketAge({ status: 'NEW', sentAt: ago(30), prepTimeMinutes: 20 }, now)).toMatchObject({ target: 20, over: true });
  });

  it('counts the stage from kitchenStateSince, else from the stored stage time, else gives null', () => {
    expect(ticketAge({ status: 'PREPARING', sentAt: ago(30), startedAt: ago(10), kitchenStateSince: ago(7) }, now).stageMinutes).toBe(7);
    expect(ticketAge({ status: 'PREPARING', sentAt: ago(30), startedAt: ago(10) }, now).stageMinutes).toBe(10);
    expect(ticketAge({ status: 'READY', sentAt: ago(30), readyAt: ago(2) }, now).stageMinutes).toBe(2);
    expect(ticketAge({ status: 'PREPARING' }, now).stageMinutes).toBeNull();
    expect(ticketAge({ status: 'SERVED', sentAt: ago(30), servedAt: ago(5) }, now).stageMinutes).toBeNull();
  });

  it('steps the handed-over list up to the server\'s limit of 200', () => {
    expect(moreHandedOver(8)).toBe(24);
    expect(moreHandedOver(190)).toBe(200);
  });
});
