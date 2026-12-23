// What a business's public page says about it socially, worked out from what
// the server sends today. Unknown is "—", never 0. Money, volume and revenue
// are not here on purpose: the public page never shows them.
import { num, count } from '@/lib/growthShared';

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const TIME = /^(\d{1,2}):(\d{2})$/;

const minutes = (text) => {
  const m = TIME.exec(String(text || '').trim());
  if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]);
  return h > 23 || mi > 59 ? null : h * 60 + mi;
};

/** "08:00-22:00" → [480, 1320]; "closed", empty or odd text → null. */
const windowOf = (raw) => {
  if (typeof raw !== 'string') return null;
  const [a, b] = raw.split('-');
  const open = minutes(a); const close = minutes(b);
  return open === null || close === null || open === close ? null : [open, close];
};

/** Today's date, weekday and minutes since midnight in Ghana (Africa/Accra), as the server reckons them. */
export function accraNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Accra', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const key = parts.weekday.slice(0, 3).toLowerCase();
  return { date: `${parts.year}-${parts.month}-${parts.day}`, day: key, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Open now from the public locations the server sends (first = primary).
 * { state: 'open' | 'closed' | 'unknown', hint }. A location with no hours
 * set is unknown, not closed. A holiday or special-hours entry for today wins
 * over the weekly hours.
 */
export function openNow(locations, now = new Date()) {
  const place = Array.isArray(locations) ? locations.find((l) => l && l.operatingHours && typeof l.operatingHours === 'object') : null;
  if (!place) return { state: 'unknown', hint: '' };
  const t = accraNow(now);
  const special = (place.upcomingHoursExceptions || []).find((e) => e && e.date === t.date);
  let window;
  if (special) {
    if (special.isClosed) return { state: 'closed', hint: 'Closed today' };
    window = windowOf(`${special.openTime}-${special.closeTime}`);
    if (!window) return { state: 'unknown', hint: '' };
  } else {
    const hours = place.operatingHours;
    const raw = hours[t.day];
    if (raw === 'closed') window = null;
    else if (raw === undefined || raw === null) return { state: 'unknown', hint: '' };
    else {
      window = windowOf(raw);
      if (!window) return { state: 'unknown', hint: '' };
    }
    // A late night that ran past midnight from yesterday.
    const yesterday = DAY_KEYS[(DAY_KEYS.indexOf(t.day) + 6) % 7];
    const last = windowOf(hours[yesterday]);
    if (last && last[1] < last[0] && t.minutes < last[1]) return { state: 'open', hint: `Until ${clock(last[1])}` };
  }
  if (!window) return { state: 'closed', hint: 'Closed today' };
  const [open, close] = window;
  const isOpen = close > open ? t.minutes >= open && t.minutes < close : t.minutes >= open || t.minutes < close;
  return isOpen ? { state: 'open', hint: `Until ${clock(close)}` } : { state: 'closed', hint: `Opens ${clock(open)}` };
}

/** "Oct 2025" from the date the business joined; "—" when the server sent none. */
export function memberSince(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Africa/Accra' });
}

/** The rating the server holds. No reviews means no rating: "—", never 0.0. */
export function ratingFigure(biz) {
  const reviews = num(biz?.reviewCount);
  const rating = num(biz?.averageRating);
  if (reviews === null) return { value: '—', hint: '' };
  if (reviews <= 0 || rating === null || rating <= 0) return { value: '—', hint: 'No reviews yet' };
  return { value: rating.toFixed(1), hint: `${count(reviews)} review${reviews === 1 ? '' : 's'}` };
}
