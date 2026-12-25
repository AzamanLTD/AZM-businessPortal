// src/lib/transitManifestModel.js
// What the Live Manifests page shows, from the backend's transit manifest
// (GET /api/business-os/transit/manifests/:tripId → transitBoardingService
// buildTripManifest): { trip, policy, boardingWindow, counts, passengers, seats }.
// Pure functions, so the numbers are tested apart from the page.

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The headline numbers for a manifest. */
export function manifestSummary(manifest) {
  const counts = (manifest && manifest.counts) || {};
  const booked = num(counts.booked);
  const boarded = num(counts.boarded);
  const passengers = (manifest && Array.isArray(manifest.passengers)) ? manifest.passengers : [];
  // Fares paid in Azaman and still held until the trip is done, in cedis as
  // the server states each (amountGhs). null when there is no manifest, or when
  // a held fare has no cedi amount: an unknown total is never a smaller one.
  const held = passengers.filter((p) => p.payment === 'HELD');
  const heldKnown = !!manifest && held.every((p) => p.amountGhs != null && p.amountGhs !== '' && Number.isFinite(Number(p.amountGhs)));
  const heldGhs = heldKnown ? held.reduce((sum, p) => sum + Number(p.amountGhs), 0) : null;
  return {
    booked,
    boarded,
    waiting: num(counts.waiting),
    noShow: num(counts.noShow),
    progressPct: booked > 0 ? Math.round((boarded / booked) * 100) : 0,
    heldGhs,
  };
}

/**
 * A passenger's name for the list: display name, then username, then the name a
 * counter ticket was sold to (its buyer has no account), then the seat name.
 */
export function passengerName(p) {
  const card = (p && p.passenger) || {};
  const seatName = p && Array.isArray(p.seats) ? (p.seats.find((s) => s.passengerName) || {}).passengerName : null;
  return card.displayName || card.username || (p && p.buyerName) || seatName || 'Passenger';
}

const STATUS_LABEL = {
  CONFIRMED: 'Waiting',
  IN_PROGRESS: 'Boarded',
  COMPLETED: 'Completed',
  NO_SHOW: 'No-show',
};
export const bookingStatusLabel = (status) => STATUS_LABEL[status] || status || '—';

/** The six-character code on a counter ticket as the server reads it, or null when what was typed is not one. */
export function ticketCode(text) {
  const code = String(text ?? '').replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : null;
}

export const isBoarded = (p) => Boolean(p) && (p.status === 'IN_PROGRESS' || p.status === 'COMPLETED');

/** Whether the server's answer says THIS booking, on THIS trip, was boarded by its ticket. */
export function confirmsTicketBoarding(answer, { id, bookingRef, tripId }) {
  const b = answer?.booking;
  return answer?.success === true && answer.method === 'COUNTER_TICKET' && Boolean(b)
    && b.id === id && b.bookingRef === bookingRef && b.tripId === tripId && b.status === 'IN_PROGRESS';
}

/**
 * Trips worth a manifest: departing from a day ago onward, soonest first.
 * The trips endpoint returns the latest 100, newest first.
 */
export function manifestTrips(trips, now = Date.now()) {
  const list = Array.isArray(trips) ? trips : [];
  const from = now - 24 * 3600 * 1000;
  return list
    .filter((t) => t && t.departureAt && new Date(t.departureAt).getTime() >= from)
    .sort((a, b) => new Date(a.departureAt) - new Date(b.departureAt));
}

/** Cargo amounts arrive as decimal strings. */
export function cargoTotals(parcels) {
  const list = Array.isArray(parcels) ? parcels : [];
  const unpriced = list.filter((p) => p.priceGhs === null || p.priceGhs === undefined || !Number.isFinite(Number(p.priceGhs))).length;
  return {
    weightKg: list.reduce((s, p) => s + num(p.weightKg), 0),
    // A total with a hole in it is not a total: null until every parcel has a price.
    valueGhs: unpriced ? null : (list.reduce((s, p) => s + Math.round(Number(p.priceGhs) * 100), 0) / 100).toFixed(2),
    unpriced,
  };
}

export const toNumber = num;
