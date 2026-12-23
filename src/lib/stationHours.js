// A fuel station as the business publishes it: the station list, and what the
// server's weekly and special hours say for one day. Unknown hours are "—".
import { locations } from '@/lib/api';

const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const time = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;
/** Ghana keeps UTC all year, so the UTC date is the date there. */
export const dayOf = () => new Date().toISOString().slice(0, 10);
export const clean = (v) => typeof v === 'string' ? v.trim() : '';

export function stationHours(row, date) {
  const special = row.upcomingHoursExceptions;
  const change = Array.isArray(special) && special.find((e) => e?.date === date);
  const usual = clean(row.operatingHours?.[days[new Date(date).getUTCDay()]]);
  const raw = change ? (change.isClosed === true ? 'closed'
    : change.isClosed === false ? [change.openTime, change.closeTime].join('-') : '') : usual;
  const [start, end, ...extra] = raw.split('-');
  if (raw.toLowerCase() === 'closed') return 'Closed';
  if (extra.length || !time.test(start) || !(time.test(end) || end === '24:00')) return '—';
  if (Number(start.replace(':', '')) === Number(end.replace(':', ''))) return '—';
  return start + ' – ' + end + (Number(start.replace(':', '')) > Number(end.replace(':', '')) ? ' next day' : '');
}

/** A map link to the station's own position, or null when it has none. */
export function directionsTo(row) {
  const lat = row.latitude, lng = row.longitude;
  const valid = (n, max) => (typeof n === 'number' || /^-?\d+(\.\d+)?$/.test(clean(n))) && Math.abs(Number(n)) <= max;
  return valid(lat, 90) && valid(lng, 180)
    ? 'https://www.google.com/maps/dir/?api=1&destination=' + Number(lat) + ',' + Number(lng) : null;
}

/** The number to dial, or null when what is stored cannot be dialled. */
export function dialled(row) {
  const phone = clean(row.phoneNumber).replace(/[\s()-]/g, '');
  return /^\+?\d{7,15}$/.test(phone) ? phone : null;
}

export async function readStations(id) {
  const answer = await locations.getPublic(encodeURIComponent(id));
  if (answer?.success !== true || !Array.isArray(answer.locations) || answer.locations.some((r) => !clean(r?.id))) {
    throw new Error('The station list could not be verified.');
  }
  return answer.locations.filter((r) => r.isActive !== false);
}
