/**
 * A restaurant's table bookings: what the server is asked, and how its answer
 * is read. No screen in it.
 *
 * AZM-backend routes/dineInRoutes.js (services/tableBookingService.js):
 *   GET  /api/dine-in/bookings/business?date=YYYY-MM-DD&locationId=   { date, bookings, toConfirm? }
 *   POST /api/dine-in/bookings/business  { startsAt, partySize, guestName, phone?, note?, locationId?, tableId? }
 *   POST …/:id/confirm | /cancel         { booking, guestTold }: guestTold is false for a guest with no account
 *   POST …/:id/arrive  { tableId? }      opens the table's bill, { booking }; 409 TABLE_NOT_CLEARED when a bill is on it
 *   POST …/:id/no-show                   { booking }
 *   GET  /api/dine-in/bookings/slots?bizId&date&partySize&locationId   { slots, tooLarge, largestTable }
 * A booking is BOOKED, SEATED, CANCELLED or NO_SHOW. `toConfirm` lists the days
 * still to come with bookings waiting for a yes; an older server leaves it out.
 *
 * Times are Ghana's, which is UTC all year.
 */
import { request } from './apiCore';

/** Who the server answers, and who it lets change a booking. */
export const TABLE_BOOKINGS_READ = ['reservations.view', 'reservations.manage', 'restaurant.tables.manage', 'restaurant.floor.serve'];
export const TABLE_BOOKINGS_WRITE = ['reservations.manage', 'restaurant.tables.manage'];

const BASE = '/api/dine-in/bookings';
const query = (params) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return qs ? `?${qs}` : '';
};
const act = (id, step, body = {}) => request(`${BASE}/business/${encodeURIComponent(id)}/${step}`, { method: 'POST', body: JSON.stringify(body) });

export const tableBookings = {
  day: ({ date, locationId } = {}) => request(`${BASE}/business${query({ date, locationId })}`),
  slots: ({ bizId, date, partySize, locationId }) => request(`${BASE}/slots${query({ bizId, date, partySize, locationId })}`),
  take: (data) => request(`${BASE}/business`, { method: 'POST', body: JSON.stringify(data) }),
  confirm: (id) => act(id, 'confirm'),
  cancel: (id) => act(id, 'cancel'),
  arrive: (id, tableId) => act(id, 'arrive', tableId ? { tableId } : {}),
  noShow: (id) => act(id, 'no-show'),
};

const DAY = 86_400_000;
export const ghanaDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
/** "19:30", as the restaurant's clock shows it. */
export const clock = (iso) => new Date(iso).toISOString().slice(11, 16);
/** "Today", "Tomorrow", else "Sat 26 Dec". */
export function dayName(date, today = ghanaDay()) {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  if (date === addDays(today, -1)) return 'Yesterday';
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
}

/** A guest this many minutes after their time is late. */
export const LATE_AFTER = 10;

/** { key, label, tone } for a booking, at this moment. */
export function bookingState(b, now = Date.now()) {
  if (b.status === 'SEATED') return { key: 'HERE', label: 'Here', tone: 'go' };
  if (b.status === 'NO_SHOW') return { key: 'NO_SHOW', label: 'Did not come', tone: 'neutral' };
  if (b.status === 'CANCELLED') return { key: 'CANCELLED', label: b.cancelledBy === 'GUEST' ? 'Cancelled by the guest' : 'Cancelled', tone: 'neutral' };
  if (b.status !== 'BOOKED') return { key: 'OTHER', label: String(b.status || '—'), tone: 'neutral' };
  if (now > Date.parse(b.startsAt) + LATE_AFTER * 60_000) return { key: 'LATE', label: 'Late', tone: 'stop' };
  return b.confirmedAt ? { key: 'EXPECTED', label: 'Expected', tone: 'cool' } : { key: 'NEW', label: 'New', tone: 'hold' };
}

/** What may be done with a booking now. The server decides again on each. */
export function bookingSteps(b, now = Date.now()) {
  if (b.status !== 'BOOKED') return [];
  const today = ghanaDay(Date.parse(b.startsAt)) <= ghanaDay(now);
  const started = now >= Date.parse(b.startsAt);
  return [...(!b.confirmedAt ? ['confirm'] : []), ...(today ? ['arrive'] : []), ...(started ? ['noShow'] : []), 'cancel'];
}

export const guestOf = (b) => b.guestName || (b.customer?.username ? `@${b.customer.username}` : 'Guest');

/**
 * The day in figures: { toCome, people, toConfirm, here, missed }, or null for
 * an answer this page cannot read, never a row of zeros.
 */
export function bookingFigures(answer, now = Date.now()) {
  if (!Array.isArray(answer?.bookings)) return null;
  const rows = answer.bookings;
  const booked = rows.filter((b) => b.status === 'BOOKED');
  return {
    toCome: booked.length,
    people: booked.reduce((n, b) => n + (Number(b.partySize) || 0), 0),
    toConfirm: booked.filter((b) => !b.confirmedAt && now <= Date.parse(b.endsAt || b.startsAt)).length,
    here: rows.filter((b) => b.status === 'SEATED').length,
    missed: rows.filter((b) => b.status === 'NO_SHOW').length,
  };
}

/** The coming days that wait for a yes. An older server names none: today's own are counted then. */
export function waitingDays(answer, now = Date.now()) {
  if (Array.isArray(answer?.toConfirm)) return answer.toConfirm.filter((d) => isDay(d?.date) && d.count > 0);
  const count = bookingFigures(answer, now)?.toConfirm || 0;
  return count ? [{ date: answer.date, count }] : [];
}

/**
 * The same figures in the shape the home page reads for every kind of business
 * (GET /api/business/reservations/stats): a restaurant's bookings are of tables,
 * which that route does not count.
 */
export async function askTodaysTableBookings() {
  const answer = await tableBookings.day({ date: ghanaDay() });
  const f = bookingFigures(answer);
  if (!f) throw new Error('The server answered the bookings in a shape this page does not recognise.');
  return {
    total: answer.bookings.length,
    pending: waitingDays(answer).reduce((n, d) => n + d.count, 0),
    confirmed: f.toCome - f.toConfirm,
    noShow: f.missed,
  };
}
