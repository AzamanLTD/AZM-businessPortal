// src/lib/transitCounterModel.js
// The station counter, read from what the server sends (see transitCounterApi.js).
// Pure functions: no requests, no React.
//
// Money is in cedis and counted in pesewas (whole numbers), so 3 x GH₵ 12.10
// is GH₵ 36.30 and never 36.300000000000004. A fare the server did not send is
// unknown: a seat with no fare cannot be sold and a total with it is unknown.

/** The text "12.50" (or 12.5) as pesewas, or null when it is not a cedi amount. */
export function toPesewas(v) {
  if (v === null || v === undefined || v === '') return null;
  const t = String(v).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** Pesewas as the server takes a cedi amount: "36.30". */
export const pesewasText = (p) => `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;

/** Today (or `d`) as the counter's day key, YYYY-MM-DD in the browser's own day. */
export function dayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A seat a counter agent may pick: free, or held by this agent already. */
export const isPickable = (seat) => Boolean(seat) && (seat.status === 'AVAILABLE' || seat.heldByYou === true) && toPesewas(seat.fareGhs) !== null;

/** The total of the chosen seats in pesewas, or null when any chosen seat has no known fare. */
export function totalPesewas(seats, chosen) {
  const byId = new Map((seats || []).map((s) => [s.seatId, s]));
  let total = 0;
  for (const seatId of chosen) {
    const p = toPesewas(byId.get(seatId)?.fareGhs);
    if (p === null) return null;
    total += p;
  }
  return total;
}

/** Take a copy of the offer when the clerk asks to collect cash. Only fields
 * from this copy can be sent on confirmation. The display and seat details
 * also catch local changes that leave the trip ID and total unchanged. */
export function cashReview({ trip, picked, seatById, total, buyer, smsReady }) {
  if (trip?.sellable !== true || !picked.length || total === null) return null;
  const departure = trip.departureAt;
  const vehicle = trip.vehicle?.id;
  const knownTime = typeof departure === 'string' && Number.isFinite(Date.parse(departure))
    && new Date(departure).toISOString() === departure;
  const knownVehicle = typeof vehicle === 'string' && vehicle.length > 0 && vehicle.trim() === vehicle;
  const seats = picked.map((id) => seatById.get(id));
  // Some earlier seat maps omit coordinates. A partial list would imply
  // every chosen seat had been checked, so guard the entire list or omit it.
  const mapped = seats.every((seat) => Number.isInteger(seat.row) && Number.isInteger(seat.col));
  return {
    body: {
      tripId: trip.id,
      seatIds: [...picked],
      buyerName: buyer.name.trim(),
      ...(buyer.phone.trim() ? { buyerPhone: buyer.phone.trim() } : {}),
      ...(smsReady && buyer.sms ? { sendSms: true } : {}),
      expectedTotalGhs: pesewasText(total),
      ...(knownTime ? { expectedDepartureAt: departure } : {}),
      ...(knownVehicle ? { expectedVehicleId: vehicle } : {}),
      ...(mapped ? { expectedSeats: seats.map((seat) => ({
        seatId: seat.seatId, row: seat.row, col: seat.col, fareGhs: pesewasText(toPesewas(seat.fareGhs)),
      })) } : {}),
    },
    routeName: trip.routeName,
    origin: trip.origin,
    destination: trip.destination,
    departureAt: departure,
    plate: trip.vehicle?.licensePlate,
    seats: seats.map((seat) => [seat.row, seat.col, seat.type, seat.tier, toPesewas(seat.fareGhs)]),
  };
}

/** The trips that match what the agent typed: route, from, to, or the coach's plate. */
export function matchTrips(trips, text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return trips;
  return trips.filter((t) => [t.routeName, t.origin, t.destination, t.vehicle?.licensePlate]
    .some((v) => String(v || '').toLowerCase().includes(q)));
}

/**
 * A counter ticket's QR text, as the server writes it: AZT1.<bookingRef>.<code>.
 * Tickets sold before 25 December 2026 carry a short TRN number.
 */
export function parseTicketQr(value) {
  const v = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const m = /^AZT1\.(AZM-\d{8}-\d{9}|TRN-[0-9A-F]{8})\.([A-Z0-9]{6})$/.exec(v);
  return m ? { bookingRef: m[1], code: m[2] } : null;
}

/**
 * The ticket the server sent, read for showing. The QR is drawn only when the
 * sale is CONFIRMED and the QR the server issued names this ticket's own
 * reference and code (as the app does): the portal never makes one up.
 * Returns null when the answer is not a ticket.
 */
export function readTicket(t) {
  if (!t || typeof t !== 'object' || !t.bookingId || !t.bookingRef) return null;
  const read = parseTicketQr(t.qr);
  const qrOk = t.status === 'CONFIRMED' && read !== null && read.bookingRef === t.bookingRef && read.code === t.code;
  return {
    bookingId: String(t.bookingId),
    bookingRef: String(t.bookingRef),
    code: t.code || null,
    qr: qrOk ? String(t.qr).trim() : null,
    businessName: t.businessName || null,
    routeName: t.routeName || null,
    origin: t.origin || null,
    destination: t.destination || null,
    departureAt: t.departureAt || null,
    seats: Array.isArray(t.seats) ? t.seats.map((s) => ({ seatId: String(s.seatId), passengerName: s.passengerName || null })) : [],
    buyerName: t.buyerName || null,
    totalGhs: toPesewas(t.totalGhs) === null ? null : t.totalGhs,
    paidBy: t.paidBy || null,
    soldAt: t.soldAt || null,
    status: t.status || null,
  };
}

// What the SMS answer means, in words. NOT_ASKED says nothing.
const SMS_WORDS = {
  QUEUED: 'The ticket is queued to go by SMS.',
  OFF: 'Tickets by SMS are switched off for the counter.',
  NOT_CONNECTED: 'This business has no SMS channel connected, so no SMS was sent.',
  NO_PHONE: 'No phone number was given, so no SMS was sent.',
  FAILED: 'The SMS could not be queued. The ticket stands; print it or try again.',
};
export const smsText = (sms) => (sms && SMS_WORDS[sms.status]) || null;

/**
 * How a failed sale request ended. 'refused': the server answered and did not
 * sell (a 4xx). 'unknown': no answer, or a server fault after which the sale
 * may have been committed; the seats must be checked before selling again.
 */
export function saleOutcome(err) {
  const s = err?.statusCode;
  if (Number.isInteger(s) && s >= 400 && s < 500) return 'refused';
  return 'unknown';
}

// Refusals after which the seat map is out of date and is read again.
export const STALE_SEAT_CODES = ['SEATS_TAKEN', 'PRICE_CHANGED', 'SEAT_MAP_CHANGED', 'TRIP_CHANGED', 'TRIP_UNAVAILABLE', 'TRIP_CLOSED', 'TRIP_DEPARTED', 'BAD_SEATS', 'SEATS_HELD'];

/** The counter sales on a trip's passenger list (manifest.passengers), newest reference first. */
export function counterSales(manifest) {
  const list = Array.isArray(manifest?.passengers) ? manifest.passengers : [];
  return list.filter((p) => p && p.channel === 'COUNTER');
}

/**
 * The confirmed counter sale on this trip with exactly these seats and this
 * buyer (the app's check after a sale that got no answer), or null.
 */
export function findSale(manifest, { seats, buyerName }) {
  const want = [...seats].sort().join(',');
  const name = String(buyerName || '').trim();
  return counterSales(manifest).find((p) => p.status === 'CONFIRMED'
    && String(p.buyerName || '').trim() === name
    && (p.seats || []).map((s) => String(s.seatId)).sort().join(',') === want) || null;
}

/** The seat grid's width: the widest column the server placed a cell in. */
export const gridCols = (seats) => (seats || []).reduce((m, s) => Math.max(m, Number(s.col) || 0), 0);
