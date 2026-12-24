// src/lib/transitReservations.js
// Seats reserved in the app and paid to the operator directly, as the server serves them
// (AZM-backend services/transitReservationService.js, routes/businessOSRoutes.js).
//
//   GET  /api/business-os/transit/reservations?tripId=   any of RESERVATION_VIEW. The reservations nobody has
//        confirmed yet, soonest release first, 200 at most: { reservations: [{ id, bookingRef, status, payment,
//        trip, seats, passenger, customerNote, amountGhs, heldUntil, overdue }] }
//   POST /api/business-os/transit/reservations/:id/confirm   any of RESERVATION_CONFIRM. { paid: true, method } or
//        { paid: false }: the seats are kept. One kept without payment is recorded as paid by calling again.
//        Repeating a call changes nothing, so it is safe after a request that got no answer.
//   PATCH /api/transit/bookings/:id/status { status: 'CANCELLED' }   releases the seats. The business's owner only.
//
// "Paid" is what a person at the operator recorded; it is never an Azaman payment. A server without these
// routes answers 404 and the portal shows no reservations at all.

import { request } from './apiCore';
import { fmtGhs } from './cedi';
import { sumKnown } from './transitView';

const seg = (v) => encodeURIComponent(String(v));

export const RESERVATION_VIEW = ['transit.counter.sell', 'transit.trips.manage', 'transit.manifests.view'];
export const RESERVATION_CONFIRM = ['transit.counter.sell', 'transit.trips.manage'];
export const RESERVATION_CAP = 200;

/** How the operator was paid, as the server takes it. */
export const PAID_METHODS = [
  { value: 'CASH', label: 'Cash' },
  { value: 'MOMO', label: 'Mobile money' },
  { value: 'BANK', label: 'Bank transfer' },
  { value: 'CARD', label: 'Card' },
  { value: 'OTHER', label: 'Another way' },
];

export const reservationsApi = {
  list: (tripId) => request(`/api/business-os/transit/reservations${tripId ? `?tripId=${seg(tripId)}` : ''}`),
  confirm: (id, body) => request(`/api/business-os/transit/reservations/${seg(id)}/confirm`, { method: 'POST', body: JSON.stringify(body) }),
  release: (id) => request(`/api/transit/bookings/${seg(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'CANCELLED' }) }),
};

/** Whether the server's answer says THIS booking was kept, and recorded as paid when it was meant to be. */
export function confirmsReservation(answer, { id, paid }) {
  return answer?.success === true && answer.booking?.id === id && answer.booking.status === 'CONFIRMED'
    && (!paid || answer.payment === 'PAID_DIRECT');
}

/** Whether the server's answer says THIS booking was released. */
export const confirmsRelease = (answer, { id }) => answer?.success === true && answer.booking?.id === id && answer.booking.status === 'CANCELLED';

/** A moment as people say it: "14:30" today, "Thu 25 Dec, 14:30" on another day, null when there is none. */
export function momentText(iso, now = Date.now()) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return time;
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')}, ${time}`;
}

/** How long the seats are kept, in words. `over` is true once that time has passed. */
export function holdText(r, now = Date.now()) {
  const at = momentText(r?.heldUntil, now);
  if (!at) return { text: 'Hold time unknown', over: false };
  const over = r.overdue === true || new Date(r.heldUntil).getTime() <= now;
  return { text: over ? `Hold ended ${at}` : `Held until ${at}`, over };
}

/** Who reserved: their name, else the first name on a seat, else "Passenger". */
export const reservedBy = (r) => r?.passenger?.name || r?.passenger?.displayName || r?.passenger?.username
  || (r?.seats || []).find((s) => s.passengerName)?.passengerName || 'Passenger';

export const seatsText = (r) => (r?.seats || []).map((s) => s.seatId).join(', ') || '—';

/** What the listed reservations still owe the operator: a dash when any amount is unknown. */
export function toCollectText(list) {
  const total = sumKnown(list, (r) => r.amountGhs);
  if (total === null) return '—';
  return `${list.length >= RESERVATION_CAP ? 'At least ' : ''}${fmtGhs(total)}`;
}

/** The reservations that match what was typed: a name, a reference or an AZM-ID. */
export function matchReservations(list, text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((r) => [reservedBy(r), r.bookingRef, r.passenger?.azamanId, ...(r.seats || []).map((s) => s.passengerName)]
    .some((v) => String(v || '').toLowerCase().includes(q)));
}

/**
 * Whether a manifest row is a seat kept without payment, whose payment can still be recorded. Only a server
 * that records direct payments sends `heldUntil` with every row; an older one is never asked to.
 */
export const owesOperator = (p) => Boolean(p) && 'heldUntil' in p && p.payment === 'UNPAID' && p.status === 'CONFIRMED' && p.channel !== 'COUNTER';
