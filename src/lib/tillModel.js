/**
 * The till's rules, with no screen in them.
 *
 * A till sale is cash, in cedis, with no tab. The server decides everything
 * that is money: it prices each line from the product's confirmed cedi
 * price, adds the business's tax, checks the cash and answers with the
 * figures it recorded. The till sends what was picked and the cash handed
 * over, and shows the server's figures as the receipt. It never sends a
 * price or a total.
 *
 * Money is whole pesewas in BigInt (see counterModel.js).
 */

import { minorToString, toMinor } from './counterModel';
import { checkoutIntentFingerprint } from './posCheckout';

// GET /api/business-os/pos/settlement → { success, available, currency, methods }
// Whether the till can take a sale at all. A server that does not have the
// route yet (404), or says available: false, cannot: the till then offers no
// sale rather than one that will be refused.
export function readSettlement(response) {
  const methods = Array.isArray(response?.methods) ? response.methods : [];
  const available = response?.available === true && response?.currency === 'GHS' && methods.includes('CASH');
  return { available, currency: available ? 'GHS' : null, methods: available ? methods : [] };
}

/** The lines on the cart, as whole pesewas. */
export function cartSubtotal(cart) {
  return cart.reduce((sum, line) => sum + BigInt(line.pricePesewas) * BigInt(line.qty), 0n);
}

export function cartCount(cart) {
  return cart.reduce((n, line) => n + line.qty, 0);
}

/**
 * Cash typed on the pad → the exact string the server takes ('20.00'), or
 * null when it is not an amount in cedis (the server refuses more than two
 * decimal places).
 */
export function cashToSend(cashText) {
  const minor = toMinor(String(cashText ?? '').trim(), 'GHS');
  return minor == null || minor <= 0n ? null : minorToString(minor, 'GHS');
}

/** The body of POST /pos/order. What was picked and the cash: no price, no total. */
export function saleRequest(cart, cashText, idempotencyKey) {
  return {
    items: cart.map((line) => ({ productId: line.id, qty: line.qty })),
    paymentMethod: 'CASH',
    cashGiven: cashToSend(cashText),
    idempotencyKey,
    source: 'POS',
  };
}

/**
 * One key per sale, kept until that sale is settled. The same cart and cash
 * asked again (a lost answer, a double tap) sends the same key and the server
 * replays the first sale; a changed cart or cash is a different sale with a
 * new key. `intent` is the last { key, fingerprint } or null.
 */
export function saleIntent(intent, { cart, cashText, businessProfileId }, mint = () => crypto.randomUUID()) {
  const fingerprint = checkoutIntentFingerprint({
    cart, paymentMethod: 'CASH', cashGiven: cashToSend(cashText), source: 'POS', businessProfileId,
  });
  return intent && intent.fingerprint === fingerprint ? intent : { key: mint(), fingerprint };
}

/**
 * The server's answer to a sale, as the receipt. null when the answer names
 * no order: no order means nothing was recorded, and no receipt is drawn.
 * A sale recorded before the till moved to cedis replays in USDC; its
 * amounts are then read in that currency and never relabelled.
 */
export function readSale(response) {
  const order = response?.order;
  if (!response?.success || !order?.id) return null;
  const currency = response.currency === 'USDC' ? 'USDC' : 'GHS';
  const amount = (v) => toMinor(v, currency);
  return {
    orderId: order.id,
    orderRef: order.orderRef || null,
    currency,
    replayed: response.duplicate === true,
    subtotal: amount(response.computedSubtotal),
    tax: amount(response.computedTax),
    total: amount(response.computedGrand),
    cash: amount(order.cashReceived),
    change: amount(response.change),
    lines: (Array.isArray(response.lines) ? response.lines : []).map((l) => ({
      productId: l.productId, name: l.name, quantity: Number(l.quantity) || 0,
      unit: amount(l.unitPrice), total: amount(l.lineTotal),
    })),
  };
}

/**
 * What a refusal means for the person at the till. Every one of these wrote
 * nothing on the server, except `unknown`: no answer at all, where the sale
 * may or may not have been recorded.
 *
 * @returns {{ kind: string, title: string, detail: string, recorded: 'no'|'unknown' }}
 */
export function explainRefusal(error) {
  const body = error?.body || {};
  const cedis = (v) => {
    const minor = toMinor(v, 'GHS');
    return minor == null ? null : `GH₵ ${minorToString(minor, 'GHS')}`;
  };
  if (error?.statusCode == null) {
    return {
      kind: 'unknown', recorded: 'unknown',
      title: 'We did not hear back',
      detail: 'This sale may or may not have been recorded. Press the button again without changing anything: the till sends the same sale and it is never recorded twice.',
    };
  }
  switch (error.code) {
    case 'POS_INSUFFICIENT_CASH': {
      const due = cedis(body.required); const short = cedis(body.shortBy);
      return { kind: 'cash', recorded: 'no', title: 'That is not enough cash',
        detail: due && short ? `With tax the total is ${due}. It is short by ${short}. Nothing was recorded.` : 'With tax the total is more than the cash entered. Nothing was recorded.' };
    }
    case 'GHS_PRICE_UNAVAILABLE': {
      const names = (Array.isArray(body.products) ? body.products : []).map((p) => p?.name).filter(Boolean);
      return { kind: 'price', recorded: 'no', title: 'An item has no cedi price',
        detail: `${names.length ? `${names.join(', ')}: no confirmed cedi price.` : 'An item on the sale has no confirmed cedi price.'} Take it off the sale, or set its price in Products. Nothing was recorded.` };
    }
    case 'POS_INSUFFICIENT_STOCK':
      return { kind: 'stock', recorded: 'no', title: 'Not enough in stock',
        detail: `${body.name ? `${body.name}: there` : 'There'} is not enough in stock for this sale. Nothing was recorded.` };
    case 'POS_SETTLEMENT_NOT_ENABLED':
      return { kind: 'closed', recorded: 'no', title: 'The till cannot take a sale yet',
        detail: 'The server is not ready to record till sales. Nothing was recorded and no payment should be taken through the till.' };
    case 'GHS_OPTION_PRICE_UNAVAILABLE':
    case 'POS_TIP_UNSUPPORTED':
    case 'POS_PAYMENT_METHOD_UNSUPPORTED':
    case 'POS_VALIDATION_ERROR':
      return { kind: 'refused', recorded: 'no', title: 'The sale was refused', detail: `${error.message || 'The server refused this sale.'} Nothing was recorded.` };
    default:
      if (error.statusCode === 403) {
        return { kind: 'right', recorded: 'no', title: 'You cannot take payment', detail: 'Taking a sale needs the right to manage orders. Nothing was recorded.' };
      }
      if (error.statusCode === 429) {
        return { kind: 'busy', recorded: 'no', title: 'Too many requests', detail: 'The server asked the till to slow down. Wait a moment and press the button again. Nothing was recorded.' };
      }
      return { kind: 'failed', recorded: 'no', title: 'The sale did not go through', detail: `${error.message || 'The server could not record it.'} Nothing was recorded.` };
  }
}

/**
 * The number pad, as text: digits, one point, two decimal places at most.
 * Keys: '0'-'9', '00', '.', 'back', 'clear'.
 */
export function padPress(text, key) {
  const current = String(text ?? '');
  if (key === 'clear') return '';
  if (key === 'back') return current.slice(0, -1);
  if (key === '.') return current.includes('.') ? current : (current === '' ? '0.' : `${current}.`);
  if (!/^\d+$/.test(key)) return current;
  const [whole, frac] = current.split('.');
  if (frac !== undefined) {
    const next = (frac + key).slice(0, 2);
    return `${whole}.${next}`;
  }
  if (whole.length + key.length > 9) return current;       // nine figures of cedis is enough for a till
  const joined = (whole === '0' ? '' : whole) + key;
  return joined.replace(/^0+(?=\d)/, '') || '0';
}

/** A product as the till can sell it, or why not. */
export function tillSellable(product) {
  if (product.isAvailable === false) return { ok: false, why: 'Sold out' };
  if (product.stockQuantity === 0) return { ok: false, why: 'Out of stock' };
  if (!product.priceAvailable || !(product.pricePesewas > 0)) return { ok: false, why: 'No cedi price set' };
  return { ok: true, why: null };
}

/** How many more of this product the cart can take: tracked stock, and the server's 50 a line. */
export function roomFor(product, inCart) {
  const cap = product.stockQuantity == null ? 50 : Math.min(50, product.stockQuantity);
  return Math.max(0, cap - inCart);
}
