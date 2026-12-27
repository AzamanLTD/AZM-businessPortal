/**
 * Money on merchant screens is shown in cedis, and only in cedis.
 *
 * A store owner never sees USDC: not a figure, not a label. USDC is a way a
 * customer may pay, converted in the app; to the business everything is
 * cedis. Each figure is shown by one rule:
 *
 *   1. Real cedis (an order or invoice with `currency: 'GHS'`, a cedi ledger
 *      row, `priceGhs`, a cedi tab) are shown as they are: "GH₵ 1,234.00".
 *   2. A figure the server still keeps only in USDC is shown as its cedi
 *      value at the current server rate, marked approximate:
 *      "≈ GH₵ 1,234.00". The USDC number itself is never shown.
 *   3. A total with a real cedi part and a converted part adds the two and
 *      is marked "≈" when any part was converted.
 *   4. With no usable rate (none sent, or too old), a figure that needs
 *      converting is a dash, with the short note "Rate unavailable":
 *      never 0, never USDC.
 *
 * The rate is the server's own (GET /api/oracle/rates, `liveRetailRate`:
 * cedis per USDC), read once by CediRateProvider (src/lib/CediRate.jsx).
 * Everything here is pure and takes the rate as an argument, so it can be
 * tested without a server.
 */

export const DASH = '—';
export const RATE_UNAVAILABLE = 'Rate unavailable';
export const APPROX = '≈';

/**
 * How old the server's last rate sync may be before it is no longer used to
 * convert: a day. Past that the figure is a dash, not a guess.
 */
export const RATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** A server decimal (a number, or the exact string the server formats) as a finite number, or null. */
export function toAmount(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * The cedis-per-USDC rate to convert with, or null when there is none to
 * trust: missing, not positive, the read failed, or the last sync is older
 * than RATE_MAX_AGE_MS (or not stated at all).
 */
export function usableRate({ ghsPerUsdc, lastSync, failed = false } = {}, now = Date.now()) {
  if (failed) return null;
  const rate = toAmount(ghsPerUsdc);
  if (rate === null || rate <= 0) return null;
  const synced = lastSync ? new Date(lastSync).getTime() : NaN;
  if (!Number.isFinite(synced)) return null;
  if (now - synced > RATE_MAX_AGE_MS) return null;
  return rate;
}

const grouped = (n) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "GH₵ 1,234.00", "-GH₵ 3.00"; a dash when there is no figure. */
export function fmtGhs(value) {
  const n = toAmount(value);
  if (n === null) return DASH;
  return `${n < 0 ? '-' : ''}GH₵ ${grouped(n)}`;
}

/**
 * One cedi figure from its parts: `ghs` (real cedis) and `usdc` (still kept
 * in USDC, to convert). Either may be missing.
 *
 * Returns { amount, approx, unavailable }:
 *   amount       the cedis, or null when there is no figure to show
 *   approx       true when any part was converted at the rate
 *   unavailable  true when a part needed converting and there was no rate
 */
export function cediFigure({ ghs = null, usdc = null } = {}, rate = null) {
  const real = toAmount(ghs);
  const held = toAmount(usdc);
  if (real === null && held === null) return { amount: null, approx: false, unavailable: false };
  // A zero USDC part needs no rate: it adds nothing and is not a conversion.
  if (held === null || held === 0) return { amount: real ?? 0, approx: false, unavailable: false };
  const r = toAmount(rate);
  if (r === null || r <= 0) return { amount: null, approx: true, unavailable: true };
  return { amount: (real ?? 0) + held * r, approx: true, unavailable: false };
}

/** The figure as text: "GH₵ 1,234.00", "≈ GH₵ 1,234.00", or a dash. */
export function showCedi(figure) {
  if (!figure || figure.amount === null) return DASH;
  return figure.approx ? `${APPROX} ${fmtGhs(figure.amount)}` : fmtGhs(figure.amount);
}

/** Text for a figure in cedis (real and/or converted parts). */
export const cediText = (parts, rate) => showCedi(cediFigure(parts, rate));

/** Text for an amount the server keeps in USDC: "≈ GH₵ …" or a dash. */
export const fromUsdc = (usdc, rate) => cediText({ usdc }, rate);

/** Text for an amount in the currency the server named ('GHS' is real cedis; anything else is USDC to convert). */
export const inCurrency = (value, currency, rate) => (currency === 'GHS' ? cediText({ ghs: value }, rate) : fromUsdc(value, rate));

/**
 * One figure of a wage, or of many together, as the server worked it out in
 * cedis: with "≈" when some of it was agreed in USDC. Null: it sent no cedis.
 */
export function payCedis(pay, key) {
  if (!pay) return null;
  if (pay.approximate && pay[key] == null) return null;
  return pay.approximate && Number(pay[key]) !== 0 ? `${APPROX} ${fmtGhs(pay[key])}` : fmtGhs(pay[key]);
}

/**
 * Add figures together (each from cediFigure). The sum is approximate when
 * any part is, and unavailable when any part is. Figures with no amount and
 * no conversion (nothing there) are skipped.
 */
export function sumFigures(figures) {
  let amount = null;
  let approx = false;
  for (const f of figures) {
    if (!f) continue;
    if (f.unavailable) return { amount: null, approx: true, unavailable: true };
    if (f.amount === null) continue;
    amount = (amount ?? 0) + f.amount;
    approx = approx || f.approx;
  }
  return { amount, approx, unavailable: false };
}

/** Cedis typed into a field: digits with at most two decimals ("25", "25.50"). */
export const isCediInput = (text) => /^\d+(\.\d{1,2})?$/.test(String(text ?? '').trim());

/** What a cedi field starts with for a figure still kept in USDC: "1550.00", or '' without a rate. */
export function cediInput(usdc, rate) {
  const { amount } = cediFigure({ usdc }, rate);
  return amount === null ? '' : amount.toFixed(2);
}

/** Beside a cedi field whose figure the server still keeps in USDC. */
export const CEDI_ENTRY_HINT = 'Kept at today’s rate, so the figure can move a little when the rate does.';
export const CEDI_ENTRY_CLOSED = `${RATE_UNAVAILABLE}: an amount cannot be set right now.`;

/** The cedi value of a USDC amount as a plain number (for charts and sorting), or null without a rate. */
export function cediValue(parts, rate) {
  return cediFigure(parts, rate).amount;
}
