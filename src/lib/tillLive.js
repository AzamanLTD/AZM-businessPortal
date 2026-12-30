/**
 * The basket on the customer's phone while the till rings it up (AZM-backend
 * docs/till-on-the-phone.md). The till sends items, never prices, and only a
 * person with orders.manage may. It is never a sale: POST /pos/order is, with
 * or without a customer watching.
 */
import { request } from './apiCore';
import { workplaceRequest } from './workplaceRequest';

const at = (id, rest = '') => `/api/business-os/pos/live/${encodeURIComponent(id)}${rest}`;

export const isPresenceCode = (code) => /^\d{4}$/.test(code);
export const nearbyUnavailable = 'Ask the customer to open Nearby at this branch or use their shopping code.';

// The same active branches as the phone till. A person's grants can differ at
// each outlet even if they have other rights across the entire business.
export async function presenceBranches(businessId, userId, isOwner) {
  const id = encodeURIComponent(businessId);
  const [store, access] = await Promise.all([
    request('/api/storefront/' + id + '/fulfilment-options'),
    isOwner ? null : request('/api/access/me?business=' + id),
  ]);
  const rows = store?.branches;
  const unavailable = { options: [], sole: false };
  if (store?.success !== true || !Array.isArray(rows) || rows.some((b) =>
    typeof b?.id !== 'string' || !b.id.trim() || b.id !== b.id.trim() || typeof b.label !== 'string' || !b.label.trim())
    || new Set(rows.map((b) => b.id)).size !== rows.length) return unavailable;
  const active = rows.filter((b) => b.isActive !== false);
  const sole = active.length === 1 && store.askBranch !== true;
  if (isOwner) return { options: active, sole };
  const grants = access?.success === true && access.user?.id === userId && Array.isArray(access.businesses)
    && access.businesses.find((entry) => entry?.businessId === businessId);
  if (!grants) return unavailable;
  const options = active.filter((branch) => {
    if (grants.outletIds !== null && !(Array.isArray(grants.outletIds) && grants.outletIds.includes(branch.id))) return false;
    const keys = grants.outlets?.[branch.id] ?? grants.business;
    return Array.isArray(keys) && (keys.includes('*') || keys.includes('orders.manage'));
  });
  return { options, sole };
}

export function tillLiveFor(businessId) {
  const send = workplaceRequest(request, businessId);
  return {
    /** Four digits ask at this outlet only. Shopping codes, QR and full numbers keep their original contract. */
    connect: async (code, locationId) => {
      const nearby = isPresenceCode(code);
      if (nearby && (typeof locationId !== 'string' || !locationId.trim())) throw new Error('Choose a branch.');
      return send('/api/business-os/pos/live', { method: 'POST', body: JSON.stringify(nearby ? { code, locationId } : { code }) });
    },
    read: (id) => send(at(id)),
    /** The whole basket as it is now; `change` goes up by one each time. */
    change: (id, items, change) => send(at(id), { method: 'PUT', body: JSON.stringify({ items, change }) }),
    /** `keepalive`: the page may be closing. */
    letGo: (id) => send(at(id, '/let-go'), { method: 'POST', keepalive: true }),
  };
}

/** A cart as the sale and the live basket send it (posOrderService: `quantity`, an integer from 1 to 50). */
export const saleItems = (cart) => (cart || []).map((i) => ({
  productId: i.id, quantity: i.qty, ...(i.selection ? { selection: i.selection } : {}),
}));

/** Whether a scan is a customer's phone and never a product: the shopping code's QR, or a person's own. */
export const isCustomerQr = (text) => /^azaman:\/\/(shop|id)\//i.test(String(text ?? '').trim());
/** An Azaman number as it is written on somebody's profile. */
export const isAzamanNumber = (text) => /^AZM-\d{9}$/i.test(String(text ?? '').trim());
