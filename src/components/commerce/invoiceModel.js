/**
 * What the Invoices page knows about invoices, kept apart from how it draws
 * them: the four states the server has, how a list is walked, and how typed
 * figures are read before they are sent.
 *
 * The enum is InvoiceStatus (schema.prisma): DRAFT | SENT | PAID | VOIDED.
 * Nothing else is a state, and an unknown one is shown as itself, never as a
 * draft.
 */
import { moneyIn, toNumber } from '@/lib/commerceMoney';

/** The server's own list of who may read invoices (businessInvoiceController INVOICE_READ). */
export const READ_RIGHTS = ['invoices.view', 'invoices.manage'];

export const STATUS = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  SENT: { label: 'Sent', tone: 'hold' },
  PAID: { label: 'Paid', tone: 'go' },
  VOIDED: { label: 'Voided', tone: 'stop' },
};

export const statusOf = (status) => STATUS[status] || { label: status ? String(status) : 'Unknown', tone: 'neutral' };

/** What an invoice in this state can still be told or done to (businessInvoiceService). */
export const canSend = (invoice) => invoice?.status === 'DRAFT';
export const canEmail = (invoice) => invoice?.status === 'DRAFT' || invoice?.status === 'SENT';
export const canVoid = (invoice) => invoice?.status === 'DRAFT' || invoice?.status === 'SENT';

/** The ways a customer can pay the shop directly, in the server's own keys. */
export const PAID_BY = { CASH: 'Cash', MOMO: 'MoMo', BANK: 'Bank' };

export const TABS = [
  { value: 'ALL', label: 'All' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SENT', label: 'Sent' },
  { value: 'PAID', label: 'Paid' },
  { value: 'VOIDED', label: 'Voided' },
  { value: 'RECURRING', label: 'Repeating' },
];

export const INTERVALS = [
  { value: 'DAILY', label: 'Every day' },
  { value: 'WEEKLY', label: 'Every week' },
  { value: 'MONTHLY', label: 'Every month' },
  { value: 'QUARTERLY', label: 'Every quarter' },
  { value: 'YEARLY', label: 'Every year' },
];
export const intervalWords = (value) => INTERVALS.find((i) => i.value === value)?.label || String(value || '');

// ── The day to pay by ───────────────────────────────────────────────────────
// A day with no time, kept as Ghana's (which is UTC): '2026-12-31'.
export const dayIn = (days, now = new Date()) => new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);

/** { day, late } while the invoice waits to be paid and has a day; else null. Late is after that day. */
export function dueOf(invoice, now = new Date()) {
  const day = String(invoice?.dueDate || '').slice(0, 10);
  if (invoice?.status !== 'SENT' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return { day, late: day < dayIn(0, now) };
}

// ── The list ────────────────────────────────────────────────────────────────
// The server gives 50 an answer at most and says whether there is more
// (businessInvoiceService.listInvoicesForBusiness), so the whole list is
// walked page by page, up to a sane bound. `complete` is false when the bound
// was reached: the page then says plainly that older ones are not loaded.
export const PAGE_SIZE = 50;
export const MAX_PAGES = 12;

export async function wholeInvoiceList(api, status) {
  const all = [];
  let cursor;
  let complete = true;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await api.list({ limit: PAGE_SIZE, ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) });
    all.push(...(answer?.invoices || []));
    if (!answer?.hasMore || !answer?.nextCursor) { complete = true; break; }
    cursor = answer.nextCursor;
    complete = false;
  }
  return { invoices: all, complete };
}

// ── Money, in the invoice's own currency ────────────────────────────────────
// A cedi invoice (currency 'GHS') keeps its money in the *Ghs columns on the
// invoice, its lines and its taxes, and leaves the dollar ones at 0.
const isCedi = (invoice) => invoice?.currency === 'GHS';

/** A line's unit price or line total: field is 'unitPrice' or 'lineTotal'. */
export const lineMoney = (invoice, line, field) => (isCedi(invoice) ? moneyIn('GHS', line?.[`${field}Ghs`]) : moneyIn('USDC', line?.[field]));
/** What one tax line came to. */
export const taxMoney = (invoice, tax) => (isCedi(invoice) ? moneyIn('GHS', tax?.computedAmountGhs) : moneyIn('USDC', tax?.computedAmount));

// ── Typed figures ───────────────────────────────────────────────────────────
// The server takes exact decimals: a price up to 8 places, a tax value up to 4,
// a quantity that is a whole number of at least 1 (utils/exactInvoiceMath.js).
// A typed figure that is not one is said so, not quietly turned into another.
const PRICE = /^(?:\d+(?:\.\d{1,8})?|\.\d{1,8})$/;
const TAX_VALUE = /^(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/;
const QUANTITY = /^[1-9]\d{0,8}$/;

/** The price exactly as typed (a string, so no float noise reaches the server), or null. */
export const parsePrice = (text) => { const s = String(text ?? '').trim(); return PRICE.test(s) ? s : null; };
export const parseTaxValue = (text) => { const s = String(text ?? '').trim(); return TAX_VALUE.test(s) ? s : null; };
export const parseQuantity = (text) => { const s = String(text ?? '').trim(); return QUANTITY.test(s) ? Number(s) : null; };

/** The bill as the form shows it while it is being written (the server works out the real one). */
export function previewTotals(lines, taxes) {
  const lineTotals = lines.map((l) => (parseQuantity(l.quantity) ?? 0) * (toNumber(parsePrice(l.unitPrice)) ?? 0));
  const subtotal = lineTotals.reduce((sum, n) => sum + n, 0);
  const taxAmounts = taxes.map((t) => {
    const v = toNumber(parseTaxValue(t.value)) ?? 0;
    return t.type === 'PERCENTAGE' ? subtotal * (v / 100) : v;
  });
  const taxTotal = taxAmounts.reduce((sum, n) => sum + n, 0);
  return { lineTotals, subtotal, taxAmounts, taxTotal, billTotal: subtotal + taxTotal };
}

/** A saved preset as a tax line in the form. */
export const taxLineFromPreset = (preset) => ({ name: preset.name, type: preset.type === 'FLAT' ? 'FLAT' : 'PERCENTAGE', value: String(toNumber(preset.value) ?? '') });

/** The words for a failed request that has a message worth showing, with a plain fallback. */
export const whyFailed = (error, fallback = 'The server did not say why.') => {
  const text = String(error?.message || '').trim();
  // Prisma's own text (a server fault) is long and carries code; it is not for a person to read.
  if (!text || text.includes('Invalid `prisma') || text.length > 220) return fallback;
  return text;
};
