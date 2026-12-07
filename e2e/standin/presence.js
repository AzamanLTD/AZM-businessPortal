// e2e/standin/presence.js
// =============================================================================
// A stand-in server for Azaman Presence in the portal: the Beacons page and
// the "Here now" panel.
//
// It answers AS THE SERVER DOES (backend routes/businessOSPresenceRoutes.js,
// services/presence/beaconRegistryService.js, presentNowService.js and
// beaconKey.js): bodies at the top level with `success`, errors
// { success:false, code, message }. When a route changes, change it here.
// Test infrastructure only.
//
//   ?presence=on            Presence switched on for Azaman (it ships off: the
//                           default here, as on the server)
//   ?beacons=none           no beacons registered yet
//   ?adminRole=viewer       an admin whose role may look but not change
//   ?fail=presence          every presence read and write answers 500
//
// The order of the checks, as the server makes them:
//   1. requirePermission: 403 naming the right (presence.view for present-now,
//      presence.beacons.manage for everything under /beacons); a look-only
//      admin role is refused any change (authorizeAdminImpersonation).
//   2. the switch: while it is off, reads answer 200 { success:true,
//      enabled:false } with empty lists, and writes 409 PRESENCE_DISABLED.
//   3. the handler: 400 VALIDATION, 404 LOCATION_NOT_FOUND / BEACON_NOT_FOUND,
//      409 BEACON_KEY_TAKEN / BEACON_RETIRED.
// =============================================================================

import { ok, created, minutesAgo, hoursAgo, daysAgo } from './kit.js';

const B = '/api/business-os/presence';
/** services/presence/beaconKey.js DEFAULT_PLATFORM_UUID, and the namespace made from it. */
export const PLATFORM_IBEACON_UUID = 'a2a7f3e45c1b4e8d9b6a0c3d2e1f4a5b';
export const PLATFORM_EDDYSTONE_NAMESPACE = PLATFORM_IBEACON_UUID.slice(0, 8) + PLATFORM_IBEACON_UUID.slice(20);

/** The same ids and labels as growth.js's locations (its uuid(4000 + n)), so both answer for the same branches. */
const uuid = (n) => {
  let x = (Math.imul(n + 7, 2654435761) >>> 0) || 1;
  const next = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x.toString(16).padStart(8, '0'); };
  const a = next(); const b = next(); const c = next(); const d = next();
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-8${c.slice(1, 4)}-${c.slice(4)}${d}`;
};
/** Every location of the business, primary first then oldest first, inactive ones too (beaconRegistryService locationsOf). */
export const PRESENCE_LOCATIONS = [
  { id: uuid(4001), label: 'Osu Branch', isActive: true },
  { id: uuid(4002), label: 'Kumasi, Adum', isActive: true },
  { id: uuid(4003), label: 'Takoradi Market Circle', isActive: true },
  { id: uuid(4004), label: 'Airport City kiosk', isActive: true },
  { id: uuid(4005), label: 'Community 1 Branch with a very long name that has to wrap over two lines on a card', isActive: true },
  { id: uuid(4006), label: 'Tamale pop-up (closed)', isActive: false },
];

// ── services/presence/beaconKey.js ──────────────────────────────────────────
class KeyError extends Error {}
const ibeaconIds = ({ ibeaconUuid, major, minor }) => {
  const raw = String(ibeaconUuid ?? '');
  if (/[^0-9a-fA-F{}\-\s]/.test(raw)) throw new KeyError('The iBeacon UUID may only hold hex digits and hyphens.');
  const u = raw.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(u)) throw new KeyError('The iBeacon UUID must be 32 hex digits.');
  const short = (v, label) => {
    const t = String(v ?? '').trim();
    if (!/^\d{1,5}$/.test(t) || Number(t) > 0xffff) throw new KeyError(`${label} must be a whole number from 0 to 65535.`);
    return Number(t);
  };
  const ma = short(major, 'Major');
  const mi = short(minor, 'Minor');
  return { beaconKey: `IBEACON:${u}:${ma}:${mi}`, ibeaconUuid: u, major: ma, minor: mi };
};
const eddystoneIds = ({ eddystoneNamespace, eddystoneInstance }) => {
  const hex = (v, n, label) => {
    const t = String(v ?? '').trim().toLowerCase();
    if (!new RegExp(`^[0-9a-f]{${n}}$`).test(t)) throw new KeyError(`${label} must be ${n} hex digits.`);
    return t;
  };
  const ns = hex(eddystoneNamespace, 20, 'The Eddystone namespace');
  const inst = hex(eddystoneInstance, 12, 'The Eddystone instance');
  return { beaconKey: `EDDYSTONE_UID:${ns}:${inst}`, eddystoneNamespace: ns, eddystoneInstance: inst };
};
const BLANK_IDS = { ibeaconUuid: null, major: null, minor: null, eddystoneNamespace: null, eddystoneInstance: null };

export function presenceStandIn(q, who) {
  const enabled = q.get('presence') === 'on';
  const none = q.get('beacons') === 'none';
  const viewerAdmin = who.isAdmin && q.get('adminRole') === 'viewer';
  const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));

  // middleware/requirePermission.js: the refusal names the right.
  const need = (key) => ({ status: 403, body: { success: false, message: `You do not have permission to perform this action. Required: ${key}`, requiredPermission: key } });
  const fail = (status, code, message) => ({ status, body: { success: false, code, message } });
  const invalid = (message) => fail(400, 'VALIDATION', message);
  const write = (handler, status = 200) => (m, body, url) => {
    if (!who.holds('presence.beacons.manage')) return need('presence.beacons.manage');
    if (viewerAdmin) return { status: 403, body: { success: false, message: 'Your admin role can view this business but not change it. Nothing was changed.' } };
    if (!enabled) return fail(409, 'PRESENCE_DISABLED', 'Presence is not switched on for Azaman yet. Nothing was changed.');
    const answer = handler(m, body || {}, url);
    if (answer.status) return answer;
    return { status, body: { success: true, ...answer } };
  };
  const labelOf = (id) => PRESENCE_LOCATIONS.find((l) => l.id === id)?.label ?? null;

  let n = 0;
  let minted = 0;
  const row = (over) => {
    n += 1;
    const b = {
      id: `bcn-${n}`, locationId: PRESENCE_LOCATIONS[0].id, label: `Beacon ${n}`, frameType: 'IBEACON', ...BLANK_IDS,
      zone: null, floor: null, isActive: true, lastSeenAt: null, retiredAt: null, rotatedFromId: null, createdAt: daysAgo(20 - n),
      ...over,
    };
    b.locationLabel = labelOf(b.locationId);
    b.beaconKey = b.frameType === 'IBEACON'
      ? `IBEACON:${b.ibeaconUuid}:${b.major}:${b.minor}`
      : `EDDYSTONE_UID:${b.eddystoneNamespace}:${b.eddystoneInstance}`;
    return b;
  };
  // A view of the row in the field order beaconView sends.
  const view = (b) => ({
    id: b.id, locationId: b.locationId, locationLabel: b.locationLabel, label: b.label, frameType: b.frameType, beaconKey: b.beaconKey,
    ibeaconUuid: b.ibeaconUuid, major: b.major, minor: b.minor, eddystoneNamespace: b.eddystoneNamespace, eddystoneInstance: b.eddystoneInstance,
    zone: b.zone, floor: b.floor, isActive: b.isActive, lastSeenAt: b.lastSeenAt, retiredAt: b.retiredAt, rotatedFromId: b.rotatedFromId, createdAt: b.createdAt,
  });
  const [OSU, ADUM] = PRESENCE_LOCATIONS;
  let beacons = none ? [] : [
    row({ label: 'Front door', ibeaconUuid: PLATFORM_IBEACON_UUID, major: 101, minor: 1, zone: 'Entrance', floor: 'Ground', lastSeenAt: minutesAgo(3) }),
    row({ label: 'Bar', ibeaconUuid: PLATFORM_IBEACON_UUID, major: 101, minor: 2, zone: 'Bar', floor: 'Ground', lastSeenAt: hoursAgo(5) }),
    row({ label: 'Rooftop terrace', frameType: 'EDDYSTONE_UID', eddystoneNamespace: PLATFORM_EDDYSTONE_NAMESPACE, eddystoneInstance: '0000000000a1', zone: 'Terrace', floor: '2', isActive: false }),
    row({ label: 'Old door unit', ibeaconUuid: PLATFORM_IBEACON_UUID, major: 101, minor: 9, isActive: false, retiredAt: daysAgo(4), lastSeenAt: daysAgo(5) }),
    row({ label: 'Adum counter', locationId: ADUM.id, ibeaconUuid: PLATFORM_IBEACON_UUID, major: 202, minor: 1, zone: 'Counter' }),
  ];
  const live = (key, except) => beacons.some((b) => !b.retiredAt && b.beaconKey === key && b.id !== except);
  const keyTaken = () => fail(409, 'BEACON_KEY_TAKEN', 'A beacon with these identifiers is already registered on Azaman. Check the identifiers, or rotate to new ones.');
  /** Fresh identifiers under the platform UUID or namespace (generateIdentifiers), the same on every load. */
  const generated = (frameType) => {
    minted += 1;
    return frameType === 'IBEACON'
      ? ibeaconIds({ ibeaconUuid: PLATFORM_IBEACON_UUID, major: 900, minor: minted })
      : eddystoneIds({ eddystoneNamespace: PLATFORM_EDDYSTONE_NAMESPACE, eddystoneInstance: (0xb000 + minted).toString(16).padStart(12, '0') });
  };
  const parseIds = (frameType, body, generate) => {
    if (!['IBEACON', 'EDDYSTONE_UID'].includes(frameType)) throw new KeyError('frameType must be IBEACON or EDDYSTONE_UID.');
    if (generate) return null;
    return frameType === 'IBEACON' ? ibeaconIds(body) : eddystoneIds(body);
  };
  const optionalText = (value, label, max) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string') throw new KeyError(`${label} must be text.`);
    const t = value.trim();
    if (t.length > max) throw new KeyError(`${label} can be at most ${max} characters.`);
    return t || null;
  };
  const requiredLabel = (value) => {
    const t = optionalText(value, 'The name', 80);
    if (!t) throw new KeyError('Give the beacon a name, like "Front door".');
    return t;
  };
  const guard = (fn) => (...args) => {
    try { return fn(...args); } catch (err) {
      if (err instanceof KeyError) return invalid(err.message);
      throw err;
    }
  };
  const own = (id) => beacons.find((b) => b.id === id) || null;
  const notFound = () => fail(404, 'BEACON_NOT_FOUND', 'Beacon not found.');
  const retiredAlready = () => fail(409, 'BEACON_RETIRED', 'This beacon is retired.');
  const now = () => new Date().toISOString();

  const customers = [
    { sessionId: 'ps-1', userId: 'u-31', displayName: 'Ama Owusu', username: 'ama.owusu', locationId: OSU.id, locationLabel: OSU.label, method: 'BEACON', signal: 'BEACON', since: minutesAgo(42), lastSeenAt: minutesAgo(1), expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
    { sessionId: 'ps-2', userId: 'u-32', displayName: 'Kojo Appiah', username: 'kojo.appiah', locationId: OSU.id, locationLabel: OSU.label, method: 'VENUE_SIGNAL', signal: 'DINE_IN_TAB', since: minutesAgo(18), lastSeenAt: minutesAgo(4), expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
    { sessionId: 'ps-3', userId: 'u-33', displayName: 'Esi Quaye', username: 'esi.q', locationId: ADUM.id, locationLabel: ADUM.label, method: 'GPS', signal: 'GPS', since: minutesAgo(7), lastSeenAt: minutesAgo(2), expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
  ];
  // presentNowService: one row per person; the owner has no employee row (employeeId null, role OWNER).
  const staff = [
    { employeeId: 'emp-2', userId: 'u-12', displayName: 'Kwame Nkansah', title: 'Head waiter', role: 'WAITER', locationId: OSU.id, locationLabel: OSU.label, onShift: true, viaPresence: true, since: hoursAgo(3) },
    { employeeId: 'emp-5', userId: 'u-15', displayName: 'Akosua Asante', title: null, role: 'CHEF', locationId: OSU.id, locationLabel: OSU.label, onShift: true, viaPresence: false, since: hoursAgo(2) },
    { employeeId: null, userId: 'u-20', displayName: 'Abena Mensah', title: null, role: 'OWNER', locationId: ADUM.id, locationLabel: ADUM.label, onShift: false, viaPresence: true, since: minutesAgo(25) },
  ];
  const locationQuery = (url) => new URL(url, 'http://x').searchParams.get('locationId') || null;

  const routes = [
    // GET /presence/present-now?locationId= — presence.view. A locationId that is not the business's is ignored.
    {
      verb: 'GET', pattern: new RegExp(`^${B}/present-now$`), feed: 'presence',
      answer: (m, body, url) => {
        if (!who.holds('presence.view')) return need('presence.view');
        if (!enabled) return ok({ success: true, enabled: false, generatedAt: now(), locations: [], customers: [], staff: [], counts: { customers: 0, staff: 0 } });
        const asked = locationQuery(url);
        const filter = asked && labelOf(asked) !== null ? asked : null;
        const here = (r) => !filter || r.locationId === filter;
        const c = customers.filter(here);
        const s = staff.filter(here);
        return ok({
          success: true, enabled: true, generatedAt: now(),
          locations: PRESENCE_LOCATIONS.map(({ id, label }) => ({ id, label })),
          customers: c, staff: s, counts: { customers: c.length, staff: s.length },
        });
      },
    },
    // GET /presence/beacons[?locationId=] — presence.beacons.manage; active first, then retired; with every location.
    {
      verb: 'GET', pattern: new RegExp(`^${B}/beacons$`), feed: 'presence',
      answer: (m, body, url) => {
        if (!who.holds('presence.beacons.manage')) return need('presence.beacons.manage');
        const platform = { platformIbeaconUuid: PLATFORM_IBEACON_UUID, platformEddystoneNamespace: PLATFORM_EDDYSTONE_NAMESPACE };
        if (!enabled) return ok({ success: true, enabled: false, ...platform, locations: [], beacons: [] });
        const asked = locationQuery(url);
        const rows = beacons
          .filter((b) => !asked || b.locationId === asked)
          .sort((a, b) => (Number(Boolean(a.retiredAt)) - Number(Boolean(b.retiredAt))) || String(a.createdAt).localeCompare(String(b.createdAt)));
        return ok({ success: true, enabled: true, ...platform, locations: PRESENCE_LOCATIONS, beacons: rows.map(view) });
      },
    },
    // POST /presence/beacons — 201 { success, beacon }.
    {
      verb: 'POST', pattern: new RegExp(`^${B}/beacons$`), feed: 'presence',
      answer: write(guard((m, body) => {
        const frameType = String(body.frameType || 'IBEACON').toUpperCase();
        const ids = parseIds(frameType, body, body.generate === true);
        if (typeof body.locationId !== 'string' || !body.locationId || body.locationId.length > 64) throw new KeyError('Choose a location.');
        if (labelOf(body.locationId) === null) return fail(404, 'LOCATION_NOT_FOUND', 'That location is not one of yours.');
        const data = {
          locationId: body.locationId, label: requiredLabel(body.label),
          zone: optionalText(body.zone, 'The zone', 60) ?? null, floor: optionalText(body.floor, 'The floor', 20) ?? null,
          isActive: body.isActive === undefined ? true : body.isActive === true,
        };
        const chosen = ids || generated(frameType);
        if (live(chosen.beaconKey)) return keyTaken();
        const b = row({ ...data, frameType, ...BLANK_IDS, ...chosen, createdAt: now() });
        beacons = [...beacons, b];
        return { beacon: view(b) };
      }), 201),
    },
    // POST /presence/beacons/:id/rotate — no identifiers given: fresh ones. { success, beacon, retiredId }.
    {
      verb: 'POST', pattern: new RegExp(`^${B}/beacons/([^/]+)/rotate$`), feed: 'presence',
      answer: write(guard((m, body) => {
        const old = own(m[1]);
        if (!old) return notFound();
        if (old.retiredAt) return retiredAlready();
        const given = ['ibeaconUuid', 'major', 'minor', 'eddystoneNamespace', 'eddystoneInstance']
          .some((k) => body[k] !== undefined && body[k] !== null && body[k] !== '');
        const ids = parseIds(old.frameType, body, !given);
        if (ids && ids.beaconKey === old.beaconKey) throw new KeyError('The new identifiers are the same as the old ones.');
        const chosen = ids || generated(old.frameType);
        if (live(chosen.beaconKey, old.id)) return keyTaken();
        const at = now();
        const next = row({
          locationId: old.locationId, label: old.label, zone: old.zone, floor: old.floor, isActive: true,
          frameType: old.frameType, ...BLANK_IDS, ...chosen, rotatedFromId: old.id, createdAt: at,
        });
        beacons = beacons.map((b) => (b.id === old.id ? { ...b, retiredAt: at, isActive: false } : b)).concat(next);
        return { beacon: view(next), retiredId: old.id };
      })),
    },
    // PATCH /presence/beacons/:id — label, zone, floor, isActive (a boolean).
    {
      verb: 'PATCH', pattern: new RegExp(`^${B}/beacons/([^/]+)$`), feed: 'presence',
      answer: write(guard((m, body) => {
        const b = own(m[1]);
        if (!b) return notFound();
        if (b.retiredAt) return retiredAlready();
        const data = {};
        if (body.label !== undefined) data.label = requiredLabel(body.label);
        if (body.zone !== undefined) data.zone = optionalText(body.zone, 'The zone', 60);
        if (body.floor !== undefined) data.floor = optionalText(body.floor, 'The floor', 20);
        if (body.isActive !== undefined) {
          if (typeof body.isActive !== 'boolean') throw new KeyError('isActive must be true or false.');
          data.isActive = body.isActive;
        }
        const changed = { ...b, ...data };
        beacons = beacons.map((x) => (x.id === b.id ? changed : x));
        return { beacon: view(changed) };
      })),
    },
    // DELETE /presence/beacons/:id — a soft retire; an already retired beacon answers the same.
    {
      verb: 'DELETE', pattern: new RegExp(`^${B}/beacons/([^/]+)$`), feed: 'presence',
      answer: write((m) => {
        const b = own(m[1]);
        if (!b) return notFound();
        if (!b.retiredAt) beacons = beacons.map((x) => (x.id === b.id ? { ...x, retiredAt: now(), isActive: false } : x));
        return { retiredId: b.id };
      }),
    },
  ];

  return { routes, failing, beacons: () => beacons.map(view) };
}
