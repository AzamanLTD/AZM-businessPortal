import { describe, expect, it } from 'vitest';
import {
  manifestSummary, passengerName, bookingStatusLabel, manifestTrips, cargoTotals, confirmsTicketBoarding, isBoarded, ticketCode,
} from './transitManifestModel';

describe('manifestSummary', () => {
  it('reads the backend counts and the fares still held', () => {
    const s = manifestSummary({
      counts: { booked: 4, boarded: 1, waiting: 3, noShow: 0 },
      passengers: [
        { payment: 'HELD', amountGhs: '125.00', amountUsdc: 12.5 },
        { payment: 'HELD', amountGhs: '75.50', amountUsdc: '7.5' },
        { payment: 'PAID_OUT', amountGhs: '100.00', amountUsdc: 10 },
        { payment: 'UNPAID', amountGhs: '100.00', amountUsdc: 10 },
        { payment: 'CASH', amountGhs: '60.00', amountUsdc: 0 },
      ],
    });
    expect(s).toEqual({ booked: 4, boarded: 1, waiting: 3, noShow: 0, progressPct: 25, heldGhs: 200.5 });
  });

  it('is not a total when a held fare has no cedi amount: unknown, never a smaller sum or 0', () => {
    const s = manifestSummary({
      counts: { booked: 2, boarded: 0, waiting: 2, noShow: 0 },
      passengers: [{ payment: 'HELD', amountGhs: '125.00' }, { payment: 'HELD', amountGhs: null, amountUsdc: 7.5 }],
    });
    expect(s.heldGhs).toBeNull();
    // Nothing held is a real nothing.
    expect(manifestSummary({ counts: {}, passengers: [{ payment: 'PAID_OUT', amountGhs: null }] }).heldGhs).toBe(0);
  });

  it('has no held total for a missing manifest, and counts of zero', () => {
    expect(manifestSummary(null)).toEqual({ booked: 0, boarded: 0, waiting: 0, noShow: 0, progressPct: 0, heldGhs: null });
  });
});

describe('passengerName', () => {
  it('prefers the display name, then username, then the name on the seat', () => {
    expect(passengerName({ passenger: { displayName: 'Ama Owusu', username: 'ama' } })).toBe('Ama Owusu');
    expect(passengerName({ passenger: { username: 'ama' } })).toBe('ama');
    expect(passengerName({ passenger: null, seats: [{ seatId: '1A', passengerName: 'Kofi' }] })).toBe('Kofi');
    expect(passengerName({})).toBe('Passenger');
  });

  it('names a counter ticket by its buyer, who has no account', () => {
    expect(passengerName({ passenger: null, buyerName: 'Efua Sarpong', seats: [{ seatId: '1A', passengerName: 'Kofi' }] })).toBe('Efua Sarpong');
    expect(passengerName({ passenger: null, buyerName: null, seats: [{ seatId: '1A', passengerName: 'Kofi' }] })).toBe('Kofi');
    expect(passengerName({ passenger: { username: 'ama' }, buyerName: null })).toBe('ama');
  });
});

describe('boarding a counter ticket', () => {
  it('reads a code as it is typed or said, and refuses what is not one', () => {
    expect(ticketCode(' abc 234 ')).toBe('ABC234');
    for (const bad of ['', null, undefined, 'ABC23', 'ABC2345', 'ABC-23', 'TRN-0A1B2C3D']) expect(ticketCode(bad)).toBeNull();
  });

  it('is confirmed only by an answer about the same booking on the same trip', () => {
    const row = { id: 'b1', bookingRef: 'TRN-0A1B2C3D', tripId: 't1' };
    const booking = { ...row, status: 'IN_PROGRESS' };
    const answer = { success: true, method: 'COUNTER_TICKET', booking };
    expect(confirmsTicketBoarding(answer, row)).toBe(true);
    for (const wrong of [
      null, {}, { success: true }, { ...answer, success: false }, { ...answer, method: 'ID_CHECK' },
      ...[{ id: 'b2' }, { bookingRef: 'TRN-FFFFFFFF' }, { tripId: 't2' }, { status: 'CONFIRMED' }].map((x) => ({ ...answer, booking: { ...booking, ...x } })),
    ]) expect(confirmsTicketBoarding(wrong, row)).toBe(false);
  });

  it('counts a passenger as boarded while travelling and after', () => {
    expect(['CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'].map((status) => isBoarded({ status }))).toEqual([false, true, true, false]);
    expect(isBoarded(undefined)).toBe(false);
  });
});

it('labels booking states for staff', () => {
  expect(bookingStatusLabel('CONFIRMED')).toBe('Waiting');
  expect(bookingStatusLabel('IN_PROGRESS')).toBe('Boarded');
  expect(bookingStatusLabel('NO_SHOW')).toBe('No-show');
});

it('lists trips from a day ago onward, soonest first', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  const trips = [
    { id: 'late', departureAt: '2026-11-30T08:00:00Z' },
    { id: 'old', departureAt: '2026-11-20T08:00:00Z' },
    { id: 'soon', departureAt: '2026-11-28T15:00:00Z' },
    { id: 'today-early', departureAt: '2026-11-28T06:00:00Z' },
  ];
  expect(manifestTrips(trips, now).map((t) => t.id)).toEqual(['today-early', 'soon', 'late']);
});

it('adds cargo amounts sent as decimal strings', () => {
  expect(cargoTotals([{ weightKg: '2.5', priceUsdc: '3.00' }, { weightKg: 1, priceUsdc: null }])).toEqual({ weightKg: 3.5, valueGhs: null, unpriced: 2 });
  // The value is told only once every parcel has a price in cedis; 0 is a price.
  expect(cargoTotals([{ weightKg: 1, priceGhs: '45.10' }, { weightKg: 1, priceGhs: '0' }, { weightKg: 1, priceGhs: '0.20' }])).toEqual({ weightKg: 3, valueGhs: '45.30', unpriced: 0 });
  expect(cargoTotals([{ weightKg: 1, priceGhs: '45.10' }, { weightKg: 1, priceGhs: null }]).valueGhs).toBeNull();
});
