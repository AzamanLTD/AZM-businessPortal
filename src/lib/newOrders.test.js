import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FRESH_FOR, REMEMBERED, beginBoard, firstLook, forgetSeen, markSeen, newStoreOrders, newTickets, readSeen, seenKey, unseenOf, withSeen,
} from './newOrders';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const row = (id, minutesAgo) => ({ id, at: new Date(NOW - minutesAgo * 60_000).toISOString(), label: id });

beforeEach(() => { localStorage.clear(); forgetSeen(); });
afterEach(() => { localStorage.clear(); forgetSeen(); });

describe('which orders nobody here has looked at', () => {
  it('takes long-waiting orders as seen on a device that never showed the board, and rings the recent ones', () => {
    const rows = [row('old', FRESH_FOR / 60_000 + 1), row('recent', 3)];
    expect(unseenOf(rows, firstLook(rows, { now: NOW })).map((r) => r.id)).toEqual(['recent']);
  });

  it('keeps ringing an order after a reload until it is answered, and never after', () => {
    const key = seenKey('kitchen', 'b1');
    beginBoard(key, [row('a', 1)], { now: NOW });
    forgetSeen(); // a reload
    expect(unseenOf([row('a', 1)], readSeen(key)).map((r) => r.id)).toEqual(['a']);
    markSeen(key, ['a'], ['a']);
    forgetSeen();
    expect(unseenOf([row('a', 1)], readSeen(key))).toEqual([]);
  });

  it('finds an order placed hours ago while this device was off', () => {
    const key = seenKey('orders', 'b1');
    beginBoard(key, [], { now: NOW - 5 * 3_600_000 });
    expect(unseenOf([row('missed', 240)], readSeen(key)).map((r) => r.id)).toEqual(['missed']);
  });

  it('keeps each board and each business apart', () => {
    markSeen(seenKey('kitchen', 'b1'), ['a'], ['a']);
    expect(readSeen(seenKey('kitchen', 'b2'))).toBeNull();
    expect(readSeen(seenKey('orders', 'b1'))).toBeNull();
  });

  it('does not ring old orders that come into a shortened list later', () => {
    const rows = [row('b', 60), row('a', 90)];
    const record = firstLook(rows, { now: NOW, more: true });
    expect(unseenOf([row('older', 200)], record)).toEqual([]);
    expect(unseenOf([row('newer', 1)], record)).toHaveLength(1);
  });

  it('drops the oldest answers first, never one still on the board', () => {
    const many = Array.from({ length: REMEMBERED }, (_, i) => `x${i}`);
    const record = withSeen({ ids: ['still-here', ...many.slice(1)], since: null }, ['latest'], ['still-here', 'latest']);
    expect(record.ids).toHaveLength(REMEMBERED);
    expect(record.ids).toContain('still-here');
    expect(record.ids).toContain('latest');
    expect(record.ids).not.toContain('x1');
  });

  it('starts again when what was kept is not readable', () => {
    localStorage.setItem(seenKey('orders', 'b1'), '{broken');
    expect(readSeen(seenKey('orders', 'b1'))).toBeNull();
  });
});

describe('what each board calls new', () => {
  it('is a ticket nobody has started, not one waiting for a waiter or on hold', () => {
    const tickets = ['NEW', 'PENDING', 'HELD', 'PREPARING', 'READY'].map((status, i) => ({ id: status, status, ticketNumber: i + 1, tableNumber: 'Table 4' }));
    expect(newTickets(tickets).map((r) => [r.id, r.label])).toEqual([['NEW', 'Ticket 1, Table 4']]);
  });

  it('is a store order that is paid or paid at the store, and that nobody has accepted', () => {
    const shop = [
      { id: 'at-store', orderRef: 'O-1', payment: 'AT_STORE', stage: null, fulfilment: 'PICKUP' },
      { id: 'unpaid', payment: 'WAITING', stage: null },
      { id: 'accepted', payment: 'PAID', stage: 'ACCEPTED' },
      { id: 'both', orderRef: 'O-2', payment: 'PAID', stage: null, fulfilment: 'DELIVERY' },
    ];
    const paid = [
      { id: 'both', status: 'PAID', orderRef: 'O-2' },
      { id: 'accepted', status: 'PAID' },
      { id: 'packed-elsewhere', status: 'PAID', shopStage: 'PACKED' },
      { id: 'service', status: 'PAID', orderRef: 'O-3' },
      { id: 'delivered', status: 'DELIVERED' },
    ];
    expect(newStoreOrders(shop, paid).map((r) => r.label)).toEqual(['O-1, pickup', 'O-2, delivery', 'O-3']);
  });
});
