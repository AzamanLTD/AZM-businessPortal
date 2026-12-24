// Where customers pay the business: AZM-backend services/receivingAccount.js.
// The name on the account is looked up by the server. A check answers with it
// and a sealed token, and only the token goes back to save the account.
import { request } from '@/lib/api';

const ROOT = '/api/external-payments/shop';
const at = (id) => `${ROOT}/business/${encodeURIComponent(id)}`;
const json = (method, body) => ({ method, body: JSON.stringify(body) });

export const receivingAccount = {
  saved: (id) => request(`${at(id)}?page=0`),
  banks: () => request(`${ROOT}/banks`),
  check: (id, account) => request(`${at(id)}/method/check`, json('POST', account)),
  save: (id, checked, proof) => request(`${at(id)}/method`, json('PUT', {
    checkToken: checked.checkToken,
    ...(checked.match === 'DIFFERENT' && { acceptDifferentName: true }),
    ...proof,
  })),
  remove: (id, proof) => request(`${at(id)}/method`, json('DELETE', proof)),
};

export const NETWORKS = [
  { value: 'MTN', label: 'MTN MoMo' },
  { value: 'TELECEL', label: 'Telecel Cash' },
  { value: 'AT', label: 'AT Money' },
];

/** Ten digits, or null while it is not a Ghana mobile number. */
export function momoNumber(typed) {
  let digits = String(typed || '').replace(/\D/g, '');
  if (/^233\d{9}$/.test(digits)) digits = `0${digits.slice(3)}`;
  return /^0[235]\d{8}$/.test(digits) ? digits : null;
}

const FIRST = { MTN: ['024', '025', '053', '054', '055', '059'], TELECEL: ['020', '050'], AT: ['026', '027', '056', '057'] };

/** The network a number was first given out on. People keep a number when they move, so it is only a start. */
export const likelyNetwork = (number) => Object.keys(FIRST).find((n) => FIRST[n].includes(String(number || '').slice(0, 3))) || '';

/** 024 555 0142. A bank number is left as it is. */
export const printed = (number, channel) => (channel !== 'BANK' && /^0\d{9}$/.test(number || '')
  ? `${number.slice(0, 3)} ${number.slice(3, 6)} ${number.slice(6)}` : number || '—');

/**
 * What is saved, as { inUse, waiting }: the account customers see, and one
 * Azaman is still looking at. Null where there is none.
 */
export function readSaved(account) {
  if (!account) return { inUse: null, waiting: null };
  // Nobody could say whose number it is: the server keeps a remark as its name.
  const tidy = (d) => d && { ...d, accountName: d.match === 'UNCHECKED' ? null : d.accountName };
  return account.approved
    ? { inUse: tidy(account.details) || {}, waiting: tidy(account.waiting?.details) || null }
    : { inUse: null, waiting: tidy(account.details) || {} };
}
