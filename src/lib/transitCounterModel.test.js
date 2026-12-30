import { describe, expect, it } from 'vitest';
import {
  cashReview, counterSales, findSale, gridCols, isPickable, matchTrips, parseTicketQr, pesewasText, readTicket, saleOutcome, smsText, toPesewas, totalPesewas,
} from './transitCounterModel';

describe('cash approval details', () => {
  it('copies each picked seat in order with its exact fare and omits the whole list when a seat has no coordinates', () => {
    const first = { seatId: '1A', row: 1, col: 1, fareGhs: 30 };
    const second = { seatId: '2D', row: 2, col: 4, fareGhs: '30.5' };
    const review = () => cashReview({
      trip: { sellable: true, id: 'trip' },
      seatById: new Map([['1A', first], ['2D', second]]), picked: ['2D', '1A'], total: 6050,
      buyer: { name: 'Ama', phone: '', sms: false }, smsReady: false,
    });
    const approved = review();
    second.col = null;
    expect(approved.body.expectedSeats).toEqual([
      { seatId: '2D', row: 2, col: 4, fareGhs: '30.50' },
      { seatId: '1A', row: 1, col: 1, fareGhs: '30.00' },
    ]);
    expect(review().body).not.toHaveProperty('expectedSeats');
    second.col = '4';
    expect(review().body).not.toHaveProperty('expectedSeats');
  });
  it('sends only verified UTC times and exact vehicle IDs, never the plate or a guessed departure', () => {
    const review = (departureAt, id) => cashReview({
      trip: { sellable: true, id: 't', departureAt, vehicle: { id, licensePlate: 'GR-1-20' } },
      seatById: new Map([['1A', { fareGhs: '12.00' }]]), picked: ['1A'], total: 1200,
      buyer: { name: 'Ama', phone: '', sms: false }, smsReady: false,
    }).body;
    const time = '2030-01-15T08:00:00.375Z';
    expect(review(time, 'Coach-B')).toMatchObject({ expectedDepartureAt: time, expectedVehicleId: 'Coach-B' });
    for (const [date, id] of [[null, undefined], ['tomorrow', 42], ['2030-02-31T12:00:00.000Z', '  '], ['2030-01-15', ' id ']]) {
      expect(review(date, id)).toEqual({ tripId: 't', seatIds: ['1A'], buyerName: 'Ama', expectedTotalGhs: '12.00' });
    }
  });
});

describe('cedi amounts in pesewas', () => {
  it('reads the server\'s fare text exactly, and nothing else', () => {
    expect(toPesewas('12.10')).toBe(1210);
    expect(toPesewas('12.5')).toBe(1250);
    expect(toPesewas(30)).toBe(3000);
    expect(toPesewas(null)).toBeNull();
    expect(toPesewas('')).toBeNull();
    expect(toPesewas('-1')).toBeNull();
    expect(toPesewas('1.234')).toBeNull();
  });
  it('adds three GH₵ 12.10 seats to exactly 36.30', () => {
    const seats = ['1A', '1B', '1C'].map((seatId) => ({ seatId, fareGhs: '12.10' }));
    expect(pesewasText(totalPesewas(seats, ['1A', '1B', '1C']))).toBe('36.30');
  });
  it('has no total when a chosen seat has no fare (never 0)', () => {
    expect(totalPesewas([{ seatId: '1A', fareGhs: '10.00' }, { seatId: '1B' }], ['1A', '1B'])).toBeNull();
  });
});

describe('seats and trips', () => {
  it('lets the agent pick a free seat with a fare, or their own held seat', () => {
    expect(isPickable({ status: 'AVAILABLE', fareGhs: '5.00' })).toBe(true);
    expect(isPickable({ status: 'HELD', heldByYou: true, fareGhs: '5.00' })).toBe(true);
    expect(isPickable({ status: 'HELD', fareGhs: '5.00' })).toBe(false);
    expect(isPickable({ status: 'OCCUPIED', fareGhs: '5.00' })).toBe(false);
    expect(isPickable({ status: 'AVAILABLE' })).toBe(false);
  });
  it('finds a departure by route, place or plate', () => {
    const trips = [{ id: 1, routeName: 'Express', origin: 'Accra', destination: 'Kumasi', vehicle: { licensePlate: 'GR-1' } }, { id: 2, origin: 'Tema', destination: 'Ho' }];
    expect(matchTrips(trips, 'kum').map((t) => t.id)).toEqual([1]);
    expect(matchTrips(trips, 'gr-1').map((t) => t.id)).toEqual([1]);
    expect(matchTrips(trips, ' ')).toHaveLength(2);
  });
  it('takes the grid width from the cells', () => {
    expect(gridCols([{ col: 1 }, { col: 4 }, { col: 2 }])).toBe(4);
  });
});

describe('the ticket', () => {
  const sold = { bookingId: 'b1', bookingRef: 'TRN-1A2B3C4D', code: 'ABC234', qr: 'AZT1.TRN-1A2B3C4D.ABC234', status: 'CONFIRMED', seats: [{ seatId: '1A' }], totalGhs: '30.00', paidBy: 'CASH' };
  it('reads the QR the server wrote', () => {
    expect(parseTicketQr('AZT1.AZM-20261225-123456789.ABC234')).toEqual({ bookingRef: 'AZM-20261225-123456789', code: 'ABC234' });
    expect(parseTicketQr('AZT1.AZM-2026-1.ABC234')).toBeNull();
    expect(parseTicketQr('azt1.TRN-1A2B3C4D.abc234')).toEqual({ bookingRef: 'TRN-1A2B3C4D', code: 'ABC234' });
    expect(parseTicketQr('nonsense')).toBeNull();
  });
  it('draws the QR only for a confirmed ticket whose QR names its own reference and code', () => {
    expect(readTicket(sold).qr).toBe('AZT1.TRN-1A2B3C4D.ABC234');
    expect(readTicket({ ...sold, code: 'ZZZ999' }).qr).toBeNull();
    expect(readTicket({ ...sold, status: 'CANCELLED' }).qr).toBeNull();
    expect(readTicket({ ...sold, qr: null }).qr).toBeNull();
  });
  it('is no ticket without its booking and reference', () => {
    expect(readTicket({ bookingRef: 'TRN-1' })).toBeNull();
    expect(readTicket(null)).toBeNull();
  });
  it('keeps an unknown total unknown', () => {
    expect(readTicket({ ...sold, totalGhs: null }).totalGhs).toBeNull();
  });
  it('says what happened to the SMS, and nothing when none was asked for', () => {
    expect(smsText({ status: 'QUEUED' })).toMatch(/queued/);
    expect(smsText({ status: 'NOT_ASKED' })).toBeNull();
  });
});

describe('a sale with no answer', () => {
  it('is refused only when the server answered with a 4xx', () => {
    expect(saleOutcome({ statusCode: 409 })).toBe('refused');
    expect(saleOutcome({ statusCode: 502 })).toBe('unknown');
    expect(saleOutcome(new TypeError('Failed to fetch'))).toBe('unknown');
  });
  it('is found on the passenger list by its seats and buyer', () => {
    const manifest = { passengers: [
      { id: 'app', channel: 'APP', status: 'CONFIRMED', seats: [{ seatId: '1A' }, { seatId: '2A' }] },
      { id: 'other', channel: 'COUNTER', status: 'CONFIRMED', buyerName: 'Kofi', seats: [{ seatId: '1A' }, { seatId: '2A' }] },
      { id: 'mine', channel: 'COUNTER', status: 'CONFIRMED', buyerName: 'Ama', seats: [{ seatId: '2A' }, { seatId: '1A' }] },
    ] };
    expect(counterSales(manifest).map((p) => p.id)).toEqual(['other', 'mine']);
    expect(findSale(manifest, { seats: ['1A', '2A'], buyerName: 'Ama' })?.id).toBe('mine');
    expect(findSale(manifest, { seats: ['1A'], buyerName: 'Ama' })).toBeNull();
  });
});
