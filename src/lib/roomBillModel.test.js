// The room bill as the front desk reads it (GET .../hotel/stays/:id/bill,
// services/stayFolioService billView) and the bodies it sends back.
import { describe, expect, it } from 'vitest';
import {
  billStatus, cashReview, matchesCashReview, cashBody, chargeBody, isRoomBillOpen, lineSource, readRoomBill, tableTabLabel, tablesToCharge,
} from './roomBillModel';

const answer = (over = {}) => ({
  success: true,
  data: {
    reservationId: 'r1', status: 'OPEN', tabId: 'tab-1', label: 'Room 204', settled: false, enabled: true,
    host: { id: 1, username: 'ama' }, companions: [{ id: 2, username: 'kofi' }],
    items: [
      { id: 'a', name: 'Room 204 · 2 nights', quantity: 1, lineTotalGhs: '900.00', orderedBy: null, postedByHotel: true },
      { id: 'b', name: 'Jollof', quantity: 2, lineTotalGhs: '47.35', orderedBy: { id: 2, username: 'kofi' }, postedByHotel: false },
    ],
    totals: { subtotalGhs: '947.35', taxTotalGhs: '0.00', totalGhs: '947.35' },
    ...over,
  },
});

describe('readRoomBill', () => {
  it('reads the server bill, keeping its exact cedi strings', () => {
    const b = readRoomBill(answer());
    expect(b).toMatchObject({ status: 'OPEN', tabId: 'tab-1', label: 'Room 204', enabled: true, totalGhs: '947.35', totalsKnown: true });
    expect(b.lines.map((l) => l.lineTotalGhs)).toEqual(['900.00', '47.35']);
    expect(b.companions).toHaveLength(1);
  });

  it('shows no tax row for a zero tax', () => {
    expect(readRoomBill(answer()).taxGhs).toBeNull();
    expect(readRoomBill(answer({ totals: { subtotalGhs: '100.00', taxTotalGhs: '12.50', totalGhs: '112.50' } })).taxGhs).toBe('12.50');
  });

  it('an unknown total stays unknown, never 0', () => {
    const b = readRoomBill(answer({ totals: null, items: [{ id: 'x', name: 'Laundry', quantity: 1, lineTotalGhs: null }] }));
    expect(b.totalsKnown).toBe(false);
    expect(b.totalGhs).toBeNull();
    expect(b.lines[0].lineTotalGhs).toBeNull();
  });

  it('is null for an answer that is not a bill', () => {
    expect(readRoomBill(null)).toBeNull();
    expect(readRoomBill({ success: true })).toBeNull();
    expect(readRoomBill({ data: { items: [] } })).toBeNull();
  });
});

describe('labels', () => {
  it('names each status and who a line came from', () => {
    expect(billStatus('FINALIZED').label).toMatch(/Brought/);
    expect(billStatus('PAID').label).toBe('Paid in cash');
    expect(billStatus('WHATEVER').label).toBe('WHATEVER');
    expect(lineSource({ orderedBy: { username: 'kofi' } })).toBe('Room service · kofi');
    expect(lineSource({ orderedBy: null })).toBe('Posted by the hotel');
  });
});

describe('chargeBody', () => {
  it('sends an exact cedi string with two decimals', () => {
    expect(chargeBody({ name: ' Minibar ', amount: '25', quantity: '2' })).toEqual({ body: { name: 'Minibar', priceGhs: '25.00', quantity: 2 } });
    expect(chargeBody({ name: 'Laundry', amount: '25.5' }).body.priceGhs).toBe('25.50');
  });

  it('refuses no name, a zero or malformed amount, and a bad quantity', () => {
    expect(chargeBody({ name: '', amount: '5' }).error).toBeTruthy();
    expect(chargeBody({ name: 'x', amount: '0' }).error).toBeTruthy();
    expect(chargeBody({ name: 'x', amount: '0.00' }).error).toBeTruthy();
    expect(chargeBody({ name: 'x', amount: '2.345' }).error).toBeTruthy();
    expect(chargeBody({ name: 'x', amount: '-3' }).error).toBeTruthy();
    expect(chargeBody({ name: 'x', amount: '3', quantity: '0' }).error).toBeTruthy();
    expect(chargeBody({ name: 'x', amount: '3', quantity: '100' }).error).toBeTruthy();
  });
});

describe('tablesToCharge', () => {
  it('keeps only open cedi tables with lines that are not room bills', () => {
    const tabs = [
      { id: 'ok', status: 'OPEN', currency: 'GHS', tableId: 't', items: [{}] },
      { id: 'usdc', status: 'OPEN', currency: 'USDC', tableId: 't', items: [{}] },
      { id: 'room', status: 'OPEN', currency: 'GHS', tableId: 't', reservationId: 'r', items: [{}] },
      { id: 'brought', status: 'FINALIZED', currency: 'GHS', tableId: 't', items: [{}] },
      { id: 'empty', status: 'OPEN', currency: 'GHS', tableId: 't', items: [] },
      { id: 'noTable', status: 'OPEN', currency: 'GHS', items: [{}] },
    ];
    expect(tablesToCharge(tabs).map((t) => t.id)).toEqual(['ok']);
    expect(tablesToCharge(null)).toEqual([]);
    expect(tableTabLabel({ guestLabel: 'T3', customer: { username: 'ama' }, items: [{}] })).toBe('T3 · ama · 1 line');
  });
});

describe('cashBody', () => {
  it('takes at least the total, as a string, with the key', () => {
    expect(cashBody({ cash: '950', totalGhs: '947.35', key: 'k' })).toEqual({ body: { cashReceived: '950', idempotencyKey: 'k' } });
    expect(cashBody({ cash: '947.35', totalGhs: '947.35', key: 'k' }).body).toBeTruthy();
    expect(cashBody({ cash: '900', totalGhs: '947.35', key: 'k' }).error).toMatch(/less/);
    expect(cashBody({ cash: 'abc', totalGhs: '1', key: 'k' }).error).toBeTruthy();
  });
});

it('isRoomBillOpen reads the server code', () => {
  expect(isRoomBillOpen({ code: 'ROOM_BILL_OPEN' })).toBe(true);
  expect(isRoomBillOpen({ code: 'OTHER' })).toBe(false);
  expect(isRoomBillOpen(null)).toBe(false);
});

describe('cash review', () => {
  const stay = { id: 'r1', room: { id: '204' } };
  const bill = (patch = {}) => readRoomBill(answer({ reservationStatus: 'CHECKED_IN', room: stay.room, ...patch }));
  const review = cashReview(bill(), stay);
  it('binds a unique set of lines and the exact room and total', () => {
    expect(review).toEqual({ expectedRoomId: '204', expectedTabId: 'tab-1', expectedItemIds: ['a', 'b'], expectedTotalGhs: '947.35' });
    expect(matchesCashReview(review, bill({ items: answer().data.items.reverse() }), stay)).toBe(true);
    for (const patch of [
      { room: { id: '305' } }, { reservationId: 'other' }, { tabId: 'other' },
      { reservationStatus: 'CHECKED_OUT' }, { enabled: false }, { totals: null }, { totals: { totalGhs: '945' } },
      { items: [{ id: 'a' }, { id: 'a' }] }, { items: [null, ...answer().data.items] },
      { items: [{ id: 'a' }, { id: 'c' }] },
    ]) expect(matchesCashReview(review, bill(patch), stay)).toBe(false);
  });
});
