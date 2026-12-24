import { describe, expect, it } from 'vitest';
import {
  confirmsRelease, confirmsReservation, holdText, matchReservations, momentText, owesOperator, reservedBy, toCollectText,
} from './transitReservations';

const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min);
const NOW = at(2026, 12, 24, 9, 0).getTime();

describe('when the seats are kept until', () => {
  it('says the time today and the date on another day', () => {
    expect(momentText(at(2026, 12, 24, 14, 30).toISOString(), NOW)).toBe('14:30');
    expect(momentText(at(2026, 12, 25, 14, 30).toISOString(), NOW)).toBe('Fri 25 Dec, 14:30');
    expect(momentText(null, NOW)).toBeNull();
    expect(momentText('soon', NOW)).toBeNull();
  });
  it('says a hold that has ended has ended, by the server or by the clock, and never guesses a missing time', () => {
    const later = at(2026, 12, 24, 14, 30).toISOString();
    expect(holdText({ heldUntil: later }, NOW)).toEqual({ text: 'Held until 14:30', over: false });
    expect(holdText({ heldUntil: later, overdue: true }, NOW)).toEqual({ text: 'Hold ended 14:30', over: true });
    expect(holdText({ heldUntil: at(2026, 12, 24, 8, 0).toISOString(), overdue: false }, NOW).over).toBe(true);
    expect(holdText({ heldUntil: null }, NOW)).toEqual({ text: 'Hold time unknown', over: false });
  });
});

describe('what is owed', () => {
  it('adds the cedi amounts, and is a dash when one is unknown', () => {
    expect(toCollectText([{ amountGhs: '300.00' }, { amountGhs: '45.50' }])).toBe('GH₵ 345.50');
    expect(toCollectText([{ amountGhs: '300.00' }, { amountGhs: null }])).toBe('—');
  });
  it('a payment is recorded from the manifest only for a seat kept unpaid, on a server that records it', () => {
    const row = { payment: 'UNPAID', status: 'CONFIRMED', channel: 'APP', heldUntil: null };
    expect(owesOperator(row)).toBe(true);
    const { heldUntil, ...older } = row;
    expect(heldUntil).toBeNull();
    expect(owesOperator(older)).toBe(false);
    expect(owesOperator({ ...row, status: 'IN_PROGRESS' })).toBe(false); // the server refuses it once boarded
    expect(owesOperator({ ...row, payment: 'PAID_DIRECT' })).toBe(false);
    expect(owesOperator({ ...row, channel: 'COUNTER' })).toBe(false);
  });
});

describe('the server\'s answer', () => {
  const booking = { id: 'b1', status: 'CONFIRMED' };
  it('counts only when it names this booking, confirmed, and paid when paid was sent', () => {
    expect(confirmsReservation({ success: true, booking, payment: 'PAID_DIRECT' }, { id: 'b1', paid: true })).toBe(true);
    expect(confirmsReservation({ success: true, booking, payment: 'UNPAID' }, { id: 'b1', paid: true })).toBe(false);
    expect(confirmsReservation({ success: true, booking, payment: 'UNPAID' }, { id: 'b1', paid: false })).toBe(true);
    expect(confirmsReservation({ success: true, booking, payment: 'UNPAID' }, { id: 'b2', paid: false })).toBe(false);
    expect(confirmsReservation(undefined, { id: 'b1', paid: false })).toBe(false);
  });
  it('a release counts only when this booking is cancelled', () => {
    expect(confirmsRelease({ success: true, booking: { id: 'b1', status: 'CANCELLED' } }, { id: 'b1' })).toBe(true);
    expect(confirmsRelease({ success: true, booking }, { id: 'b1' })).toBe(false);
  });
});

it('finds a reservation by name, companion, reference or AZM-ID', () => {
  const list = [
    { bookingRef: 'TRN-AAA', passenger: { name: 'Ama Serwaa', azamanId: 'AZM-000000001' }, seats: [{ seatId: '1A', passengerName: 'Kojo' }] },
    { bookingRef: 'TRN-BBB', passenger: null, seats: [{ seatId: '2A', passengerName: 'Yaw' }] },
  ];
  expect(reservedBy(list[1])).toBe('Yaw');
  expect(reservedBy({ seats: [] })).toBe('Passenger');
  for (const text of ['ama', 'kojo', 'trn-aaa', '000000001']) expect(matchReservations(list, text)).toEqual([list[0]]);
  expect(matchReservations(list, ' ')).toEqual(list);
});
