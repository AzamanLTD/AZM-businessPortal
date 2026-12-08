/**
 * The till's ways to be paid, and the Azaman QR sale, as the server answers
 * them (routes/businessOSPosRoutes.js, Shop stage 5 contract):
 *
 *   GET  /api/business-os/pos/settlement   { available, currency:'GHS', methods:['CASH'?,'AZAMAN_QR'?],
 *                                            why:{ cash: 'OFF_PLATFORM'|'OFF_ADMIN'|'OFF_BUSINESS'|null,
 *                                                  qr: 'OFF_PLATFORM'|'OFF_BUSINESS'|null } }
 *   GET  /api/business-os/pos/settings     { settings:{cash,qr}, allowed:{cash,qr} }   orders.view | orders.manage
 *   PATCH /api/business-os/pos/settings    { cash?, qr? } → same shape   retail.manage | storefront.manage | settings.manage
 *   POST /api/business-os/pos/qr-sale      { items:[{productId,quantity}], idempotencyKey, locationId? } → { sale }
 *   GET  /api/business-os/pos/qr-sale/:id  { sale: {…, status:'WAITING'|'PAID'|'EXPIRED'|'CANCELLED', paidAt, customerName} }
 *   POST /api/business-os/pos/qr-sale/:id/cancel → { sale }
 *   GET  /api/business-os/retail/products/lookup?barcode=|?sku=  the product row (flat), with priceGhs,
 *                                            stockQty, isAvailable, locationId; 404 when nothing matches
 *
 * Every amount is cedis. The customer pays from their cedi wallet; the till
 * never shows another currency.
 */
import { request } from '@/lib/apiCore';

/** The rights the server reads the till's own settings for, and changes them for. */
export const TILL_SETTINGS_READ = ['orders.view', 'orders.manage'];
export const TILL_SETTINGS_WRITE = ['retail.manage', 'storefront.manage', 'settings.manage'];
/** How often the till asks whether the customer has paid. */
export const POLL_MS = 2000;

/**
 * The ways this till can be paid now. An older server sends `methods` without
 * `why`; one older still sends no `methods`, and a till that is open then
 * takes cash, as it always did.
 */
export function tillMethods(settlement) {
  if (!settlement) return { known: false, cash: true, qr: false, why: { cash: null, qr: null } };
  const methods = Array.isArray(settlement.methods) ? settlement.methods : (settlement.available ? ['CASH'] : []);
  return {
    known: true,
    cash: methods.includes('CASH'),
    qr: methods.includes('AZAMAN_QR'),
    why: { cash: settlement.why?.cash ?? null, qr: settlement.why?.qr ?? null },
  };
}

/** Why a way to pay is off, in words a cashier can act on. */
export function whyOff(method, code) {
  const name = method === 'cash' ? 'Cash' : 'Azaman pay';
  switch (code) {
    case 'OFF_PLATFORM':
      return method === 'cash'
        ? 'Cash at the till is not switched on by Azaman yet.'
        : 'Azaman pay at the till is not switched on by Azaman yet.';
    case 'OFF_ADMIN':
      return 'Azaman has turned off cash at the till for this business. Contact Azaman support to ask why.';
    case 'OFF_BUSINESS':
      return `${name} at the till is turned off in this business's till settings.`;
    default:
      return `${name} is not open at this till.`;
  }
}

/** Words for the server's refusals of a till sale. */
export function tillRefusal(err) {
  switch (err?.code) {
    case 'POS_CASH_OFF': return 'Cash is not taken at this till right now. Nothing was recorded.';
    case 'POS_QR_OFF': return 'Azaman pay is not open at this till right now. Nothing was recorded.';
    case 'POS_INSUFFICIENT_STOCK': return `There is not enough stock. ${err.message || ''}`.trim();
    case 'GHS_PRICE_UNAVAILABLE': return err.message || 'An item has no cedi price. Nothing was recorded.';
    default: return err?.message || 'The sale could not be started.';
  }
}

/**
 * Asks the server for the product with this barcode, or failing that this
 * SKU. Answers the product row, or null when neither matches.
 */
export async function lookupProduct(code, locationId = null) {
  const text = String(code || '').trim();
  if (!text) return null;
  const branch = locationId ? `&locationId=${encodeURIComponent(locationId)}` : '';
  for (const key of ['barcode', 'sku']) {
    try {
      const answer = await request(`/api/business-os/retail/products/lookup?${key}=${encodeURIComponent(text)}${branch}`);
      const product = answer?.product || answer;
      if (product?.id) return product;
    } catch (err) {
      if (err?.statusCode !== 404) throw err;
    }
  }
  return null;
}

export const tillApi = {
  settings: () => request('/api/business-os/pos/settings'),
  saveSettings: (patch) => request('/api/business-os/pos/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  createQrSale: (body) => request('/api/business-os/pos/qr-sale', { method: 'POST', body: JSON.stringify(body) }),
  qrSale: (id) => request(`/api/business-os/pos/qr-sale/${encodeURIComponent(id)}`),
  cancelQrSale: (id) => request(`/api/business-os/pos/qr-sale/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
};

/** Minutes and seconds left until `expiresAt`, as "9:41"; "0:00" once past. */
export function timeLeft(expiresAt, now = Date.now()) {
  const ms = Math.max(0, new Date(expiresAt).getTime() - now);
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
