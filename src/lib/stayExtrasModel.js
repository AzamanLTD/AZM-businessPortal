// src/lib/stayExtrasModel.js
// =============================================================================
// The hotel's late checkout and early check-in, which guests take in the app
// (AzamanLTD/AZM-backend, services/stayRequestService):
//
//   GET /api/business-os/hotel/stay-extras  (hotel.rates.manage or hotel.front_desk.manage)
//   PUT /api/business-os/hotel/stay-extras  (hotel.rates.manage)
//     { lateCheckout: { priceGhs, until } | null, earlyCheckIn: { priceGhs, from } | null }
//   both answer { success, data: { lateCheckout: { priceGhs, until } | null,
//                                   earlyCheckIn: { priceGhs, from } | null } }
//
// A price is an exact cedi string above 0; a time is HH:MM, Ghana time. null
// means the hotel does not offer it. What a guest takes goes on their room bill.
// =============================================================================

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const GHS = /^\d{1,7}(\.\d{1,2})?$/;

/** The offers from an answer, or null when the answer is not one. */
export function readExtras(answer) {
  const d = answer && typeof answer === 'object' ? answer.data : null;
  if (!d || typeof d !== 'object' || !('lateCheckout' in d) || !('earlyCheckIn' in d)) return null;
  const offer = (o, key) => (o && typeof o === 'object' && typeof o.priceGhs === 'string' && typeof o[key] === 'string'
    ? { priceGhs: o.priceGhs, time: o[key] } : null);
  return { lateCheckout: offer(d.lateCheckout, 'until'), earlyCheckIn: offer(d.earlyCheckIn, 'from') };
}

/** The form's state for one offer, from what the server holds. */
export const formOf = (offer, fallbackTime) => ({
  on: Boolean(offer),
  price: offer ? offer.priceGhs : '',
  time: offer ? offer.time : fallbackTime,
});

function offerBody(form, what) {
  if (!form.on) return { value: null };
  const p = String(form.price ?? '').trim();
  if (!GHS.test(p) || !/[1-9]/.test(p)) return { error: `The ${what} price, in cedis, like 150 or 150.50.` };
  const t = String(form.time ?? '').trim();
  if (!HHMM.test(t)) return { error: `The ${what} time, like 14:00.` };
  const priceGhs = p.includes('.') ? p.padEnd(p.indexOf('.') + 3, '0') : `${p}.00`;
  return { value: { priceGhs, time: t } };
}

/** The PUT body, or { error } in words. */
export function extrasBody({ late, early }) {
  const l = offerBody(late, 'late checkout');
  if (l.error) return { error: l.error };
  const e = offerBody(early, 'early check-in');
  if (e.error) return { error: e.error };
  return {
    body: {
      lateCheckout: l.value ? { priceGhs: l.value.priceGhs, until: l.value.time } : null,
      earlyCheckIn: e.value ? { priceGhs: e.value.priceGhs, from: e.value.time } : null,
    },
  };
}
