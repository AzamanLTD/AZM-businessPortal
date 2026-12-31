import { matchesCashReview, readRoomBill } from './roomBillModel';

const id = (s) => typeof s === 'string' && s.length > 0 && s.trim() === s;
const amount = (s) => typeof s === 'string' && /^\d+\.\d{2}$/.test(s);
const pesewas = (ghs) => BigInt(ghs.replace('.', ''));
const changed = () => new Error('The stay or bill changed. Check the room and charges again.');

function sameStay(bill, stay, businessId) {
  return id(businessId) && bill?.businessProfileId === businessId && bill.reviewedCharges && bill.enabled
    && id(stay?.id) && stay.id === bill.reservationId && stay.status === 'CHECKED_IN'
    && bill.reservationStatus === stay.status && id(stay.room?.id) && stay.room.id === bill.roomId
    && bill.intactLines && !bill.settled;
}

export function canOpenRoomBill(bill, stay, businessId) {
  return sameStay(bill, stay, businessId) && bill.canOpenBill && bill.status === 'NONE'
    && !bill.tabId && !bill.lines.length;
}

export function chargeReview(bill, stay, businessId) {
  if (!sameStay(bill, stay, businessId) || bill.status !== 'OPEN' || !id(bill.tabId)) return null;
  const ids = bill.lines.map((line) => line.id).sort();
  if (new Set(ids).size !== ids.length) return null;
  if (ids.length) {
    if (![bill.totalGhs, bill.subtotalGhs, bill.taxTotalGhs].every(amount)
        || bill.lines.some((line) => !amount(line.lineTotalGhs))) return null;
    const subtotal = bill.lines.reduce((sum, line) => sum + pesewas(line.lineTotalGhs), 0n);
    if (subtotal !== pesewas(bill.subtotalGhs) || pesewas(bill.totalGhs) <= 0n
        || subtotal + pesewas(bill.taxTotalGhs) !== pesewas(bill.totalGhs)) return null;
  } else if ([bill.totalGhs, bill.subtotalGhs, bill.taxTotalGhs].some((value) => value != null && value !== '0.00')) {
    return null;
  }
  return {
    expectedTabId: bill.tabId,
    expectedRoomId: bill.roomId,
    expectedItemIds: ids,
    expectedTotalGhs: ids.length ? bill.totalGhs : null,
  };
}

// Bringing a bill closes the desk cash path. Direct payment after that
// requires a linked guest account. A walk-in stays on the cash path.
export async function bringRoomBill({ api, stay, businessId, allowed, review, hostId }) {
  if (!allowed() || !hostId || !review?.expectedItemIds?.length) throw changed();
  const current = readRoomBill(await api.get(stay.id));
  if (!allowed() || current?.host?.id !== hostId || !chargeReview(current, stay, businessId)
      || !matchesCashReview(review, current, stay)) throw changed();
  const confirm = (answer, scoped) => {
    const bill = readRoomBill(answer);
    if (!allowed() || answer?.success !== true || bill?.status !== 'FINALIZED' || answer.data.settled !== false
        || bill.host?.id !== hostId
        || ((scoped || bill.businessProfileId != null) && bill.businessProfileId !== businessId)
        || (scoped && !bill.reviewedCharges) || !matchesCashReview(review, bill, stay)) {
      throw new Error('The final bill could not be confirmed. Check the current bill before continuing.');
    }
  };
  confirm(await api.finalize(stay.id, review), false);
  const receipt = await api.get(stay.id);
  confirm(receipt, true);
  return receipt;
}

// One attempt belongs to this open dialog only. If delivery was uncertain
// the clerk can repeat the identical request. Once the receipt arrives,
// checking it again is strictly a read. Neither path creates another key.
export async function submitRoomCharge({ api, stay, businessId, allowed, attempt }) {
  const { body, key } = attempt;
  const guard = () => { if (!allowed()) throw changed(); };
  guard();
  if (!attempt.sent) {
    const current = chargeReview(readRoomBill(await api.get(stay.id)), stay, businessId);
    guard();
    if (!current || current.expectedRoomId !== body.expectedRoomId || current.expectedTabId !== body.expectedTabId
        || current.expectedTotalGhs !== body.expectedTotalGhs
        || current.expectedItemIds.length !== body.expectedItemIds.length
        || current.expectedItemIds.some((value, i) => value !== body.expectedItemIds[i])) throw changed();
  }
  if (!attempt.itemId) {
    attempt.sent = true;
    const receipt = await api.charge(stay.id, body, key);
    guard();
    const line = receipt?.charge;
    if (receipt?.success !== true || line?.reservationId !== stay.id || line.roomId !== body.expectedRoomId
        || line.tabId !== body.expectedTabId || !id(line.itemId) || body.expectedItemIds.includes(line.itemId)) {
      throw new Error('The charge receipt did not match this room bill.');
    }
    attempt.itemId = line.itemId;
  }
  const answer = await api.get(stay.id);
  guard();
  const bill = readRoomBill(answer);
  const review = chargeReview(bill, stay, businessId);
  const item = bill?.lines.find((line) => line.id === attempt.itemId);
  const total = pesewas(body.priceGhs) * BigInt(body.quantity);
  if (!review || review.expectedTabId !== body.expectedTabId || !item?.postedByHotel || item.orderedBy
      || item.name !== body.name || item.quantity !== body.quantity || item.unitPriceGhs !== body.priceGhs
      || pesewas(item.lineTotalGhs) !== total) {
    throw new Error('The charge is not confirmed on this room bill.');
  }
  return answer;
}
