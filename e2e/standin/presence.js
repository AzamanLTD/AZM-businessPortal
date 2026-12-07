// e2e/standin/presence.js
// =============================================================================
// A stand-in server for Azaman Presence in the portal: the Beacons page and
// the "Here now" panel.
//
// It answers AS THE SERVER CONTRACT SAYS (backend branch feat/presence-beacons,
// /api/business-os/presence): bodies at the top level with `success`, errors
// { success:false, code, message }. When the contract changes, change it here.
// Test infrastructure only.
//
//   ?presence=on            Presence switched on for Azaman (it ships off: the
//                           default here, as on the server)
//   ?beacons=none           no beacons registered yet
//   ?adminRole=viewer       an admin whose role may look but not change
//   ?fail=presence          every presence read and write answers 500
//
// While the switch is off, reads answer 200 { success:true, enabled:false }
// with empty lists, and writes answer 409 { code:'PRESENCE_DISABLED' }.
// The rights (config/permissionTemplates.js, module "Presence"):
//   presence.view             GET /present-now
//   presence.beacons.manage   everything under /beacons
// The owner holds both; an admin looking in is answered as the owner for
// reads, and for writes only when their admin role may change things
// (middleware/requirePermission.js authorizeAdminImpersonation).
// =============================================================================

import { ok, created, invalid, notFound, minutesAgo, hoursAgo, daysAgo } from './kit.js';

const B = '/api/business-os/presence';
/** The platform's own iBeacon UUID, under which "Generate IDs for me" mints a major and minor. */
export const PLATFORM_IBEACON_UUID = 'f7826da64fa24e988024bc5b71e0893e';

/** The same ids as growth.js's locations (its uuid(4000 + n)), so both answer for the same branches. */
const uuid = (n) => {
  let x = (Math.imul(n + 7, 2654435761) >>> 0) || 1;
  const next = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x.toString(16).padStart(8, '0'); };
  const a = next(); const b = next(); const c = next(); const d = next();
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-8${c.slice(1, 4)}-${c.slice(4)}${d}`;
};
export const PRESENCE_LOCATIONS = [
  { id: uuid(4001), label: 'Osu Branch' },
  { id: uuid(4002), label: 'Kumasi, Adum' },
];

const HEX = /^[0-9a-f]+$/;
const uuid32 = (v) => {
  const bare = String(v ?? '').replace(/-/g, '').toLowerCase();
  return bare.length === 32 && HEX.test(bare) ? bare : null;
};
const hexOf = (v, n) => {
  const s = String(v ?? '').toLowerCase();
  return s.length === n && HEX.test(s) ? s : null;
};
const short = (v) => (Number.isInteger(v) && v >= 0 && v <= 65535 ? v : null);
const keyOf = (b) => (b.frameType === 'IBEACON'
  ? `IBEACON:${b.ibeaconUuid}:${b.major}:${b.minor}`
  : `EDDYSTONE_UID:${b.eddystoneNamespace}:${b.eddystoneInstance}`);

export function presenceStandIn(q, who) {
  const enabled = q.get('presence') === 'on';
  const none = q.get('beacons') === 'none';
  const viewerAdmin = who.isAdmin && q.get('adminRole') === 'viewer';
  const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));

  const need = (key) => ({ status: 403, body: { success: false, message: `You do not have permission to perform this action. Required: ${key}`, requiredPermission: key } });
  const off = () => ({ status: 409, body: { success: false, code: 'PRESENCE_DISABLED', message: 'Presence is not enabled.' } });
  const conflict = (code, message) => ({ status: 409, body: { success: false, code, message } });
  const bad = (message) => invalid(message, { code: 'VALIDATION' });
  const locationOf = (id) => PRESENCE_LOCATIONS.find((l) => l.id === id) || null;
  /** A write by this caller: refused, or null to go on. */
  const mayWrite = () => {
    if (!who.holds('presence.beacons.manage')) return need('presence.beacons.manage');
    if (viewerAdmin) return { status: 403, body: { success: false, message: 'Your admin role can view this business but not change it. Nothing was changed.' } };
    if (!enabled) return off();
    return null;
  };

  let n = 0;
  const row = (over) => {
    n += 1;
    const loc = locationOf(over.locationId) || PRESENCE_LOCATIONS[0];
    const b = {
      id: `bcn-${n}`, locationId: loc.id, locationLabel: loc.label, label: `Beacon ${n}`, frameType: 'IBEACON',
      ibeaconUuid: null, major: null, minor: null, eddystoneNamespace: null, eddystoneInstance: null,
      zone: null, floor: null, isActive: true, lastSeenAt: null, retiredAt: null, rotatedFromId: null, createdAt: daysAgo(20 - n),
      ...over,
    };
    b.beaconKey = keyOf(b);
    return b;
  };
  let beacons = none ? [] : [
    row({ label: 'Front door', ibeaconUuid: PLATFORM_IBEACON_UUID, major: 101, minor: 1, zone: 'Entrance', floor: 'Ground', lastSeenAt: minutesAgo(3) }),
    row({ label: 'Bar', ibeaconUuid: PLATFORM_IBEACON_UUID, major: 101, minor: 2, zone: 'Bar', floor: 'Ground', lastSeenAt: hoursAgo(5) }),
    row({ label: 'Rooftop terrace', frameType: 'EDDYSTONE_UID', eddystoneNamespace: 'edd1ebeac04e5defa017', eddystoneInstance: '0000000000a1', zone: 'Terrace', floor: '2', isActive: false }),
    row({ label: 'Old door unit', ibeaconUuid: PLATFORM_IBEACON_UUID, major: 101, minor: 9, retiredAt: daysAgo(4), lastSeenAt: daysAgo(5) }),
    row({ label: 'Adum counter', locationId: PRESENCE_LOCATIONS[1].id, ibeaconUuid: PLATFORM_IBEACON_UUID, major: 202, minor: 1, zone: 'Counter' }),
  ];
  let minted = 50;
  const takenKey = (key, except) => beacons.some((b) => !b.retiredAt && b.beaconKey === key && b.id !== except);

  /** The IDs in a body, checked as the server checks them; `generate` (iBeacon only) mints new ones. */
  const idsFrom = (frameType, body, generate) => {
    if (frameType === 'IBEACON') {
      if (generate) { minted += 1; return { ibeaconUuid: PLATFORM_IBEACON_UUID, major: 900, minor: minted }; }
      const ibeaconUuid = uuid32(body.ibeaconUuid);
      const major = short(body.major);
      const minor = short(body.minor);
      if (!ibeaconUuid || major === null || minor === null) return { error: 'An iBeacon needs a 32-hex-digit UUID and a major and minor from 0 to 65535.' };
      return { ibeaconUuid, major, minor };
    }
    if (frameType === 'EDDYSTONE_UID') {
      if (generate) {
        minted += 1;
        return { eddystoneNamespace: 'edd1ebeac04e5defa017', eddystoneInstance: minted.toString(16).padStart(12, '0') };
      }
      const eddystoneNamespace = hexOf(body.eddystoneNamespace, 20);
      const eddystoneInstance = hexOf(body.eddystoneInstance, 12);
      if (!eddystoneNamespace || !eddystoneInstance) return { error: 'An Eddystone-UID beacon needs a 20-hex-digit namespace and a 12-hex-digit instance.' };
      return { eddystoneNamespace, eddystoneInstance };
    }
    return { error: 'frameType must be IBEACON or EDDYSTONE_UID.' };
  };

  const now = () => new Date().toISOString();
  const customers = [
    { sessionId: 'ps-1', userId: 'u-31', displayName: 'Ama Owusu', username: 'ama.owusu', locationId: PRESENCE_LOCATIONS[0].id, locationLabel: PRESENCE_LOCATIONS[0].label, method: 'BEACON', signal: 'BEACON', since: minutesAgo(42), lastSeenAt: minutesAgo(1), expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
    { sessionId: 'ps-2', userId: 'u-32', displayName: 'Kojo Appiah', username: 'kojo.appiah', locationId: PRESENCE_LOCATIONS[0].id, locationLabel: PRESENCE_LOCATIONS[0].label, method: 'VENUE_SIGNAL', signal: 'DINE_IN_TAB', since: minutesAgo(18), lastSeenAt: minutesAgo(4), expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
    { sessionId: 'ps-3', userId: 'u-33', displayName: 'Esi Quaye', username: 'esi.q', locationId: PRESENCE_LOCATIONS[1].id, locationLabel: PRESENCE_LOCATIONS[1].label, method: 'GPS', signal: 'GPS', since: minutesAgo(7), lastSeenAt: minutesAgo(2), expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
  ];
  const staff = [
    { employeeId: 'emp-2', userId: 'u-12', displayName: 'Kwame Nkansah', title: 'Head waiter', role: 'WAITER', locationId: PRESENCE_LOCATIONS[0].id, locationLabel: PRESENCE_LOCATIONS[0].label, onShift: true, viaPresence: true, since: hoursAgo(3) },
    { employeeId: 'emp-5', userId: 'u-15', displayName: 'Akosua Asante', title: null, role: 'CHEF', locationId: PRESENCE_LOCATIONS[0].id, locationLabel: PRESENCE_LOCATIONS[0].label, onShift: true, viaPresence: false, since: hoursAgo(2) },
    { employeeId: 'emp-7', userId: 'u-17', displayName: 'Yaw Darko', title: 'Manager', role: 'MANAGER', locationId: PRESENCE_LOCATIONS[1].id, locationLabel: PRESENCE_LOCATIONS[1].label, onShift: false, viaPresence: true, since: minutesAgo(25) },
  ];

  const routes = [
    // GET /present-now?locationId= — presence.view.
    {
      verb: 'GET', pattern: new RegExp(`^${B}/present-now$`), feed: 'presence',
      answer: (m, body, url) => {
        if (!who.holds('presence.view')) return need('presence.view');
        const locationId = new URL(url, 'http://x').searchParams.get('locationId');
        if (!enabled) return ok({ success: true, enabled: false, generatedAt: now(), locations: [], customers: [], staff: [], counts: { customers: 0, staff: 0 } });
        if (locationId && !locationOf(locationId)) return { status: 404, body: { success: false, code: 'LOCATION_NOT_FOUND', message: 'Location not found.' } };
        const here = (r) => !locationId || r.locationId === locationId;
        const c = customers.filter(here);
        const s = staff.filter(here);
        return ok({ success: true, enabled: true, generatedAt: now(), locations: PRESENCE_LOCATIONS, customers: c, staff: s, counts: { customers: c.length, staff: s.length } });
      },
    },
    // GET /beacons?locationId= — presence.beacons.manage; active and retired.
    {
      verb: 'GET', pattern: new RegExp(`^${B}/beacons$`), feed: 'presence',
      answer: (m, body, url) => {
        if (!who.holds('presence.beacons.manage')) return need('presence.beacons.manage');
        if (!enabled) return ok({ success: true, enabled: false, platformIbeaconUuid: null, beacons: [] });
        const locationId = new URL(url, 'http://x').searchParams.get('locationId');
        if (!locationId) return bad('locationId is required.');
        if (!locationOf(locationId)) return { status: 404, body: { success: false, code: 'LOCATION_NOT_FOUND', message: 'Location not found.' } };
        return ok({ success: true, enabled: true, platformIbeaconUuid: PLATFORM_IBEACON_UUID, beacons: beacons.filter((b) => b.locationId === locationId) });
      },
    },
    // POST /beacons — 201 { success, beacon }; 409 BEACON_KEY_TAKEN, 404 LOCATION_NOT_FOUND, 400 VALIDATION.
    {
      verb: 'POST', pattern: new RegExp(`^${B}/beacons$`), feed: 'presence',
      answer: (m, body) => {
        const refusal = mayWrite(); if (refusal) return refusal;
        if (!locationOf(body.locationId)) return { status: 404, body: { success: false, code: 'LOCATION_NOT_FOUND', message: 'Location not found.' } };
        const label = String(body.label ?? '').trim();
        if (!label) return bad('A beacon needs a label.');
        if (body.generate && body.frameType !== 'IBEACON') return bad('Only iBeacon IDs can be generated.');
        const ids = idsFrom(body.frameType, body, Boolean(body.generate));
        if (ids.error) return bad(ids.error);
        const b = row({ locationId: body.locationId, label, frameType: body.frameType, ...ids, zone: body.zone ?? null, floor: body.floor ?? null, createdAt: now() });
        if (takenKey(b.beaconKey)) return conflict('BEACON_KEY_TAKEN', 'Another beacon already uses these IDs.');
        beacons = [...beacons, b];
        return created({ success: true, beacon: b });
      },
    },
    // POST /beacons/:id/rotate — empty body mints new IDs; the old row is retired and the new one carries rotatedFromId.
    {
      verb: 'POST', pattern: new RegExp(`^${B}/beacons/([^/]+)/rotate$`), feed: 'presence',
      answer: (m, body) => {
        const refusal = mayWrite(); if (refusal) return refusal;
        const old = beacons.find((b) => b.id === m[1] && !b.retiredAt);
        if (!old) return notFound('Beacon not found.');
        const explicit = ['ibeaconUuid', 'major', 'minor', 'eddystoneNamespace', 'eddystoneInstance'].some((k) => body[k] !== undefined);
        const ids = idsFrom(old.frameType, body, !explicit);
        if (ids.error) return bad(ids.error);
        const next = row({ ...old, id: undefined, ...ids, lastSeenAt: null, retiredAt: null, rotatedFromId: old.id, createdAt: now() });
        next.id = `bcn-${n}`;
        if (takenKey(next.beaconKey, old.id)) return conflict('BEACON_KEY_TAKEN', 'Another beacon already uses these IDs.');
        beacons = beacons.map((b) => (b.id === old.id ? { ...b, isActive: false, retiredAt: now() } : b)).concat(next);
        return ok({ success: true, beacon: next, retiredId: old.id });
      },
    },
    // PATCH /beacons/:id — label, zone, floor, isActive.
    {
      verb: 'PATCH', pattern: new RegExp(`^${B}/beacons/([^/]+)$`), feed: 'presence',
      answer: (m, body) => {
        const refusal = mayWrite(); if (refusal) return refusal;
        const b = beacons.find((x) => x.id === m[1] && !x.retiredAt);
        if (!b) return notFound('Beacon not found.');
        if (body.label !== undefined && !String(body.label).trim()) return bad('A beacon needs a label.');
        const changed = { ...b };
        ['label', 'zone', 'floor', 'isActive'].forEach((k) => { if (body[k] !== undefined) changed[k] = body[k]; });
        beacons = beacons.map((x) => (x.id === b.id ? changed : x));
        return ok({ success: true, beacon: changed });
      },
    },
    // DELETE /beacons/:id — a soft retire.
    {
      verb: 'DELETE', pattern: new RegExp(`^${B}/beacons/([^/]+)$`), feed: 'presence',
      answer: (m) => {
        const refusal = mayWrite(); if (refusal) return refusal;
        const b = beacons.find((x) => x.id === m[1] && !x.retiredAt);
        if (!b) return notFound('Beacon not found.');
        beacons = beacons.map((x) => (x.id === b.id ? { ...x, isActive: false, retiredAt: now() } : x));
        return ok({ success: true, retiredId: b.id });
      },
    },
  ];

  return { routes, failing, beacons: () => beacons };
}
