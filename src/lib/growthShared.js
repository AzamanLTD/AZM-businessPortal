// src/lib/growthShared.js
// Small helpers the growth and settings pages share (Analytics, Campaigns,
// Showcase, Web ordering, Traffic, Settings and its tabs, Locations, Groups,
// Messaging, Verification). Nothing here is used outside those pages.
import { usePermission } from '@/hooks/usePermission';
import { businessRefusal } from './refusal';

/** A figure from the server as a number. A Decimal arrives as a JSON number; some fields as an exact string. */
export const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const group = (n, places = 2) => n.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places });

/** USDC as the server sent it: $12.50. A missing figure is a dash, never a zero. */
export const usdc = (v, places = 2) => {
  const n = num(v);
  return n === null ? '—' : `$${group(n, places)}`;
};

/** Cedis as the server sent it: GH₵ 1,250.00. */
export const ghs = (v, places = 2) => {
  const n = num(v);
  return n === null ? '—' : `GH₵ ${group(n, places)}`;
};

export const count = (v) => {
  const n = num(v);
  return n === null ? '—' : group(n, 0);
};

/** The status of a failed request (apiCore sets statusCode; some callers set status). */
export const statusOf = (err) => err?.statusCode ?? err?.status ?? null;
export const isRefusal = (err) => statusOf(err) === 403;

export const listRights = (right) => [].concat(right || []).join(' or ');

/**
 * The server's own sentence for a refusal, or `fallback` when what came back
 * is no sentence a person should read (empty, or a database engine's message).
 */
export function plainError(err, fallback) {
  // A refusal about the business (not verified yet, suspended) in the one set
  // of words for it (src/lib/refusal.js), not the gate's own sentence.
  const business = businessRefusal(err);
  if (business) return `${business.title} ${business.body}`;
  const text = String(err?.message || '').trim();
  if (!text || /invocation|prisma|^Request failed$/i.test(text)) return fallback;
  return text;
}

/**
 * What this person may do, for pages that ask the server only for what they
 * may read. While their rights are not known yet `ready` is false (show
 * loading, ask nothing); when they could not be fetched (`unavailable`) every
 * right counts as unknown, so the page asks and shows the server's answer.
 */
export function useMay() {
  const permission = usePermission() || {};
  const { hasPermission, status } = permission;
  const ready = status !== 'unresolved';
  const unknown = status === 'unavailable';
  const may = (keys) => {
    if (unknown) return true;
    return typeof hasPermission === 'function' ? Boolean(hasPermission(keys)) : false;
  };
  return { ready, unknown, may, isOwner: Boolean(permission.isOwner) };
}

/** A person's initials for an avatar chip. */
export const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/** Whole days between now and a date (negative when the date is ahead). */
export const daysSince = (iso) => Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);

export const PAGE_STYLE = { display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 };

/** A date as 11 Jan 2026. */
export const formatDateOnly = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** Black or white, whichever reads on this colour (a chosen brand colour is not one of the portal's tokens). */
export function onColour(colour) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(colour || ''));
  if (!m) return 'white';
  const n = parseInt(m[1], 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? 'black' : 'white';
}
