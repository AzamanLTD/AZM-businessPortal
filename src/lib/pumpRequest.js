// What a customer asks for at a pump: { pump number, fuel, amount in cedis }.
// The fuels are what they can ask for, not what a station has said it sells.
export const FUELS = Object.freeze(['Petrol', 'Diesel', 'LPG']);
export const PUMP_AMOUNTS = Object.freeze([50, 100, 200, 500]);
export const PUMP_DIGITS = 3;

/** Digits only, never starting with 0, three at most: '' until there is a number. */
export const pumpDigits = (typed) => String(typed ?? '').replace(/[^0-9]/g, '').replace(/^0+/, '').slice(0, PUMP_DIGITS);

/** A typed cedi amount above zero with at most two decimals, or null. */
export function ownAmount(typed) {
  const text = String(typed ?? '').trim();
  const amount = /^\d{1,6}(\.\d{1,2})?$/.test(text) ? Number(text) : 0;
  return amount > 0 ? amount : null;
}
