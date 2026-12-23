/**
 * The Ride twin's facts, kept free of React and three.js.
 *
 * What the server sends (GET /api/marketplace/business/trips, the same answer
 * the Trips page and the Home departures read, under the query key
 * ['transit-trips']): a list of trips, each with routeName, origin,
 * destination, departureAt, status (a free string), vehicle { make, model,
 * licensePlate, capacity } and _count.seats (seats taken).
 *
 * What it does NOT send: where a vehicle is on the road. No position, no stop
 * list, no last report. So the board never invents one: a trip that has not
 * left is at its start, a trip that arrived today is at its end, and a trip on
 * the road (or in a status this page does not know) is an outline with a dash
 * at the start, "position not shared". Unknown seat numbers are null, shown as
 * a dash, never 0. Nothing here reads a fare or any money.
 */
import { clock, toNum, tripStatus, vehicleName } from '@/lib/transitView';

/** Trips drawn at most, nearest departure first; the rest are counted, not drawn. */
export const BOARD_LIMIT = 24;

const AT_START = ['SCHEDULED', 'ACTIVE', 'DELAYED', 'BOARDING'];
const AT_END = ['ARRIVED'];
const ON_ROAD = ['DEPARTED'];
// COMPLETED (settled) and CANCELLED are history: not on the board.
const HISTORY = ['COMPLETED', 'CANCELLED'];

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const upper = (s) => String(s || '').toUpperCase();
const timeOf = (iso) => { const t = new Date(iso).getTime(); return Number.isNaN(t) ? null : t; };

function sameDay(iso, now) {
  const t = timeOf(iso);
  if (t === null) return false;
  const a = new Date(t); const b = new Date(now);
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Where a trip's vehicle is drawn, and whether that is known.
 *   start | end            known from the trip's status
 *   road | unknown         not known: an outline and a dash, drawn at the start
 *   null                   not on the board
 */
export function placeOf(trip, now = Date.now()) {
  const s = upper(trip?.status);
  if (AT_START.includes(s)) return { at: 'start', known: true };
  if (AT_END.includes(s)) return sameDay(trip.departureAt, now) ? { at: 'end', known: true } : null;
  if (ON_ROAD.includes(s)) return { at: 'start', known: false, why: 'road' };
  if (HISTORY.includes(s)) return null;
  return { at: 'start', known: false, why: 'unknown' };
}

/** Seats as { taken, capacity, fill }, each null when the server did not say; fill only when both are known. */
export function seatsOf(trip) {
  const taken = toNum(trip?._count?.seats);
  const capacity = toNum(trip?.vehicle?.capacity);
  const cap = capacity !== null && capacity > 0 ? capacity : null;
  const t = taken !== null && taken >= 0 ? taken : null;
  return { taken: t, capacity: cap, fill: t !== null && cap !== null ? Math.min(1, t / cap) : null };
}

const lineKey = (trip) => {
  const o = text(trip.origin).toLowerCase();
  const d = text(trip.destination).toLowerCase();
  return o && d ? `${o}>${d}` : `route:${text(trip.routeName).toLowerCase() || 'unnamed'}`;
};

/** One vehicle on the board, from a trip. */
export function vehicleOf(trip, place) {
  const status = tripStatus(trip.status);
  const seats = seatsOf(trip);
  const plate = text(trip.vehicle?.licensePlate);
  const name = vehicleName(trip.vehicle);
  const departs = trip.departureAt ? clock(trip.departureAt) : null;
  const statusKnown = place.known;
  // One phrase for status and place: a position nobody shared is said so, never guessed.
  const where = place.known
    ? `${status.label.toLowerCase()}, ${place.at === 'end' ? 'at the destination' : 'at the start'}`
    : place.why === 'road' ? `${status.label.toLowerCase()}, position not shared` : 'status not known, position not shared';
  const seatsWords = seats.taken !== null && seats.capacity !== null
    ? `${seats.taken} of ${seats.capacity} seats taken`
    : seats.taken !== null ? `${seats.taken} seats taken, capacity not known` : 'seats not known';
  const label = plate || name;
  return {
    id: trip.id,
    label,
    name,
    plate: plate || null,
    status: statusKnown ? status.label : place.why === 'road' ? status.label : 'Status not known',
    tone: statusKnown ? status.tone : 'neutral',
    key: upper(trip.status),
    at: place.at,
    known: place.known,
    why: place.why || null,
    departs: departs && departs !== 'TBD' ? departs : null,
    seats,
    spoken: `${label}, ${where}, ${departs && departs !== 'TBD' ? `departs ${departs}` : 'departure time not known'}, ${seatsWords}`,
  };
}

/**
 * The board: lines (one per origin and destination) each with its vehicles in
 * departure order, plus the counts the page says out loud.
 * { lines: [{ id, name, origin, destination, vehicles }], shown, more, history }
 * `trips` null (not loaded or unreadable) gives null: the page shows that, not an empty board.
 */
export function routeBoard(trips, now = Date.now()) {
  if (!Array.isArray(trips)) return null;
  const onBoard = [];
  let history = 0;
  for (const trip of trips) {
    if (!trip || typeof trip !== 'object') continue;
    const place = placeOf(trip, now);
    if (!place) { history += 1; continue; }
    onBoard.push({ trip, place });
  }
  onBoard.sort((a, b) => (timeOf(a.trip.departureAt) ?? Infinity) - (timeOf(b.trip.departureAt) ?? Infinity));
  const drawn = onBoard.slice(0, BOARD_LIMIT);
  const byLine = new Map();
  for (const { trip, place } of drawn) {
    const key = lineKey(trip);
    if (!byLine.has(key)) {
      const origin = text(trip.origin);
      const destination = text(trip.destination);
      byLine.set(key, {
        id: key, origin: origin || null, destination: destination || null,
        name: origin && destination ? `${origin} to ${destination}` : text(trip.routeName) || 'Route not named',
        vehicles: [],
      });
    }
    byLine.get(key).vehicles.push(vehicleOf(trip, place));
  }
  return { lines: [...byLine.values()], shown: drawn.length, more: onBoard.length - drawn.length, history };
}

/** Every vehicle on the board, for the list and the counts. */
export const allVehicles = (board) => (board ? board.lines.flatMap((l) => l.vehicles.map((v) => ({ ...v, line: l.name }))) : []);

/** The counts above the board; a position nobody shared is counted, never guessed. */
export function boardCounts(board) {
  const vs = allVehicles(board);
  return {
    atStart: vs.filter((v) => v.known && v.at === 'start').length,
    onRoad: vs.filter((v) => !v.known && v.why === 'road').length,
    arrived: vs.filter((v) => v.known && v.at === 'end').length,
    unknown: vs.filter((v) => !v.known && v.why === 'unknown').length,
  };
}

/** How full a vehicle is as words for a chip: "7 / 14", "7 / —", "— / 14", "—". */
export function seatsText(seats) {
  if (seats.taken === null && seats.capacity === null) return '—';
  return `${seats.taken ?? '—'} / ${seats.capacity ?? '—'}`;
}
