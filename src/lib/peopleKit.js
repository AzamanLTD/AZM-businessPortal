/**
 * Small helpers shared by the people-and-money pages: Money, Employees,
 * Scheduling, Payroll and Time off. Nothing here is used by another area.
 *
 * Money is shown in cedis only (src/lib/cedi.js): a cedi figure as it is,
 * a figure the server keeps in USDC as its cedi value at the current rate,
 * marked "≈", or a dash without a rate. A Prisma Decimal
 * reaches the client as a JSON number (the server patches Decimal.toJSON),
 * but a value the server formats itself (`.toFixed(2)`, an exact `priceGhs`)
 * arrives as a string: both are read here.
 */
import { useCallback } from 'react';
import { usePermission } from '@/hooks/usePermission';
import { businessRefusal } from './refusal';
import { fmtGhs, fromUsdc, inCurrency } from './cedi';

/** A finite number from a number or a numeric string, else null. */
export function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}


/** An amount the server keeps in USDC, in cedis at `rate`: `≈ GH₵ 156.25`, or a dash without a rate. */
export function usdc(value, rate) {
  return fromUsdc(value, rate);
}

/** Cedis: `GH₵ 1,250.00`. Never a dollar sign. */
export function ghs(value) {
  return fmtGhs(value);
}

/** An amount in the currency the server named ('GHS' is cedis; anything else is USDC, converted at `rate`). */
export function money(value, currency, rate) {
  return inCurrency(value, currency, rate);
}

/** What a person is called: the name they gave, or else their username. */
export function personName(user) {
  return user?.displayName || user?.fullName || user?.username || 'Unnamed';
}

/** What tells them from somebody of the same name: their username and Azaman number. A business is never sent an email. */
export function personDetail(user) {
  const name = personName(user);
  return [user?.username && user.username !== name ? `@${user.username}` : null, user?.azamanId].filter(Boolean).join(' · ') || null;
}

const parse = (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };

/** `3 Dec 2026` (the day as it was stored in UTC when `utc` is set: leave dates are midnight UTC). */
export function dateOnly(iso, { utc = false } = {}) {
  const d = parse(iso);
  return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(utc ? { timeZone: 'UTC' } : {}) }) : '—';
}

/** `3 Dec, 14:30` */
export function dateTime(iso) {
  const d = parse(iso);
  return d ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
}

/** `14:30` */
export function clock(iso) {
  const d = parse(iso);
  return d ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
}

/**
 * The rights of this person, for a page that asks the server only for what
 * they may read and shows an action only to someone holding its key.
 *
 *   unresolved  the rights are not known yet: show loading, not "denied".
 *   unknown     they could not be fetched: let the server decide, and show
 *               its refusal honestly. `can` is true so the page asks.
 */
export function useRights() {
  const { hasPermission, status, isOwner } = usePermission();
  const unresolved = status === 'unresolved';
  const unknown = status === 'unavailable';
  const can = useCallback((key) => unknown || hasPermission(key), [unknown, hasPermission]);
  return { can, unresolved, unknown, isOwner: Boolean(isOwner) };
}

/** The server said "not yours to do": a 403. */
export const isRefusal = (error) => error?.statusCode === 403;

/**
 * What to tell the person when a read failed, for `<Failed title body />`.
 * A refusal names the right; anything else is a plain "could not be loaded".
 *
 * @param {any} error
 * @param {{ what: string, right?: string|string[] }} about  what was being read, and the key(s) that open it
 */
export function failure(error, { what, right }) {
  // Refused because of the business (not verified yet, suspended), not a right.
  const business = businessRefusal(error);
  if (business) return { title: business.title, body: business.body };
  if (isRefusal(error)) {
    const keys = [].concat(right || []);
    return {
      title: `You do not have the right to see ${what}.`,
      body: keys.length
        ? `It needs “${keys.join('” or “')}”. Ask the owner to add it in Settings, under Team Access.`
        : (error.message || 'The server refused it.'),
    };
  }
  return {
    title: `${what.charAt(0).toUpperCase()}${what.slice(1)} could not be loaded just now.`,
    body: error?.message && error.statusCode ? error.message : 'Check your connection and try again.',
  };
}

/** The server's own words for a refused change, or a fallback when it sent none. */
export function said(error, fallback) {
  return (error && error.message) || fallback;
}

/**
 * One part of a server answer. An answer that does not have it is a failure of
 * the read (it is thrown, so the query fails), never an empty list or a 0:
 * a page that read the wrong place used to draw its own mistake as "nothing".
 *
 * @param {any} answer
 * @param {string} key
 * @param {'array'|'object'|'any'} [kind]
 */
export function read(answer, key, kind = 'any') {
  const value = answer ? answer[key] : undefined;
  const right = kind === 'array' ? Array.isArray(value) : kind === 'object' ? value && typeof value === 'object' && !Array.isArray(value) : value !== undefined && value !== null;
  if (!right) throw new Error(`The server's answer did not have “${key}”.`);
  return value;
}
