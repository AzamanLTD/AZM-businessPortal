/**
 * The restaurant counter's rules, with no screen in them.
 *
 * A table tab is in ONE currency, chosen when it is opened, because that is
 * how the server can be paid for it:
 *
 *   - a CEDI tab ('GHS') is priced from each item's confirmed cedi price and
 *     is closed at the counter with cash;
 *   - an in-app tab (currency null on the server, from before every new tab
 *     was a cedi tab) is priced from the item's dollar price and is paid by
 *     the guest in the Azaman app. Its figures are SHOWN in cedis, converted
 *     at the server rate and marked ≈ (src/lib/cedi.js); they are never
 *     shown as dollars.
 *
 * The two never mix: a cedi tab cannot be paid in the app, and there is no
 * conversion between the price lists. So an item with no confirmed cedi
 * price cannot go on a cedi tab, and the counter says so instead of
 * inventing a price.
 *
 * Money here is whole minor units (pesewas for cedis) in BigInt. Nothing is
 * ever added up as a floating-point number.
 */

import { fromUsdc } from './cedi';

const DP = { GHS: 2, USDC: 8 };

/** Which currency a tab is in. The server leaves a USDC tab's currency null. */
export function tabCurrency(tab) {
  return tab?.currency === 'GHS' ? 'GHS' : 'USDC';
}

/**
 * An amount as the server sends it ('12.5', '12.50', 12.5, '3.10000000') in
 * whole minor units, or null when it is not an exact amount in that currency.
 */
export function toMinor(value, currency) {
  if (value == null || value === '') return null;
  const dp = DP[currency] ?? 2;
  const text = typeof value === 'number' ? String(value) : String(value).trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return null;
  const frac = m[2] || '';
  // More places than the currency has is only exact if they are zeros.
  if (frac.length > dp && /[1-9]/.test(frac.slice(dp))) return null;
  return BigInt(m[1]) * 10n ** BigInt(dp) + BigInt((frac + '0'.repeat(dp)).slice(0, dp) || '0');
}

/** Minor units as the exact string the server takes ('12.50'). */
export function minorToString(minor, currency) {
  const dp = DP[currency] ?? 2;
  const unit = 10n ** BigInt(dp);
  const whole = minor / unit;
  const frac = (minor % unit).toString().padStart(dp, '0');
  return `${whole}.${frac}`;
}

const grouped = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * 'GH₵ 1,250.00' for a cedi amount. A dollar amount (an in-app tab) is shown
 * as its cedi value at `rate`, '≈ GH₵ 156.25', or a dash with no rate: never
 * as dollars. The sum itself stays exact in minor units; only the shown
 * conversion is a float.
 */
export function money(minor, currency, rate = null) {
  if (minor == null) return '—';
  if (currency === 'GHS') {
    const negative = minor < 0n;
    const abs = negative ? -minor : minor;
    return `${negative ? '-' : ''}GH₵ ${grouped((abs / 100n).toString())}.${(abs % 100n).toString().padStart(2, '0')}`;
  }
  return fromUsdc(Number(minor) / 1e8, rate);
}

/** The product's price in the tab's currency, in minor units, or null if it has none. */
export function priceFor(product, currency) {
  return currency === 'GHS'
    ? toMinor(product?.priceGhs, 'GHS')
    : toMinor(product?.priceUsdc, 'USDC');
}

/** Whether this item can go on a tab in this currency, and if not, why. */
export function sellable(product, currency) {
  if (product?.isAvailable === false) return { ok: false, why: 'Sold out' };
  const price = priceFor(product, currency);
  if (price == null || price <= 0n) {
    return { ok: false, why: currency === 'GHS' ? 'No cedi price set' : 'No price set' };
  }
  return { ok: true, why: null };
}

/** What a round of items comes to, before tax. */
export function roundSubtotal(lines, currency) {
  return lines.reduce((sum, line) => sum + (line.unit ?? 0n) * BigInt(line.quantity), 0n);
}

/** What is already on the tab, before tax, from the server's own lines. */
export function tabSubtotal(tab) {
  const currency = tabCurrency(tab);
  return (tab?.items || []).reduce((sum, item) => {
    const line = currency === 'GHS'
      ? toMinor(item.lineTotalGhs, 'GHS') ?? (toMinor(item.unitPriceGhs, 'GHS') ?? 0n) * BigInt(item.quantity || 0)
      : toMinor(item.lineTotalUsdc, 'USDC') ?? (toMinor(item.unitPriceUsdc, 'USDC') ?? 0n) * BigInt(item.quantity || 0);
    return sum + line;
  }, 0n);
}

/**
 * What tax the till will add, by the same rule the server closes with: the
 * business's default tax, to 8 places then to the pesewa, both half up.
 * An ESTIMATE for telling the guest what is due; the server's figure on the
 * close is the one that counts. null when the tax is not known here (the
 * person may not be allowed to read it), which is not the same as no tax.
 */
export function estimateTax(subtotal, preset) {
  if (preset === undefined) return null;      // not known
  if (preset === null) return 0n;             // known: the business charges none
  const value = toMinor(preset.value, 'USDC');  // 8-place exact, as the server parses it
  if (value == null) return null;
  if (preset.type === 'FLAT') return (value + 500_000n) / 1_000_000n;
  if (preset.type === 'PERCENTAGE') {
    const eightPlaces = (subtotal * value + 5_000n) / 10_000n;
    return (eightPlaces + 500_000n) / 1_000_000n;
  }
  return null;
}

/** Cash against what is due: enough or not, and the change. */
export function changeDue(cashText, due) {
  const cash = toMinor(cashText, 'GHS');
  if (cash == null) return { ok: false, cash: null, change: null };
  return { ok: cash >= due, cash, change: cash >= due ? cash - due : null };
}

/**
 * The table's own label ('Table 4', 'Counter 1', 'VIP Room'), as the business
 * named it. The tab list does not carry the label, only the table's id, so a
 * map of id to label can be passed. 'No table' for a tab opened without one.
 */
export function tableName(tab, labels) {
  const label = tab?.table?.label || (tab?.tableId && labels ? labels[tab.tableId] : null);
  if (label) return String(label);
  return tab?.tableId ? 'Table' : 'No table';
}

/**
 * Who the tab is for: '@username' for a guest with the Azaman app, or the
 * walk-in's own label (a name, or the table's) for a guest without it
 * (DineInTab.guestLabel, customer null). 'Guest' when neither was sent.
 */
export function guestName(tab) {
  if (tab?.customer?.username) return `@${tab.customer.username}`;
  if (tab?.guestLabel) return String(tab.guestLabel);
  return 'Guest';
}

/**
 * What a tab is called at the counter: its table, or for a walk-in with no
 * table the name it was opened with. The second line says who it is for,
 * unless that is the title already.
 */
export function tabTitle(tab, labels) {
  const table = tableName(tab, labels);
  if (table === 'No table' && isWalkIn(tab)) return { title: String(tab.guestLabel), who: 'Walk-in' };
  const who = guestName(tab);
  return { title: table, who: who === table ? (isWalkIn(tab) ? 'Walk-in' : who) : who };
}

/** A walk-in tab: no Azaman account, paid in cash at the till. */
export function isWalkIn(tab) {
  return !!tab && tab.customerId == null && !tab.customer && !!tab.guestLabel;
}

/**
 * Where a tab stands for the person at the counter:
 *   ASKED      the guest asked for the bill in the app
 *   BILL_SENT  the bill was sent to the guest's app and waits for them to pay
 *   OPEN       still being served
 *   DONE       paid, closed or cancelled: nothing more happens on it here
 */
export function tabState(tab) {
  if (tab?.status && tab.status !== 'OPEN' && tab.status !== 'FINALIZED') return 'DONE';
  if (tab?.status === 'FINALIZED') return 'BILL_SENT';
  if (tab?.billRequestedAt) return 'ASKED';
  return 'OPEN';
}

/** Whole minutes since the tab was opened. */
export function minutesOpen(tab, now = Date.now()) {
  const opened = tab?.openedAt ? new Date(tab.openedAt).getTime() : NaN;
  return Number.isFinite(opened) ? Math.max(0, Math.floor((now - opened) / 60_000)) : null;
}

/**
 * The kitchen ticket for one round. The kitchen takes items that are on the
 * menu (a product id); a line with none is left off the ticket and counted,
 * so the counter can say so. null when nothing on the round can be sent.
 */
export function kitchenTicket(tab, lines, { serverName, note, tableLabels } = {}) {
  const items = lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, quantity: l.quantity }));
  if (items.length === 0) return null;
  return {
    ...(tab?.locationId ? { locationId: tab.locationId } : {}),
    tableNumber: tableName(tab, tableLabels).slice(0, 20),
    ...(serverName ? { serverName: String(serverName).slice(0, 100) } : {}),
    ...(note && note.trim() ? { specialInstructions: note.trim().slice(0, 500) } : {}),
    items,
  };
}

// GET /api/dine-in/tabs answers { success, tabs }.
export function openTabsFrom(response) {
  if (Array.isArray(response?.tabs)) return response.tabs;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response)) return response;
  return [];
}

// GET /api/dine-in/tabs/:id answers { success, tab }.
export function tabFrom(response) {
  if (response?.tab && typeof response.tab === 'object') return response.tab;
  if (response?.id) return response;
  return null;
}

// GET /api/dine-in/guests and /guests/search answer { success, guests }.
export function guestsFrom(response) {
  return Array.isArray(response?.guests) ? response.guests.filter(Boolean) : [];
}

// Tables that asked for the bill first (longest waiting first), then the rest.
export function byBillRequest(tabs) {
  const asked = tabs.filter((t) => t.billRequestedAt)
    .sort((a, b) => new Date(a.billRequestedAt) - new Date(b.billRequestedAt));
  return [...asked, ...tabs.filter((t) => !t.billRequestedAt)];
}

// ── Shared bills ────────────────────────────────────────────────────────────
// Friends at one table share one tab: the person who scanned first is the
// host (tab.customer), later scanners are guests (tab.guests). Once the bill
// is sent to their app it can be split, and each part is paid in the app,
// sometimes by a friend in someone's name. GET /api/dine-in/tabs and
// /tabs/:id carry it as tab.guests, tab.sharedBill (money as cedi strings)
// and tab.sharedBillsEnabled (AZM-backend feat/shared-bills).

const at = (person) => (person?.username ? `@${person.username}` : 'A guest');

const SPLIT_WORDS = { WHOLE: 'One bill', EVEN: 'Split evenly', BY_ITEM: 'Split by item', CUSTOM: 'Custom amounts' };

/** Guests still at the table (not removed, not left). */
export function tableGuests(tab) {
  return (Array.isArray(tab?.guests) ? tab.guests : []).filter((g) => g && g.status === 'ACTIVE');
}

/** Who put a line on the tab, when more than one person is at the table. */
export function orderedBy(tab, item) {
  const guests = tableGuests(tab);
  if (!guests.length || item?.addedBy == null) return null;
  const id = Number(item.addedBy);
  if (tab?.customerId != null && Number(tab.customerId) === id) return at(tab.customer);
  const guest = (tab.guests || []).find((g) => Number(g.id) === id);
  return guest ? at(guest) : null;
}

/**
 * The table's shared bill, ready to show: each part with its state, and each
 * payment said the way the guest would ("Paid by @kofi for @ama").
 */
export function sharedBillOf(tab) {
  const bill = tab?.sharedBill;
  if (!bill || typeof bill !== 'object') return null;
  const shares = (bill.shares || []).map((s) => ({
    id: s.id,
    who: at(s.person),
    amount: toMinor(s.amountGhs, 'GHS'),
    paid: s.status === 'PAID',
    line: s.status !== 'PAID'
      ? 'To pay'
      : s.paidByFriend
        ? `Paid by ${at(s.paidBy)} for ${at(s.person)}`
        : 'Paid',
  }));
  const payments = (bill.payments || []).map((p) => ({
    id: p.id,
    receiptRef: p.receiptRef || null,
    amount: toMinor(p.amountGhs, 'GHS'),
    fee: toMinor(p.feeGhs, 'GHS'),
    business: toMinor(p.businessReceivesGhs, 'GHS'),
    line: p.onBehalf ? `Paid by ${at(p.paidBy)} for ${at(p.paidFor)}` : `Paid by ${at(p.paidBy)}`,
  }));
  return {
    split: SPLIT_WORDS[bill.splitMode] || 'One bill',
    total: toMinor(bill.totalGhs, 'GHS'),
    paid: toMinor(bill.paidGhs, 'GHS'),
    remaining: toMinor(bill.remainingGhs, 'GHS'),
    settled: bill.status === 'PAID',
    shares,
    payments,
  };
}

/**
 * A cedi table tab of an Azaman guest can have its bill sent to their app
 * (to split and pay there) while shared bills are switched on. A walk-in has
 * no app; it is closed with cash.
 */
export function canSendCediBill(tab) {
  return !!tab && tab.sharedBillsEnabled === true && tab.status === 'OPEN'
    && tabCurrency(tab) === 'GHS' && !isWalkIn(tab) && tab.customerId != null;
}
