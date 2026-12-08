// src/lib/transitView.js
// What the transit pages (Trips, Fleet, Drivers, Cargo, Manifests) share:
// reading what the server sends, in its own words, and asking only for what
// this person may read. Pure functions apart from useRights.
//
// The server (routes/businessOSRoutes.js, controllers/marketplaceController.js):
//   - a Decimal (fare, cost, price) reaches the client as a JSON number; a
//     stand-in or an older answer may still send a string, so both are read;
//   - dates are ISO strings; Float (weightKg) and Int are numbers;
//   - every refusal is 403 { success: false, message, requiredPermission }.

import { useCallback } from 'react';
import { usePermission } from '@/hooks/usePermission';
import { formatDateTime } from '@/lib/utils';
import { fmtGhs, fromUsdc } from '@/lib/cedi';

// ── numbers and money ───────────────────────────────────────────────────────

/** A number, or null when there is no number to read (never 0 for "missing"). */
export function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * A transit figure the server keeps in USDC (`fareUsdc`, `priceUsdc`, `cost`),
 * shown in cedis at `rate`: "≈ GH₵ 156.25", or a dash without a rate
 * (src/lib/cedi.js). A store owner never sees the USDC number.
 */
export function usd(v, rate) {
  return fromUsdc(toNum(v), rate);
}

/**
 * A trip's or a route's fare as the owner reads it. Cedi first: the cedi fare
 * the server keeps (`fareGhs`, `typicalFareGhs`) is shown exactly; a trip
 * from before cedi fares has only a USDC fare, shown converted ("≈ GH₵ …").
 */
export function fareText(ghs, usdc, rate) {
  if (toNum(ghs) != null) return fmtGhs(toNum(ghs));
  return usd(usdc, rate);
}

/** The fare a list sorts by, in cedis (a USDC-only fare converted, or null). */
export function fareSortValue(ghs, usdc, rate) {
  if (toNum(ghs) != null) return toNum(ghs);
  const u = toNum(usdc);
  return u != null && toNum(rate) ? u * toNum(rate) : null;
}

/**
 * A cedi amount typed by the owner: "120" or "120.50" → "120.00", or null
 * when it is not an amount above 0 with at most 2 decimals (what the server
 * accepts, services/transitFares.parseFareGhs).
 */
export function cediInput(text) {
  const t = String(text ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  if (!(n > 0) || n > 100000) return null;
  return n.toFixed(2);
}

/** A sum of the numbers that are there. */
export const sumOf = (list, pick) => list.reduce((s, x) => s + (toNum(pick(x)) || 0), 0);

// ── dates ───────────────────────────────────────────────────────────────────

const p2 = (n) => String(n).padStart(2, '0');

/** The value a <input type="datetime-local"> wants, in the person's own clock. */
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** What a <input type="datetime-local"> holds, as the ISO time the server stores. */
export function fromLocalInput(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Today (or another day) as YYYY-MM-DD in the person's own calendar. */
export function localDay(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

export const when = (iso) => (iso ? formatDateTime(iso) : '—');

/** "08:30" from an ISO time, in the person's own clock. */
export function clock(iso) {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'TBD' : `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

// ── words ───────────────────────────────────────────────────────────────────

export const humanize = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "Yutong ZK6122H9", with whatever of make and model the vehicle has. */
export function vehicleName(v) {
  if (!v) return 'No vehicle';
  const name = [v.make, v.model].filter(Boolean).join(' ').trim();
  return name || humanize(v.type) || 'Vehicle';
}

// ── trips ───────────────────────────────────────────────────────────────────

// TransitTrip.status is a free string. These are the words the portal and the
// server's own routes write (the cancel route, the reassignment, the page).
export const TRIP_STATUS = {
  SCHEDULED: { label: 'Scheduled', tone: 'neutral' },
  BOARDING: { label: 'Boarding', tone: 'hold' },
  DEPARTED: { label: 'On the road', tone: 'cool' },
  COMPLETED: { label: 'Completed', tone: 'go' },
  CANCELLED: { label: 'Cancelled', tone: 'stop' },
  DELAYED: { label: 'Delayed', tone: 'hold' },
  ACTIVE: { label: 'Replacement trip', tone: 'cool' },
  ARRIVED: { label: 'Arrived', tone: 'go' },
};
export const tripStatus = (s) => TRIP_STATUS[String(s || '').toUpperCase()] || { label: humanize(s) || 'Unknown', tone: 'neutral' };

export const OPEN_TRIP_STATUSES = ['SCHEDULED', 'BOARDING', 'DELAYED', 'ACTIVE'];
export const isOpenTrip = (status) => OPEN_TRIP_STATUSES.includes(String(status || '').toUpperCase());

// ── what went wrong ─────────────────────────────────────────────────────────

export const isDenied = (err) => err?.statusCode === 403;

/** The server's own words for a refused or failed call. */
export const serverSaid = (err, fallback) => (err && err.message ? err.message : fallback);

// ── rights ──────────────────────────────────────────────────────────────────

/**
 * `ready` is false while the person's rights are still being worked out (show
 * loading, not "no access"). `can(key | keys)` is true for any of the keys; when
 * the rights could not be fetched at all they are unknown, so the server is
 * left to decide and its refusal is shown as it is.
 */
export function useRights() {
  const { hasPermission, status } = usePermission();
  const ready = status !== 'unresolved';
  const can = useCallback((keys) => (status === 'unavailable' ? true : hasPermission(keys)), [hasPermission, status]);
  return { ready, can };
}

// ── seat grids (TransitSeatMap.layout) ──────────────────────────────────────

// A cell is { seatId, row, col, type: WINDOW | AISLE | NONE, tier?, status? }.
// NONE (or EMPTY) is a walkway or a door: never a seat (services/transitSeatLayout.js).
export const SEAT_TIERS = ['ECONOMY', 'STANDARD', 'VIP'];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const isSeatCell = (c) => Boolean(c && c.seatId != null && !['NONE', 'EMPTY'].includes(String(c.type || '').toUpperCase()));
export const isBlockedCell = (c) => String((c && c.status) || '').toUpperCase() === 'BLOCKED';
export const bookableCount = (cells) => (Array.isArray(cells) ? cells.filter((c) => isSeatCell(c) && !isBlockedCell(c)).length : 0);
export const seatLabel = (row, col) => `${row}${LETTERS[col - 1] || col}`;

/** A rows x cols grid; cells already in `existing` (by seat id) keep what they hold. */
export function makeGrid(rows, cols, existing = [], isHole = () => false) {
  const known = new Map((existing || []).map((c) => [c.seatId, c]));
  const cells = [];
  let n = 0;
  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) {
      const seatId = seatLabel(row, col);
      const old = known.get(seatId);
      n += 1;
      cells.push(old
        ? { ...old, row, col }
        : { seatId, row, col, type: isHole(n) ? 'NONE' : (col === 1 || col === cols ? 'WINDOW' : 'AISLE'), tier: 'ECONOMY', status: 'AVAILABLE' });
    }
  }
  return cells;
}

export const sortCells = (cells) => [...(cells || [])].sort((a, b) => (a.row - b.row) || (a.col - b.col));
