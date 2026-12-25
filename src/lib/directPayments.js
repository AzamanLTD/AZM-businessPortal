// Payments customers make to the business outside Azaman, and what the business
// says about them: AZM-backend routes/outsidePaymentRoutes.js. One path for every
// kind of bill. The server decides who sees which payment and what can be done
// with it (`next`, `then`); nothing here works that out again.
import { useQuery } from '@tanstack/react-query';

import { request } from '@/lib/api';
import { minorToString, money, toMinor } from '@/lib/counterModel';
import { qk } from '@/lib/queryKeys';

const ROOT = '/api/external-payments/bills';
const at = (kind, id) => `${ROOT}/${kind}/${encodeURIComponent(id)}`;
const post = (body) => ({ method: 'POST', body: JSON.stringify(body) });

/** An answer this page can read, or an error: never an empty list for something else. */
const must = (answer, holds) => {
  if (!holds(answer)) throw new Error('The server answered in a shape this page does not know.');
  return answer;
};
const onePayment = async (asked) => must(await asked, (a) => Boolean(a?.payment?.kind && a.payment.state));

export const directPayments = {
  list: async (businessId, { status, sort, page = 0 }) => must(
    await request(`${ROOT}/business/${encodeURIComponent(businessId)}?${new URLSearchParams({ status, sort, page: String(page) })}`),
    (a) => Array.isArray(a?.payments),
  ),
  /** Only the payments of these bills (30 at most): what a page with a list of bills asks. */
  ofBills: async (businessId, kind, ids) => must(
    await request(`${ROOT}/business/${encodeURIComponent(businessId)}?${new URLSearchParams({ kind, ids: ids.join(',') })}`),
    (a) => Array.isArray(a?.payments),
  ),
  counts: async (businessId) => must(await request(`${ROOT}/business/${encodeURIComponent(businessId)}/counts`),
    (a) => Number.isInteger(a?.counts?.waiting) && Number.isInteger(a.counts.refundsOwed)).counts,
  one: async (kind, id) => (await onePayment(request(at(kind, id)))).payment,
  answer: (kind, id, body) => onePayment(request(`${at(kind, id)}/review`, post(body))),
  gaveBack: (kind, id, body) => onePayment(request(`${at(kind, id)}/refund/sent`, post(body))),
  history: async (kind, id) => must(await request(`${at(kind, id)}/history`), (a) => Array.isArray(a?.history)),
  picture: (kind, id, number, position) => request(`${at(kind, id)}/proof/${number}/pictures/${position}`, { asBlob: true, headers: { Accept: 'image/*' } }),
};

// ── The kinds of bill ───────────────────────────────────────────────────────
const KINDS = {
  INVOICE: { slug: 'invoice', word: 'Invoice', bill: (id) => ({ to: `/invoices?invoice=${encodeURIComponent(id)}`, label: 'Open the invoice' }) },
  TABLE: { slug: 'table', word: 'Table bill', bill: () => ({ to: '/dine-in', label: 'Open the tabs' }) },
  TABLE_SHARE: { slug: 'table-part', word: 'Part of a table bill', bill: () => ({ to: '/dine-in', label: 'Open the tabs' }) },
  ORDER: { slug: 'order', word: 'Order', bill: (id) => ({ to: `/orders/${encodeURIComponent(id)}`, label: 'Open the order' }) },
  STAY: { slug: 'stay', word: 'Booking', bill: () => ({ to: '/reservations', label: 'Open the bookings' }) },
  SEAT: { slug: 'seat', word: 'Seat', bill: () => ({ to: '/transit-manifests', label: 'Open the manifests' }) },
};
const kindOf = (kind) => KINDS[kind] || { slug: String(kind).toLowerCase(), word: 'Bill', bill: () => null };

/** The address of one payment on the "Payments to check" page. */
export const paymentPath = (kind, id) => `/payments/${kindOf(kind).slug}/${encodeURIComponent(id)}`;
/** The server's kind behind an address, or null. */
export const kindFromSlug = (slug) => Object.keys(KINDS).find((kind) => KINDS[kind].slug === slug) || null;
/** Where the bill itself is, as { to, label }, or null. */
export const billOf = (payment) => kindOf(payment.kind).bill(payment.id);

/** What it is for, for the shop: the server's title is written for the customer when it is a part. */
export const titleOf = (payment) => (payment.kind === 'TABLE_SHARE' ? KINDS.TABLE_SHARE.word : payment.title || kindOf(payment.kind).word);
export const customerOf = (payment) => payment.customer?.displayName || payment.customer?.username || 'A customer';
export const latestOf = (payment) => payment.attempts?.at(-1) ?? null;
export const keyOf = (payment) => `${payment.kind}:${payment.id}`;

// ── Amounts: exact strings from the server, never a float ───────────────────
export const cedis = (value) => money(toMinor(value, 'GHS'), 'GHS');

/** What a person typed, as the exact string the server takes ("12.50"), or null. */
export function typedAmount(text) {
  const minor = toMinor(String(text ?? '').replace(/[,\s]/g, ''), 'GHS');
  return minor !== null && minor > 0n ? minorToString(minor, 'GHS') : null;
}

/** One amount against another: { side: 'SAME' | 'LESS' | 'MORE', by: 'GH₵ 5.00' }, or null when one is not known. */
export function compare(amount, against) {
  const a = toMinor(amount, 'GHS');
  const b = toMinor(against, 'GHS');
  if (a === null || b === null) return null;
  if (a === b) return { side: 'SAME', by: null };
  return { side: a < b ? 'LESS' : 'MORE', by: money(a < b ? b - a : a - b, 'GHS') };
}

// ── Words ───────────────────────────────────────────────────────────────────
const STATES = {
  WAITING: { label: 'To check', tone: 'hold' },
  PROBLEM: { label: 'Not settled', tone: 'stop' },
  PAID: { label: 'Money came', tone: 'go' },
  REFUND: { label: 'Give money back', tone: 'hold' },
  REFUNDED: { label: 'Given back', tone: 'neutral' },
  TO_PAY: { label: 'Not paid yet', tone: 'neutral' },
  CLOSED: { label: 'Closed', tone: 'neutral' },
};
/** How a payment reads in one word or two. A part that goes back leaves it "Money came" and says so beside it. */
export function stateOf(payment) {
  if (payment.refund?.missing) return { label: 'Did not arrive', tone: 'stop' };
  if (payment.state === 'REFUND' && payment.refund?.state === 'SENT') return { label: 'Sent back', tone: 'neutral' };
  return STATES[payment.state] || { label: 'Unknown', tone: 'neutral' };
}

export const METHODS = [{ value: 'MOMO', label: 'Mobile money' }, { value: 'BANK', label: 'Bank' }, { value: 'CASH', label: 'Cash' }];
export const methodOf = (method) => METHODS.find((m) => m.value === method)?.label || null;

const FIELDS = {
  amount: 'the amount', transactionId: 'the transaction ID', reference: 'the reference', senderName: 'the name', senderNumber: 'the number they paid from',
  receiverName: 'the name they paid', receiverNumber: 'the number they paid', network: 'the network', paidAt: 'the time',
};
/** The fields the customer said they did not have, or typed by hand, as words. */
export const fieldWords = (fields) => (fields || []).map((f) => FIELDS[f]).filter(Boolean).join(', ');

/** What the shop said was wrong, as said to the customer. */
export function problemWords(problem) {
  if (!problem) return '';
  const what = {
    NOT_RECEIVED: 'The money did not come.',
    LESS: `Only ${cedis(problem.received)} came.`,
    MORE: `${cedis(problem.received)} came, which is more than was owed.`,
    OTHER: 'Something was not right.',
  }[problem.reason] || 'Something was not right.';
  return problem.note ? `${what} ${problem.note}` : what;
}

/**
 * Who had already answered, when somebody else got there first:
 * "Kofi already answered this at 12:31: Money came."
 */
export function answeredBy(payment, me, time) {
  const latest = latestOf(payment);
  if (!latest) return 'This payment changed. Read it again before you answer.';
  if (payment.state === 'WAITING') return 'The customer sent something new. Read it again before you answer.';
  const who = latest.reviewedBy?.id === me ? 'You' : latest.reviewedBy?.name || 'Someone at the business';
  const said = latest.problem ? problemWords(latest.problem) : 'the money came.';
  return `${who} already answered this${latest.reviewedAt ? `, ${time(latest.reviewedAt)}` : ''}: ${said.charAt(0).toLowerCase()}${said.slice(1)}`;
}

/** Refusals that mean: what is on the screen is not how it stands any more. */
export const isOutOfDate = (error) => error?.statusCode === 409 && ['STALE_RECORD', 'ALREADY_PAID', 'REFUND_OPEN', 'BILL_CHANGED', 'BILL_CLOSED'].includes(error.code);
/** The server does not show this person any payment (or this one). Its 404 has a code; a missing route has none. */
export const isNotForMe = (error) => error?.statusCode === 404 && error.code === 'NOT_FOUND';

// ── What waits, for the menu and the overview ───────────────────────────────
/**
 * How many payments wait for this person, or undefined. The server alone knows
 * who may see payments (rights, or a branch the owner named them for), so it is
 * asked once for anybody and not again after a no.
 */
export function usePaymentCounts(businessId, { enabled = true } = {}) {
  return useQuery({
    queryKey: qk.payments.counts(businessId),
    queryFn: () => directPayments.counts(businessId),
    enabled: Boolean(businessId) && enabled,
    staleTime: 20_000,
    refetchInterval: (query) => (isNotForMe(query.state.error) ? false : 60_000),
    retry: false,
    placeholderData: () => undefined,
  });
}
/** Any of these and the server shows this person payments of some kind of bill. A branch the owner named them for counts too, and only the server knows it. */
export const PAYMENT_RIGHTS = ['orders.manage', 'invoices.manage', 'reservations.manage', 'transit.counter.sell', 'transit.trips.manage'];
export const toDo = (counts) => (counts ? counts.waiting + counts.refundsOwed : undefined);

/** "12:31" today, "24 Dec, 12:31" before that; "—" when there is no time. */
export function moment(iso) {
  const time = iso ? new Date(iso) : null;
  if (!time || Number.isNaN(time.getTime())) return '—';
  const clock = time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (time.toDateString() === new Date().toDateString()) return clock;
  const sameYear = time.getFullYear() === new Date().getFullYear();
  return `${time.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })}, ${clock}`;
}

/** Today as the server's date fields want it, by this person's own clock. */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const DONE = {
  ISSUED: 'The bill was sent', DETAILS_SHOWN: 'Saw where to pay', PROOF_SENT: 'Sent proof', LATE_PROOF_SENT: 'Said they had already paid',
  NUDGED: 'Reminded you', CONFIRMED: 'Said the money came', PROBLEM: 'Said something was wrong', RELEASED: 'Let go, not paid in time',
  REFUND_OWED: 'Money has to go back', REFUND_SENT: 'Said the money was sent back', REFUND_RECEIVED: 'Has the money back', REFUND_MISSING: 'Said it did not arrive',
};
/** One line of a payment's history, in words. Actor 0 is Azaman itself. */
export const historyLine = (entry) => ({
  what: DONE[entry.action] || String(entry.action || '').replace(/_/g, ' ').toLowerCase(),
  who: entry.actor === 0 ? 'Azaman' : entry.username || 'Someone',
  amount: entry.amount ? cedis(entry.amount) : null,
  at: moment(entry.at),
});

/** The bills behind payments, as the pages that show them ask for them. */
const BILL_ROOTS = [
  'order', 'orders', 'orders-stats', 'biz-invoice', 'biz-invoices', 'invoice-stats', 'openTabs', 'dineInTab', 'reservations', 'reservation-stats',
  'transit', 'transit-manifest', 'transit-ops-trips',
];
export const refreshBills = (qc) => BILL_ROOTS.forEach((root) => qc.invalidateQueries({ queryKey: [root] }));
