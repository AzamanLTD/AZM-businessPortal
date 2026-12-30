// The store's orders after checkout, as the backend reads them
// (routes/shopFulfilmentRoutes.js, GET /api/business-os/shop/orders).
//
// Each order arrives with:
//   fulfilment  'PICKUP' | 'DELIVERY'
//   stage       null | 'ACCEPTED' | 'PACKED' | 'READY' | 'OUT_FOR_DELIVERY' | 'HANDED_OVER'
//   nextStages  the steps staff may move it to (never HANDED_OVER)
//   canHandOver whether this is a workable, accepted order
//   pickupLocked whether the customer must first renew the code
//   payment     'PAID' (held by Azaman) | 'AT_STORE' | 'WAITING'
//   currency/amount  cedis only; null for an order kept in USDC
//   paymentState  'NOT_PAID' | 'PROOF_TO_CHECK' | 'CONFIRMED' for money paid outside Azaman
//   canStepBack, stageBefore  the step a wrong tap goes back to; null is "new" again
//   branch, branchNeeded      who packs it, and whether nobody has said yet
// The pickup code is never in these reads: staff ask the customer for it.

import { fmtGhs } from './cedi';

export const SHOP_RIGHTS_READ = ['orders.view', 'orders.manage'];
export const SHOP_RIGHTS_WORK = ['orders.manage'];
export const SHOP_RIGHTS_GIVE_BACK = ['orders.refund'];
export const SHOP_SETTINGS_WORK = ['retail.manage', 'storefront.manage'];

const STAGE_WORDS = {
  ACCEPTED: 'Accepted',
  PACKED: 'Packed',
  READY: 'Ready for pickup',
  OUT_FOR_DELIVERY: 'Out for delivery',
  HANDED_OVER: 'Handed over',
};

const ACTION_WORDS = {
  ACCEPTED: 'Accept',
  PACKED: 'Mark packed',
  READY: 'Ready for pickup',
  OUT_FOR_DELIVERY: 'Send out',
};

export const stageWord = (stage) => (stage ? STAGE_WORDS[stage] || stage : 'New');
export const actionWord = (stage) => ACTION_WORDS[stage] || stage;

/** The board's lanes, left to right. A ready pickup and an order out for delivery share the last one. */
export const LANES = [
  { key: 'NEW', title: 'New', match: (o) => !o.stage },
  { key: 'ACCEPTED', title: 'Accepted', match: (o) => o.stage === 'ACCEPTED' },
  { key: 'PACKED', title: 'Packed', match: (o) => o.stage === 'PACKED' },
  { key: 'WAITING', title: 'Ready or on the way', match: (o) => o.stage === 'READY' || o.stage === 'OUT_FOR_DELIVERY' },
];

export function laneOf(order) {
  return LANES.find((lane) => lane.match(order))?.key || 'NEW';
}

/** What waits, in words: "2 to accept, 1 to pack". Nothing waiting is ''. */
export function waitingWords(orders) {
  const words = { NEW: 'to accept', ACCEPTED: 'to pack', PACKED: 'packed', WAITING: 'ready or on the way' };
  return LANES.map(({ key }) => [orders.filter((o) => laneOf(o) === key).length, words[key]])
    .filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', ');
}

/** The one next step staff are offered first: the nearest one. */
export function nextStep(order) {
  return Array.isArray(order.nextStages) && order.nextStages.length ? order.nextStages[0] : null;
}

export function paymentWord(order) {
  if (order.awaitingShop && order.status === 'AWAITING_PAYMENT') return 'Accept before payment';
  if (order.payment === 'PAID') return 'Paid';
  if (order.paymentState === 'CONFIRMED') return 'Paid to you';
  if (order.paymentState === 'PROOF_TO_CHECK') return 'Payment to check';
  if (order.payment === 'AT_STORE') return 'Pay at the store';
  return 'Awaiting payment';
}

export function moneyWord(order) {
  if (order.currency === 'GHS' && order.amount != null) return fmtGhs(order.amount);
  return null;
}

export function addressLine(address) {
  if (!address) return null;
  return [address.line1, address.area, address.city].filter(Boolean).join(', ') || null;
}

/** Whether the store may cancel it here: not once handed over, nor when Azaman holds the money (a refund from the order). */
export const mayCancel = (order) => (order.canHandOver === true || (order.awaitingShop === true && nextStep(order) === 'ACCEPTED')) && order.payment !== 'PAID';

const WHAT_IS_WRONG = {
  DAMAGED: 'It came damaged',
  WRONG_ITEM: 'It is the wrong item',
  MISSING_ITEM: 'Something is missing',
  NOT_AS_DESCRIBED: 'It is not as described',
  NOT_RECEIVED: 'It never arrived',
  OTHER: 'Something else is wrong',
};
export const problemWhat = (problem) => WHAT_IS_WRONG[problem.what] || 'Something is wrong';
export const problemWant = (problem) => (problem.wants === 'MONEY_BACK' ? 'Wants the money back' : 'Wants another one');

/** What is wrong with a typed amount of cedis to give back, or null. The server checks it against what was paid. */
export function moneyBackProblem(text) {
  const typed = String(text ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(typed) || Number(typed) <= 0) return 'Type the amount in cedis, for example 25.50.';
  return null;
}

/** The sizes staff must choose between when something is handed out, or null when it is not counted by size. */
export const sizesToChoose = (product) => (Array.isArray(product.stockBySize) && product.stockBySize.length ? product.stockBySize : null);

/** A typed six-digit code, or the text a QR scanner types (azaman-pickup:v1:<order>:<code>). */
export function readCode(raw) {
  const text = String(raw ?? '').trim();
  if (text.startsWith('azaman-pickup:v1:')) {
    const cut = text.lastIndexOf(':');
    const orderId = text.slice('azaman-pickup:v1:'.length, cut);
    const code = text.slice(cut + 1);
    return orderId && /^\d{6}$/.test(code) ? { kind: 'qr', text, orderId } : null;
  }
  const digits = text.replace(/\s+/g, '');
  return /^\d{6}$/.test(digits) ? { kind: 'code', text: digits } : null;
}

/** What a refusal from the server says to the person at the counter. */
export function handoverRefusal(err) {
  const code = err?.data?.code || err?.code;
  switch (code) {
    case 'PICKUP_CODE_MISMATCH': return 'That code does not match this order. Ask the customer to show it again.';
    case 'PICKUP_CODE_WRONG_ORDER': return 'That QR is for a different order.';
    case 'PICKUP_CODE_REQUIRED': return 'Enter the six-digit code or scan the customer’s QR.';
    case 'PAYMENT_NOT_COLLECTED': return 'This order is paid at the store. Take the payment, then tick that you have.';
    case 'ALREADY_HANDED_OVER': return 'This order was already handed over.';
    case 'ORDER_NOT_PAID': return 'This order is not paid yet.';
    case 'PICKUP_LOCKED': return 'Pickup code locked. Ask the customer to get a new code in the app.';
    case 'ORDER_CHANGED': return 'This order changed. Check the order and ask for the current code.';
    case 'RECEIPT_REQUIRED': return 'An authorised reviewer must confirm receipt before handover.';
    default: return err?.message || 'The order could not be handed over.';
  }
}
