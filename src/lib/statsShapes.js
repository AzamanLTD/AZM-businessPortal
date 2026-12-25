/**
 * The counting endpoints, read once.
 *
 * Each of these endpoints answers in its own shape, and for a long time the
 * pages read fields the server never sent (`stats.todayCount`, `sentCount`,
 * `stats.noShows`), so a business with forty reservations was told it had
 * none. These readers are the one place that knows what the server sends:
 *
 *   GET /api/business/reservations/stats  { total, pending, confirmed, cancelled, checkedIn, completed, noShow }
 *   GET /api/business/checkin/stats       { today, week, month }
 *   GET /api/business/reviews/stats       { total, average, distribution: { 5, 4, 3, 2, 1 } }
 *   GET /api/business-os/invoices/stats   { stats: { draft, sent, paid, voided, totalRevenueUsdc } }
 *
 * Every reader takes the answer bare or wrapped in `stats` and returns plain
 * numbers, or null when the answer is not in its shape (a field it reads is
 * missing or not a count). The request then fails (see `counted` in
 * marketplaceApi.js), so a page says the figure could not be loaded instead
 * of drawing 0. A real 0 from the server stays 0.
 */

/** A count or amount the server sent, as a number; null when it is not one. */
const n = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const x = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(x) ? x : null;
};
const inner = (raw) => (raw && typeof raw === 'object' ? (raw.stats ?? raw) : null);
/** The figures, or null when any of them is missing. */
const whole = (out) => (Object.values(out).every((v) => v !== null) ? out : null);

/** Reservations by state. `noShows` is the server's `noShow`. */
export function readReservationStats(raw) {
  const s = inner(raw);
  if (!s) return null;
  return whole({
    total: n(s.total),
    pending: n(s.pending),
    confirmed: n(s.confirmed),
    cancelled: n(s.cancelled),
    checkedIn: n(s.checkedIn),
    completed: n(s.completed),
    noShows: n(s.noShows ?? s.noShow),
  });
}

/** Guests checked in today, this week, this month. */
export function readCheckInStats(raw) {
  const s = inner(raw);
  if (!s) return null;
  return whole({
    todayCount: n(s.todayCount ?? s.today),
    weekCount: n(s.weekCount ?? s.week),
    monthCount: n(s.monthCount ?? s.month),
  });
}

/** How many reviews, and their average out of five. */
export function readReviewStats(raw) {
  const s = inner(raw);
  if (!s) return null;
  const out = whole({ total: n(s.total ?? s.totalReviews), avgRating: n(s.avgRating ?? s.average) });
  if (!out) return null;
  return { ...out, distribution: s.distribution && typeof s.distribution === 'object' ? s.distribution : {} };
}

/**
 * Invoices by state. `sent` is sent and not yet paid. `waiting` is the cedis
 * still to be paid and how much of it is late; it is left out when the server
 * did not answer it in full, never shown as nothing owed.
 */
export function readInvoiceStats(raw) {
  const s = inner(raw);
  if (!s) return null;
  const w = s.waiting;
  const waiting = w && whole({ count: n(w.count), ghs: n(w.ghs), late: n(w.late), lateGhs: n(w.lateGhs) });
  const counts = whole({
    draft: n(s.draft ?? s.draftCount),
    sent: n(s.sent ?? s.sentCount),
    paid: n(s.paid ?? s.paidCount),
    voided: n(s.voided ?? s.voidedCount),
    totalRevenueUsdc: n(s.totalRevenueUsdc),
  });
  return counts && waiting ? { ...counts, waiting } : counts;
}

/**
 * Where each "needs attention" alert leads in this portal.
 *
 * The server sends its own idea of a link with each alert, and half of them
 * are addresses this portal does not have (`/restaurant/kitchen` for
 * `/restaurant-kitchen`), which dropped the person back on the home page.
 * The portal knows its own pages, so the alert's type decides.
 */
export const ALERT_PAGES = {
  HOUSEKEEPING_OVERDUE: '/hotel-housekeeping',
  KITCHEN_AGING: '/restaurant-kitchen',
  VEHICLE_MAINTENANCE: '/transit-fleet',
  SHIFT_SWAP_PENDING: '/scheduling',
  TIME_OFF_PENDING: '/time-off',
  NEGATIVE_REVIEW: '/reviews',
  RESERVATION_PENDING: '/reservations',
  LOW_STOCK: '/restaurant-inventory',
};

/** The page for one alert, or null when this portal has nowhere to send it. */
export function alertPage(item) {
  return ALERT_PAGES[item?.type] || null;
}
