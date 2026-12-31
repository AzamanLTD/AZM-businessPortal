// src/lib/roomBillModel.js
// =============================================================================
// The room bill, as the front desk reads and changes it.
//
// GET /api/business-os/hotel/stays/:reservationId/bill answers
// { success, data: bill } (services/stayFolioService billView):
//   { reservationId, reservationStatus, room, label, tabId, status, settled,
//     paymentMethod, host, companions, items: [{ id, name, quantity,
//     unitPriceGhs, lineTotalGhs, addedAt, orderedBy, postedByHotel }],
//     totals: { subtotalGhs, taxTotalGhs, totalGhs } | null, enabled, canFinalizeInApp }
// status: NONE (no bill yet), OPEN, FINALIZED (brought), CLOSED or PAID
// (settled). PAID may be direct payment to the hotel or cash at the desk.
//
// Money stays in the server's exact cedi strings; nothing is added up here.
// =============================================================================

/** The bill from an answer, or null when the answer is not one. */
export function readRoomBill(answer) {
  const b = answer && typeof answer === 'object' ? answer.data : null;
  if (!b || typeof b !== 'object' || typeof b.status !== 'string') return null;
  const totals = b.totals && typeof b.totals === 'object' ? b.totals : null;
  return {
    businessProfileId: b.businessProfileId,
    canOpenBill: b.canOpenBill === true,
    reviewedCharges: answer.success === true && b.reviewedCharges === true && b.reviewedCash === true
      && b.settled === false && Array.isArray(b.items) && b.items.every((i) =>
        typeof i?.name === 'string' && i.name.trim() && Number.isSafeInteger(i.quantity) && i.quantity > 0),
    reservationId: b.reservationId,
    reservationStatus: b.reservationStatus,
    roomId: b.room?.id,
    intactLines: Array.isArray(b.items) && b.items.every((i) => typeof i?.id === 'string' && i.id.trim() && i.id.trim() === i.id),
    enabled: b.enabled === true,
    status: b.status,
    tabId: b.tabId || null,
    label: b.label || 'Room',
    settled: answer.success === true && b.settled === true && ['PAID', 'CLOSED'].includes(b.status),
    paymentMethod: b.paymentMethod || null,
    host: b.host || null,
    companions: Array.isArray(b.companions) ? b.companions.filter(Boolean) : [],
    lines: Array.isArray(b.items) ? b.items.filter(Boolean).map((i) => ({
      id: String(i.id),
      name: i.name || 'Item',
      quantity: Number(i.quantity) || 1,
      unitPriceGhs: i.unitPriceGhs ?? null,
      lineTotalGhs: i.lineTotalGhs ?? null,
      orderedBy: i.orderedBy || null,
      postedByHotel: i.postedByHotel === true,
    })) : [],
    subtotalGhs: totals ? totals.subtotalGhs ?? null : null,
    taxTotalGhs: totals?.taxTotalGhs ?? null,
    taxGhs: totals && totals.taxTotalGhs != null && Number(totals.taxTotalGhs) > 0 ? totals.taxTotalGhs : null,
    totalGhs: totals ? totals.totalGhs ?? null : null,
    totalsKnown: Boolean(totals),
  };
}

export const ROOM_BILL_STATUS = {
  NONE: { label: 'No bill yet', tone: 'neutral' },
  OPEN: { label: 'Open', tone: 'hold' },
  FINALIZED: { label: 'Brought · settlement pending', tone: 'hold' },
  CLOSED: { label: 'Settled', tone: 'go' },
  PAID: { label: 'Paid in cash', tone: 'go' },
};
export const billStatus = (status) => ROOM_BILL_STATUS[status] || { label: String(status || 'Unknown'), tone: 'neutral' };

/** Who a line came from, for the desk. */
export const lineSource = (line) => (line.orderedBy ? `Room service · ${line.orderedBy.username || 'guest'}` : 'Posted by the hotel');

/**
 * A charge the desk types: a name and an exact cedi amount ("25" or "25.50"),
 * and a whole quantity from 1 to 99. Answers the body the server reads, or
 * { error } in words.
 */
export function chargeBody({ name, amount, quantity = '1' }) {
  const n = String(name ?? '').trim();
  if (!n) return { error: 'Say what the charge is for.' };
  if (n.length > 200 || /[\x00-\x1f]/.test(n)) return { error: 'Use up to 200 characters on one line.' };
  const a = String(amount ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(a) || !/[1-9]/.test(a)) return { error: 'An amount in cedis, like 25 or 25.50.' };
  const q = Number(String(quantity ?? '1').trim());
  if (!Number.isInteger(q) || q < 1 || q > 99) return { error: 'A quantity from 1 to 99.' };
  const priceGhs = a.includes('.') ? a.padEnd(a.indexOf('.') + 3, '0') : `${a}.00`;
  return { body: { name: n, priceGhs: priceGhs.replace(/^0+(?=\d)/, ''), quantity: q } };
}

/**
 * Restaurant tables that can be charged to a room: open, in cedis, at a
 * table, and not a room bill themselves. From GET /api/dine-in/tabs.
 */
export function tablesToCharge(tabs) {
  return (Array.isArray(tabs) ? tabs : []).filter((t) => t
    && t.status === 'OPEN' && t.currency === 'GHS' && !t.reservationId && t.tableId
    && Array.isArray(t.items) && t.items.length > 0);
}

export const tableTabLabel = (t) => {
  const who = t.customer?.username ? ` · ${t.customer.username}` : '';
  const lines = Array.isArray(t.items) ? t.items.length : 0;
  return `${t.guestLabel || 'Table'}${who} · ${lines} line${lines === 1 ? '' : 's'}`;
};

/** The cash the desk counts: an exact cedi amount, at least the total. */
export function cashBody({ cash, totalGhs, key }) {
  const c = String(cash ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(c)) return { error: 'The cash received, in cedis, like 950 or 947.35.' };
  if (totalGhs != null && Number(c) + 1e-9 < Number(totalGhs)) return { error: 'That is less than the bill.' };
  return { body: { cashReceived: c, idempotencyKey: key } };
}

/** A checkout refused for the bill: the server's code, read once. */
export const isRoomBillOpen = (error) => error?.code === 'ROOM_BILL_OPEN';

// Opening the till pins what the clerk saw. A background refresh must
// never silently substitute a new room or a different set of charges.
export function cashReview(bill, stay) {
  if (!bill?.intactLines || !bill.lines.length || !bill.tabId || !bill.roomId ||
      !stay?.id || stay.id !== bill.reservationId || stay.room?.id !== bill.roomId ||
      bill.reservationStatus !== 'CHECKED_IN' || !bill.enabled ||
      !/^\d+(\.\d{1,2})?$/.test(String(bill.totalGhs)) || Number(bill.totalGhs) <= 0) return null;
  const ids = bill.lines.map((i) => i.id).sort();
  if (new Set(ids).size !== ids.length) return null;
  return {
    expectedTabId: bill.tabId, expectedRoomId: bill.roomId, expectedItemIds: ids,
    expectedTotalGhs: String(bill.totalGhs),
  };
}

export function matchesCashReview(review, bill, stay) {
  return Boolean(review && JSON.stringify(review) === JSON.stringify(cashReview(bill, stay)));
}
