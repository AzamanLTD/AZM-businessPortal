// A fuel station as the business publishes it: the station list, and what the
// server's weekly and special hours say for one day. Unknown hours are "—".
import { locations } from '@/lib/api';

const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const time = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;
/** Ghana keeps UTC all year, so the UTC date is the date there. */
export const dayOf = () => new Date().toISOString().slice(0, 10);
export const clean = (v) => typeof v === 'string' ? v.trim() : '';

function schedule(row, date) {
  const special = row.upcomingHoursExceptions;
  const change = (Array.isArray(special) && special.find((e) => e?.date === date))
    || (row.previousHoursException?.date === date && row.previousHoursException);
  const usual = clean(row.operatingHours?.[days[new Date(date).getUTCDay()]]);
  const raw = change ? (change.isClosed === true ? 'closed'
    : change.isClosed === false ? [change.openTime, change.closeTime].join('-') : '') : usual;
  const [start, end, ...extra] = raw.split('-');
  if (raw.toLowerCase() === 'closed') return { closed: true, text: 'Closed' };
  if (extra.length || !time.test(start) || !(time.test(end) || end === '24:00')) return { text: '—' };
  const minutes = (value) => Number(value.split(':')[0]) * 60 + Number(value.split(':')[1]);
  const open = minutes(start), close = minutes(end);
  if (open === close) return { text: '—' };
  return { open, close, special: Boolean(change), text: start + ' – ' + end + (open > close ? ' next day' : '') };
}

export function stationHours(row, date) {
  return schedule(row, date).text;
}

function runningFromYesterday(row, now) {
  const last = schedule(row, new Date(now.getTime() - 86400000).toISOString().slice(0, 10));
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  return last.open > last.close && minute < last.close ? last : null;
}

// A closed calendar date means no shift starts that day. Staff still
// need the previous shift's finish time until the very minute it ends.
export function stationDeskHours(row, now, current) {
  const date = now.toISOString().slice(0, 10);
  const exceptions = Array.isArray(row.upcomingHoursExceptions);
  const changed = exceptions && row.upcomingHoursExceptions.some(e => e?.date === date);
  const today = schedule(row, date);
  const label = changed ? 'Special hours today' : exceptions ? 'Today' : 'Usual hours today';
  const last = current && exceptions && String(row.country ?? 'GH').toUpperCase() === 'GH'
    && runningFromYesterday(row, now);
  if (!last) return label + ' · ' + today.text;
  const until = [Math.floor(last.close / 60), last.close % 60].map(n => String(n).padStart(2, '0')).join(':');
  const shift = last.special ? 'Yesterday’s special hours' : 'Yesterday’s usual hours';
  return shift + ' until ' + until + ' · ' + (today.closed ? 'No new shift today' : label + ' · ' + today.text);
}

// The customer app blocks only a known closure. Unknown holiday hours
// and stations outside Ghana cannot establish one. Yesterday's shift
// may still be running even when today's calendar says closed.
export function stationClosedAt(row, now) {
  if (String(row.country ?? 'GH').toUpperCase() !== 'GH' || !Array.isArray(row.upcomingHoursExceptions)) return false;
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (runningFromYesterday(row, now)) return false;
  const today = schedule(row, now.toISOString().slice(0, 10));
  return today.closed === true || minute < today.open || (today.open < today.close && minute >= today.close);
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
