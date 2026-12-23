// src/lib/presence.js
// Azaman Presence for the portal: who is at the business right now, and the
// Bluetooth beacons that tell the app where a phone is.
//
// The routes (backend routes/businessOSPresenceRoutes.js, all under /api/business-os/presence):
//   GET    /beacons[?locationId=]    presence.beacons.manage  { success, enabled, platformIbeaconUuid, platformEddystoneNamespace,
//                                                              locations: [{ id, label, isActive }], beacons }
//                                    (no locationId: every beacon of the business, active and retired)
//   POST   /beacons                  presence.beacons.manage  201 { success, beacon }
//   PATCH  /beacons/:id              presence.beacons.manage  { success, beacon }
//   POST   /beacons/:id/rotate       presence.beacons.manage  { success, beacon, retiredId }
//   DELETE /beacons/:id              presence.beacons.manage  { success, retiredId }   (a soft retire)
//   GET    /present-now?locationId=  presence.view            { success, enabled, generatedAt, locations, customers, staff, counts }
// Errors are { success:false, code, message }: 409 PRESENCE_DISABLED, BEACON_KEY_TAKEN, BEACON_RETIRED;
// 404 LOCATION_NOT_FOUND, BEACON_NOT_FOUND; 400 VALIDATION; 403 from requirePermission (or NO_BUSINESS).
//
// The whole feature sits behind a server switch that ships off. While it is
// off, reads answer 200 with `enabled: false` and empty lists, and writes
// answer 409 PRESENCE_DISABLED. The Beacons page says so plainly; the
// "Here now" panel draws nothing. Neither ever shows it as "nobody here" or
// "no beacons".

import { request as send } from '@/lib/api';
import { workplaceRequest } from '@/lib/workplaceRequest';

export const PRESENCE_VIEW = 'presence.view';
export const BEACONS_MANAGE = 'presence.beacons.manage';

const BASE = '/api/business-os/presence';
const withLocation = (path, locationId) => (locationId ? `${path}?locationId=${encodeURIComponent(locationId)}` : path);

export function presenceFor(businessId) {
  if (!businessId) throw new Error('Choose a workplace first.');
  const request = workplaceRequest(send, businessId);
  return {
    locations: () => request('/api/business/locations'),
    beacons: (locationId) => request(withLocation(`${BASE}/beacons`, locationId)),
    register: (body) => request(`${BASE}/beacons`, { method: 'POST', body: JSON.stringify(body) }),
    update: (id, body) => request(`${BASE}/beacons/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
    rotate: (id, body = {}) => request(`${BASE}/beacons/${encodeURIComponent(id)}/rotate`, { method: 'POST', body: JSON.stringify(body) }),
    retire: (id) => request(`${BASE}/beacons/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    presentNow: (locationId) => request(withLocation(`${BASE}/present-now`, locationId)),
  };
}

/** react-query keys. Everything presence starts with PRESENCE_KEY, so one invalidation reaches it all. */
export const PRESENCE_KEY = 'presence';
export const beaconsKey = (locationId) => [PRESENCE_KEY, 'beacons', locationId || 'none'];
export const presentNowKey = (locationId) => [PRESENCE_KEY, 'present-now', locationId || 'all'];

/** How often the present-now list is asked again. */
export const PRESENT_NOW_REFRESH_MS = 30_000;

// ── Reading the server's answers ────────────────────────────────────────────
// An answer in another shape is a failure, never "nothing here".

function shapeError(what) {
  const err = new Error(`The server's answer for ${what} could not be read.`);
  err.unreadable = true;
  return err;
}

/**
 * GET /beacons, read strictly. `enabled: false` is its own answer, not an
 * empty list. `locations` is null when the answer does not carry the
 * business's locations (an older server), so the page can ask elsewhere.
 */
export function readBeacons(body) {
  if (!body || typeof body !== 'object') throw shapeError('the beacons');
  const locations = Array.isArray(body.locations)
    ? body.locations.map((l) => ({ id: l.id, label: l.label || 'Unnamed location', isActive: l.isActive !== false }))
    : null;
  const platform = {
    platformIbeaconUuid: body.platformIbeaconUuid || null,
    platformEddystoneNamespace: body.platformEddystoneNamespace || null,
  };
  if (body.enabled === false) return { enabled: false, ...platform, locations, beacons: [] };
  if (body.enabled !== true || !Array.isArray(body.beacons)) throw shapeError('the beacons');
  return { enabled: true, ...platform, locations, beacons: body.beacons.filter(Boolean) };
}

/** One location's beacons, split into those in use and those retired. */
export function beaconsAt(beacons, locationId) {
  const active = [];
  const retired = [];
  (beacons || []).forEach((b) => {
    if (locationId && b.locationId !== locationId) return;
    (b.retiredAt ? retired : active).push(b);
  });
  return { active, retired };
}

/** GET /present-now, read strictly. */
export function readPresentNow(body) {
  if (!body || typeof body !== 'object') throw shapeError('who is here');
  if (body.enabled === false) return { enabled: false, locations: Array.isArray(body.locations) ? body.locations : [], customers: [], staff: [], counts: null, generatedAt: body.generatedAt || null };
  if (body.enabled !== true || !Array.isArray(body.customers) || !Array.isArray(body.staff)) throw shapeError('who is here');
  const counts = body.counts && Number.isFinite(body.counts.customers) && Number.isFinite(body.counts.staff)
    ? { customers: body.counts.customers, staff: body.counts.staff }
    : { customers: body.customers.length, staff: body.staff.length };
  return {
    enabled: true,
    generatedAt: body.generatedAt || null,
    locations: Array.isArray(body.locations) ? body.locations : [],
    customers: body.customers,
    staff: body.staff,
    counts,
  };
}

/** A write the server refused because Presence is switched off. */
export const isPresenceOff = (err) => err?.code === 'PRESENCE_DISABLED';

/** One sentence for a beacon change that did not go through. */
export function beaconErrorText(err, fallback) {
  if (isPresenceOff(err)) return 'Presence is not switched on for Azaman yet. Nothing was changed.';
  if (err?.code === 'BEACON_KEY_TAKEN') return 'Another beacon already uses these IDs. Use different IDs, or let Azaman generate them.';
  if (err?.code === 'LOCATION_NOT_FOUND') return 'That location was not found for this business. Pick the location again.';
  if (err?.code === 'BEACON_RETIRED') return 'This beacon is already retired. Nothing was changed.';
  if (err?.code === 'BEACON_NOT_FOUND') return 'This beacon is no longer on the list. Refresh the page.';
  const text = String(err?.message || '').trim();
  if (!text || /invocation|prisma|^Request failed$/i.test(text)) return fallback;
  return text;
}

// ── Beacon IDs ──────────────────────────────────────────────────────────────
// The same rules the server checks, so a form can say what is wrong before it
// is sent. The server checks again either way.

export const FRAME_TYPES = [
  { value: 'IBEACON', label: 'iBeacon' },
  { value: 'EDDYSTONE_UID', label: 'Eddystone-UID' },
];
export const frameLabel = (type) => FRAME_TYPES.find((f) => f.value === type)?.label || type || 'Unknown';

const HEX = /^[0-9a-f]+$/;

/** A UUID as 32 lower-case hex digits (hyphens, braces and spaces dropped, as the server does), or null. */
export function normaliseUuid(value) {
  const bare = String(value ?? '').replace(/[{}\-\s]/g, '').toLowerCase();
  return bare.length === 32 && HEX.test(bare) ? bare : null;
}

/** Exactly `length` hex digits, lower case, or null. */
export function normaliseHex(value, length) {
  const bare = String(value ?? '').trim().toLowerCase();
  return bare.length === length && HEX.test(bare) ? bare : null;
}

/** A whole number from 0 to 65535 (an iBeacon major or minor), or null. */
export function normaliseShort(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  const n = Number(text);
  return n >= 0 && n <= 65535 ? n : null;
}

/** A UUID written the way beacon apps show it: 8-4-4-4-12, upper case. */
export function displayUuid(value) {
  const bare = normaliseUuid(value);
  if (!bare) return value ? String(value) : '—';
  const u = bare.toUpperCase();
  return `${u.slice(0, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}-${u.slice(16, 20)}-${u.slice(20)}`;
}

/**
 * The IDs part of a form, checked. Returns `{ errors, ids }`: `errors` maps a
 * field to one sentence; `ids` is what to send when there are none.
 *
 * @param {'IBEACON'|'EDDYSTONE_UID'} frameType
 * @param {{ ibeaconUuid?: string, major?: string, minor?: string, eddystoneNamespace?: string, eddystoneInstance?: string }} form
 */
export function checkIds(frameType, form) {
  const errors = {};
  const ids = {};
  if (frameType === 'IBEACON') {
    const uuid = normaliseUuid(form.ibeaconUuid);
    if (!uuid) errors.ibeaconUuid = 'A UUID is 32 hex digits (0-9, a-f). Hyphens are fine.';
    else ids.ibeaconUuid = uuid;
    const major = normaliseShort(form.major);
    if (major === null) errors.major = 'A whole number from 0 to 65535.';
    else ids.major = major;
    const minor = normaliseShort(form.minor);
    if (minor === null) errors.minor = 'A whole number from 0 to 65535.';
    else ids.minor = minor;
  } else if (frameType === 'EDDYSTONE_UID') {
    const ns = normaliseHex(form.eddystoneNamespace, 20);
    if (!ns) errors.eddystoneNamespace = 'A namespace is exactly 20 hex digits (0-9, a-f).';
    else ids.eddystoneNamespace = ns;
    const inst = normaliseHex(form.eddystoneInstance, 12);
    if (!inst) errors.eddystoneInstance = 'An instance is exactly 12 hex digits (0-9, a-f).';
    else ids.eddystoneInstance = inst;
  } else {
    errors.frameType = 'Choose iBeacon or Eddystone-UID.';
  }
  return { errors, ids };
}

const textOrNull = (v) => {
  const t = String(v ?? '').trim();
  return t ? t : null;
};

/**
 * The register form, checked, and the body POST /beacons takes. With
 * `generate` no IDs are sent: the server mints them (a major and minor under
 * the platform UUID, or an instance under the platform namespace).
 */
export function checkRegister(form) {
  const errors = {};
  const label = String(form.label ?? '').trim();
  if (!label) errors.label = 'Give the beacon a name staff will recognise, such as "Front door".';
  if (!form.locationId) errors.locationId = 'Choose a location first.';
  const generate = Boolean(form.generate);
  let ids = {};
  if (!FRAME_TYPES.some((f) => f.value === form.frameType)) {
    errors.frameType = 'Choose iBeacon or Eddystone-UID.';
  } else if (!generate) {
    const checked = checkIds(form.frameType, form);
    Object.assign(errors, checked.errors);
    ids = checked.ids;
  }
  const body = {
    locationId: form.locationId,
    label,
    frameType: form.frameType,
    ...ids,
    zone: textOrNull(form.zone),
    floor: textOrNull(form.floor),
    ...(generate ? { generate: true } : {}),
  };
  return { errors, body, ok: Object.keys(errors).length === 0 };
}

/** The edit form, checked, and the body PATCH /beacons/:id takes. */
export function checkEdit(form) {
  const errors = {};
  const label = String(form.label ?? '').trim();
  if (!label) errors.label = 'A beacon needs a name.';
  const body = { label, zone: textOrNull(form.zone), floor: textOrNull(form.floor), isActive: Boolean(form.isActive) };
  return { errors, body, ok: Object.keys(errors).length === 0 };
}

/** The rotate form: empty asks the server for new IDs; explicit IDs are checked first. */
export function checkRotate(frameType, form) {
  if (form.generate) return { errors: {}, body: {}, ok: true };
  const { errors, ids } = checkIds(frameType, form);
  return { errors, body: ids, ok: Object.keys(errors).length === 0 };
}

// ── Words ───────────────────────────────────────────────────────────────────

/** "just now", "4 min ago", "3 h ago", "2 days ago"; a dash for no time or a bad one. */
export function sinceText(iso, now = Date.now()) {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const s = Math.round((now - t) / 1000);
  if (s < 45) return 'just now';
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** When a beacon was last heard by a phone, in words. */
export const lastSeenText = (iso, now = Date.now()) => (iso ? `Seen ${sinceText(iso, now)}` : 'Never seen');

/** How the server knows someone is here. */
export const SIGNAL_WORDS = {
  BEACON: 'Beacon',
  DINE_IN_TAB: 'Open tab',
  STAY_CHECKIN: 'Checked in',
  SHIFT: 'Clocked in',
  GPS: 'Location',
};
export const signalText = (signal, method) => SIGNAL_WORDS[signal] || SIGNAL_WORDS[method] || 'Here';

/** A clock time, 14:05. */
export const clockText = (iso) => {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null;
};
