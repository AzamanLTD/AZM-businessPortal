/**
 * The basket on the customer's phone while the till rings it up (AZM-backend
 * docs/till-on-the-phone.md). The till sends items, never prices, and only a
 * person with orders.manage may. It is never a sale: POST /pos/order is, with
 * or without a customer watching.
 */
import { request } from './apiCore';

const at = (id, rest = '') => `/api/business-os/pos/live/${encodeURIComponent(id)}${rest}`;

export const tillLive = {
  /** `code`: six digits, the scanned QR, or an Azaman number. */
  connect: (code) => request('/api/business-os/pos/live', { method: 'POST', body: JSON.stringify({ code }) }),
  read: (id) => request(at(id)),
  /** The whole basket as it is now; `change` goes up by one each time. */
  change: (id, items, change) => request(at(id), { method: 'PUT', body: JSON.stringify({ items, change }) }),
  /** `keepalive`: the page may be closing. */
  letGo: (id) => request(at(id, '/let-go'), { method: 'POST', keepalive: true }),
};

/** A cart as the sale and the live basket send it (posOrderService: `quantity`, an integer from 1 to 50). */
export const saleItems = (cart) => (cart || []).map((i) => ({
  productId: i.id, quantity: i.qty, ...(i.selection ? { selection: i.selection } : {}),
}));

/** Whether a scan is a customer's phone and never a product: the shopping code's QR, or a person's own. */
export const isCustomerQr = (text) => /^azaman:\/\/(shop|id)\//i.test(String(text ?? '').trim());
/** An Azaman number as it is written on somebody's profile. */
export const isAzamanNumber = (text) => /^AZM-\d{9}$/i.test(String(text ?? '').trim());
