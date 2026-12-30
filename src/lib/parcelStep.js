import { cargoApi } from './marketplaceApi';
import { cediAmount, isOpenTrip } from './transitView';

const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const unknown = 'Change not confirmed. Check the parcel record before trying again.';
const changed = 'This parcel changed. Review the current trip and parcel before trying again.';
const denied = 'Access changed. Reopen the parcel with the right account.';
const accessLost = err => err?.code === 'REQUEST_CONTEXT_CHANGED' || [401, 403].includes(err?.statusCode);
const same = (a, b) => a?.id === b.id && a.businessProfileId === b.businessProfileId &&
  a.transitTripId === b.transitTripId && a.waybillNumber === b.waybillNumber;
const problem = message => ({ problem: message, denied: message === denied });
const station = value => typeof value === 'string' && value.trim().length > 0;

export function canPriceParcel(parcel, at) {
  // A closed waybill can receive its missing legacy amount once. A declared
  // free journey already has a price and must never be offered another one.
  return id(at) && parcel.businessProfileId === at && id(parcel.id) && id(parcel.transitTripId)
    && iso(parcel.updatedAt) && ['PENDING', 'LOADED', 'IN_TRANSIT', 'LOST', 'DELIVERED', 'RETURNED'].includes(parcel.status)
    && parcel.priceGhs === null;
}

// Compare decimal strings without rounding the price through a floating point number.
export function pesewas(value) {
  if (!['number', 'string'].includes(typeof value)) return null;
  const amount = cediAmount(value, { allowZero: true });
  if (amount === null) return null;
  const [whole, fraction = ''] = amount.split('.');
  return whole.replace(/^0+(?=\d)/, '') + fraction.padEnd(2, '0');
}

// Rechecking only reads the station record. An unchanged, unpriced record
// permits a deliberate retry. A different revision needs a fresh review.
export async function saveParcelPrice(parcel, at, priceGhs, checkOnly, signal) {
  if (!canPriceParcel(parcel, at) || pesewas(priceGhs) === null || signal.aborted) return problem(changed);
  const review = { expectedTripId: parcel.transitTripId, expectedUpdatedAt: parcel.updatedAt };
  try {
    const answer = checkOnly
      ? await cargoApi.openParcel(parcel.id, at, signal)
      : await cargoApi.setPrice(parcel.id, priceGhs, at, review);
    const row = answer?.parcel;
    if (signal.aborted || answer?.success !== true || !same(row, parcel)
      || row.status !== parcel.status || !iso(row.updatedAt)) return problem(unknown);
    if (checkOnly && row.updatedAt === parcel.updatedAt && canPriceParcel(row, at)) {
      return { retry: true, problem: 'This parcel still has no price. Check the amount before saving again.' };
    }
    if (Date.parse(row.updatedAt) <= Date.parse(parcel.updatedAt)) return problem(unknown);
    if (pesewas(row.priceGhs) !== pesewas(priceGhs)) return problem(changed);
    return { saved: true };
  } catch (error) {
    if (accessLost(error)) return problem(denied);
    return problem(error?.statusCode === 409 ? changed : unknown);
  }
}

// Keep the displayed route and time, not just a trip id whose timetable can
// change while the reassignment dialog is open.
export function parcelDeparture(trip, parcel) {
  if (!id(trip?.id) || trip.id === parcel.transitTripId || !isOpenTrip(trip.status)
    || (trip.businessProfileId != null && trip.businessProfileId !== parcel.businessProfileId)
    || !iso(trip.departureAt) || Date.parse(trip.departureAt) <= Date.now()
    || !station(trip.origin) || !station(trip.destination)) return null;
  return { id: trip.id, departureAt: trip.departureAt, origin: trip.origin, destination: trip.destination };
}

export const sameDeparture = (a, b) => Boolean(a && b && a.id === b.id && a.departureAt === b.departureAt
  && a.origin === b.origin && a.destination === b.destination);

// Only direct replies to making a new code can contain the code. Recovery
// uses the station record and never resubmits a code, link or status change.
export async function saveParcelStep(parcel, at, action, signal) {
  if (!id(at) || parcel.businessProfileId !== at || !id(parcel.id) || !id(parcel.transitTripId)
    || !iso(parcel.updatedAt) || signal.aborted) return problem(changed);
  if (navigator.onLine === false) return problem('You are offline. Check the parcel again after reconnecting.');
  const review = { expectedTripId: parcel.transitTripId, expectedUpdatedAt: parcel.updatedAt };
  const { kind, code, url, departure, reason } = action;
  const collection = kind === 'handover' || kind === 'proof';
  const status = collection ? 'DELIVERED' : action.status;
  const isResult = row => same(row, parcel) && row.status === status &&
    (!collection || iso(row.deliveredAt)) && (kind !== 'proof' || row.proofOfDeliveryUrl === url);
  let wrong;
  try {
    if (kind === 'code') {
      if (!Array.isArray(parcel.nextSteps) || !parcel.nextSteps.length) return problem(changed);
      const result = await cargoApi.renewCode(parcel.id, at, review);
      const row = result?.parcel;
      if (result?.success !== true || result.changed !== true || row?.id !== parcel.id || row.businessProfileId !== at ||
        !iso(row.updatedAt) || row.updatedAt === parcel.updatedAt ||
        row.transitTripId !== parcel.transitTripId || row.status !== parcel.status ||
        !id(row.waybillNumber) || (parcel.waybillNumber && row.waybillNumber !== parcel.waybillNumber) ||
        !row.hasCode || row.codeBlocked !== false || typeof result.handoverCode !== 'string' ||
        !/^\d{6}$/.test(result.handoverCode)) return problem(unknown);
      return { made: { parcel: row, handoverCode: result.handoverCode } };
    }
    if (kind === 'move') {
      const tripId = departure?.id;
      if (!['PENDING', 'LOADED'].includes(parcel.status) || !id(tripId) || tripId === parcel.transitTripId ||
        !iso(departure.departureAt) || Date.parse(departure.departureAt) <= Date.now() ||
        !station(departure.origin) || !station(departure.destination)) return problem(changed);
      const result = await cargoApi.moveToTrip([parcel.id], tripId, at, {
        expectedParcels: [{ id: parcel.id, ...review }], expectedDepartureAt: departure.departureAt,
        origin: departure.origin, destination: departure.destination,
      });
      const moved = result?.parcels?.[0];
      if (result?.success !== true || result.moved !== 1 || !sameDeparture(result.trip, departure) ||
        !Array.isArray(result.parcels) || result.parcels.length !== 1 ||
        !same(moved, { ...parcel, transitTripId: tripId }) || moved.status !== 'PENDING'
        || !iso(moved.updatedAt) || moved.updatedAt === parcel.updatedAt) return problem(unknown);
      return { saved: true };
    }
    if (!Array.isArray(parcel.nextSteps) || !parcel.nextSteps.includes(status)) return problem(changed);
    let answer;
    if (kind === 'handover') {
      if (!parcel.hasCode || parcel.codeBlocked || !/^\d{6}$/.test(code)) return problem(changed);
      answer = await cargoApi.handOver(parcel.id, code, at, review);
    } else if (kind === 'proof' && parcel.status === 'IN_TRANSIT') {
      answer = await cargoApi.attachProof(parcel.id, url, at, review);
    } else if (kind === 'status' && status !== 'DELIVERED') {
      answer = await cargoApi.updateStatus(parcel.id, status, reason, at, review);
    } else return problem(changed);
    if (answer?.success === true && answer.changed === true && isResult(answer.parcel)) return { saved: true };
  } catch (err) {
    if (accessLost(err)) return problem(denied);
    if (err?.statusCode === 409 && ['TRIP_CHANGED', 'TRIP_CLOSED'].includes(err.code)) {
      return problem('The departure changed or closed. Check the timetable and choose a trip again.');
    }
    if (err?.code === 'CODE_WRONG' && kind === 'handover') wrong = err;
    else if (err?.statusCode >= 400 && err.statusCode < 500) return problem(
      err.statusCode === 409 ? changed : 'Change refused. Check the parcel and try again.');
    else if (kind === 'code' || kind === 'move') return problem(unknown);
  }

  if (signal.aborted) return problem(unknown);
  try {
    const latest = await cargoApi.openParcel(parcel.id, at, signal);
    const row = latest?.parcel;
    if (latest?.success !== true || !same(row, parcel) || !iso(row.updatedAt)) return problem(unknown);
    if (wrong) {
      const n = wrong.triesLeft;
      if (row.status !== parcel.status || !row.hasCode || row.codeBlocked || !Number.isInteger(n) || n < 1 || n > 4) {
        return problem(row.codeBlocked ? 'Code blocked. Make a new code for the receiver.' : changed);
      }
      // A failed attempt advances updatedAt. Review the new version before
      // accepting another attempt and never retain the rejected code.
      return { retry: row, problem: 'That code is not right. ' + n + (n === 1 ? ' try' : ' tries') + ' left.' };
    }
    if (!isResult(row)) return problem(unknown);
    if (!collection) return { recovered: 'The station record already shows this step.' };
    const receipt = row.handoverReview;
    if (receipt?.independent !== false || !id(receipt.deliveryId) ||
      receipt.method !== (kind === 'proof' ? 'PROOF_LINK' : 'CODE')) return problem(unknown);
    return { recovered: 'The station record confirms delivery. Do not hand it over again.' };
  } catch (error) {
    return problem(accessLost(error) ? denied : unknown);
  }
}
