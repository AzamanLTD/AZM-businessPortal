/**
 * What the restaurant pages (kitchen, floor plan, stock, guest book, messages,
 * notifications) share, with no screen in it: how an amount is written, what a
 * table's status means, how to read a failed request, and whether this person
 * may ask the server for something.
 *
 * The server's answers are read as it sends them (see e2e/standin/restaurant.js,
 * each route named beside its answer). Decimals reach the client as JSON
 * numbers; a value the server builds itself as text (a cedi price) arrives as
 * an exact string. Both are read here.
 */
import { fromUsdc } from './cedi';
import { usePermission } from '@/hooks/usePermission';
import { businessRefusal } from './refusal';

/** A number from what the server sent (12.5, '12.50', '3.10000000'), or null when it sent none. */
export function asNumber(value) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

const grouped = (n, digits = 2) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** 'GH₵ 1,250.00'. Nothing sent is a dash, never a zero. */
export function cedi(value) {
  const n = asNumber(value);
  return n == null ? '—' : `GH₵ ${grouped(n)}`;
}

/**
 * A figure the server keeps in dollars, shown in cedis at `rate` (cedis per
 * dollar): '≈ GH₵ 156.25'. Nothing sent, or no rate, is a dash: never a zero
 * and never a dollar amount.
 */
export function usd(value, rate = null) {
  const n = asNumber(value);
  return n == null ? '—' : fromUsdc(n, rate);
}

/** An amount in cedis: real when it is cedis ('GHS'), converted at `rate` (≈) otherwise. */
export const moneyIn = (value, currency, rate = null) => (currency === 'GHS' ? cedi(value) : usd(value, rate));

/**
 * What a table tab is worth, in the tab's own currency. A cedi tab keeps its
 * money in the *Ghs columns (and its *Usdc columns are 0), a USDC tab in the
 * *Usdc ones, and the two are never added together.
 *
 * A line with no price in the tab's currency (a cedi tab holding an item that
 * has no cedi price) is never counted as 0: the total is then null and
 * `unpriced` names those lines, so the page can say the total cannot be given
 * rather than show a partial sum as the total.
 */
export function tabTotal(tab) {
  const ghs = tab?.currency === 'GHS';
  const items = tab?.items || [];
  const unpriced = items.filter((i) => asNumber(ghs ? i.lineTotalGhs : i.lineTotalUsdc) == null);
  const currency = ghs ? 'GHS' : 'USDC';
  if (unpriced.length) return { currency, total: null, unpriced };
  const sum = items.reduce((s, i) => s + asNumber(ghs ? i.lineTotalGhs : i.lineTotalUsdc), 0);
  return { currency, total: Math.round(sum * 1e8) / 1e8, unpriced: [] };
}

// ── The floor plan ────────────────────────────────────────────────────────────
// A table's status on the server is the status of the tab open on it (OPEN,
// FINALIZED, PAID, CANCELLED when the counter set it; SEATED, ORDERED, EATING,
// BILLING, CLEANING when the floor plan did), or OPEN when it has no tab. So a
// table with no tab is FREE, and "OPEN" on a table with a tab means a tab is open.
const STATES = {
  FREE: { label: 'Free', tone: 'go', group: 'free' },
  OPEN: { label: 'Tab open', tone: 'neutral', group: 'busy' },
  SEATED: { label: 'Seated', tone: 'neutral', group: 'busy' },
  ORDERED: { label: 'Ordered', tone: 'hold', group: 'busy' },
  EATING: { label: 'Eating', tone: 'neutral', group: 'busy' },
  BILLING: { label: 'Billing', tone: 'stop', group: 'bill' },
  FINALIZED: { label: 'Bill ready', tone: 'stop', group: 'bill' },
  PAID: { label: 'Paid', tone: 'go', group: 'clear' },
  CANCELLED: { label: 'Tab cancelled', tone: 'neutral', group: 'clear' },
  CLEANING: { label: 'Cleaning', tone: 'neutral', group: 'clear' },
};

/** Whether the server's table status is one this portal knows the meaning of. */
export const isKnownTableStatus = (key) => Boolean(key) && Object.prototype.hasOwnProperty.call(STATES, key);

/** { key, label, tone, group } for a table row from GET /restaurant/tables. */
export function tableState(table) {
  if (!table?.currentTab) return { key: 'FREE', ...STATES.FREE };
  const key = table.currentTab.status || table.status;
  const known = STATES[key];
  return known ? { key, ...known } : { key, label: String(key || 'Open'), tone: 'neutral', group: 'busy' };
}

/**
 * Whether the counter owns this table's tab. The server writes a floor-plan
 * status onto the tab itself, so a tab the counter is still serving (OPEN) or
 * waiting to be paid (FINALIZED) must not be pushed to SEATED, BILLING and the
 * like: the counter then refuses to add items ("not OPEN") or take payment
 * ("must be FINALIZED").
 */
export const counterOwns = (table) => ['OPEN', 'FINALIZED'].includes(table?.currentTab?.status);

export const TABLE_STATUS_CHOICES = [
  { status: 'SEATED', label: 'Seated' },
  { status: 'ORDERED', label: 'Ordered' },
  { status: 'EATING', label: 'Eating' },
  { status: 'BILLING', label: 'Billing' },
  { status: 'CLEANING', label: 'Cleaning' },
];

// ── Failures and rights ───────────────────────────────────────────────────────
/**
 * The words for a request that failed. A 403 says the person lacks the right
 * (the server names it in its message); anything else says it could not be loaded.
 */
export function failureText(error, noun) {
  // Refused because of the business (not verified yet, suspended), not a right.
  const business = businessRefusal(error);
  if (business) return { title: business.title, body: business.body };
  if (error?.statusCode === 403) {
    return { title: `You do not have the right to see ${noun}.`, body: error.message };
  }
  return { title: `${noun.charAt(0).toUpperCase()}${noun.slice(1)} could not be loaded just now.`, body: error?.message && error.statusCode ? error.message : undefined };
}

/**
 * This person and one right (any of the keys).
 *
 *   pending  rights are still being looked up: show loading, not a refusal
 *   can      they hold the key: show them the action
 *   ask      the page may ask the server for it: when rights are unknown the
 *            server decides, and its refusal is shown as it is
 *   denied   rights are known and they lack the key
 */
export function useRight(...keys) {
  const { hasPermission, status } = usePermission();
  const pending = status === 'unresolved';
  const can = keys.length === 0 ? true : Boolean(hasPermission(keys));
  const unknown = status === 'unavailable';
  return { pending, can, ask: !pending && (unknown || can), denied: !pending && !unknown && !can, status };
}

/** Minutes from one moment to another (or to now), never negative; null when either is missing. */
export function minutesBetween(from, to = Date.now()) {
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((b - a) / 60_000));
}

/** A tab's guest as the floor row names them: 'walk-in' is the server's own placeholder. */
export const guestName = (tab) => tab?.customer?.username || 'Walk-in';
