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
 * Every reader returns plain numbers, takes the answer bare or wrapped in
 * `stats`, and treats a missing field as nothing rather than throwing. None
 * of them can tell "none" from "refused": a page must not ask on behalf of
 * someone the server will not answer (see who each endpoint serves, below).
 */

const n = (v) => Number(v) || 0;
const inner = (raw) => (raw && typeof raw === 'object' ? (raw.stats ?? raw) : {});

/** Reservations by state. `noShows` is the server's `noShow`. */
export function readReservationStats(raw) {
  const s = inner(raw);
  return {
    total: n(s.total),
    pending: n(s.pending),
    confirmed: n(s.confirmed),
    cancelled: n(s.cancelled),
    checkedIn: n(s.checkedIn),
    completed: n(s.completed),
    noShows: n(s.noShows ?? s.noShow),
  };
}

/** Guests checked in today, this week, this month. */
export function readCheckInStats(raw) {
  const s = inner(raw);
  return {
    todayCount: n(s.todayCount ?? s.today),
    weekCount: n(s.weekCount ?? s.week),
    monthCount: n(s.monthCount ?? s.month),
  };
}

/** How many reviews, and their average out of five. */
export function readReviewStats(raw) {
  const s = inner(raw);
  return {
    total: n(s.total ?? s.totalReviews),
    avgRating: n(s.avgRating ?? s.average),
    distribution: s.distribution && typeof s.distribution === 'object' ? s.distribution : {},
  };
}

/** Invoices by state. `sent` is sent and not yet paid. */
export function readInvoiceStats(raw) {
  const s = inner(raw);
  return {
    draft: n(s.draft ?? s.draftCount),
    sent: n(s.sent ?? s.sentCount),
    paid: n(s.paid ?? s.paidCount),
    voided: n(s.voided ?? s.voidedCount),
    totalRevenueUsdc: n(s.totalRevenueUsdc),
  };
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
