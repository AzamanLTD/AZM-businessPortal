/**
 * The Fuel twin's facts, kept free of React and three.js.
 *
 * THE SERVER DOES NOT SERVE THESE YET. No pump, tank or forecourt route exists
 * in the backend (the Fuel vertical is a design note: AZM-Planning
 * design-notes/2026-12-13_fuel-vertical.md, parts 5 and 7). The readers below
 * are written against the shapes that note defines, so the twin is ready the
 * day the reads exist; until then the page shows an honest "not reported yet"
 * and draws nothing. Nothing here invents a pump state, a tank level or a
 * forecast.
 *
 *   pumps   { pumps: [{ pumpId, number, islandId?, state, attendant?: { name } }] }
 *   tanks   { tanks: [{ tankId, label, grade?, capacityL, lastDipL, lastDipAt,
 *                       estimatedNowL, reorderLevelL, state?, daysLeft? }] }
 *
 * A figure the server did not send, or sent as something that is not a number,
 * is null and shown as a dash: never 0, never an empty tank, never idle. The
 * portal does not forecast: "days left" is shown only when the server sends it.
 * No sale, price or money is read here.
 */

const upper = (s) => String(s || '').toUpperCase();
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** Decimal columns may reach the client as a number or as a numeric string. */
const numOf = (v) => {
  if (isNum(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** The pump states the design note names, in the words an operator reads. `tone`: calm tone key for the picture. */
export const PUMP_STATE = {
  IDLE: { label: 'Idle', tone: 'idle' },
  WAITING: { label: 'Waiting', tone: 'busy' },
  CONFIRMED: { label: 'Confirmed', tone: 'busy' },
  PAYING: { label: 'Paying', tone: 'busy' },
  PAID: { label: 'Paid', tone: 'busy' },
  DISPENSING: { label: 'Pumping', tone: 'busy' },
  ISSUE: { label: 'Issue', tone: 'issue' },
  OFFLINE: { label: 'Offline', tone: 'off' },
};

/** { key, label, tone, known } for a pump's state; a state not named above is not known (never idle). */
export function pumpState(state) {
  const hit = PUMP_STATE[upper(state)];
  return hit ? { key: upper(state), ...hit, known: true } : { key: null, label: 'State not known', tone: 'unknown', known: false };
}

/** Initials of an attendant ("Kofi Mensah" gives "KM"), or null. */
export function initialsOf(name) {
  const parts = text(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** "just now", "14 min ago", "3 h ago", "2 d ago"; null when the time is missing, not a date, or in the future. */
export function agoText(iso, now = Date.now()) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const mins = Math.floor((now - t) / 60000);
  if (mins < 0) return null;
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)} h ago`;
  return `${Math.floor(mins / 1440)} d ago`;
}

/**
 * Pumps from the forecourt read: { pumps: [...] }. null when the answer is not
 * in that shape (the page shows a failure, never an empty forecourt). Rows
 * without a usable id are skipped. Sorted by pump number, numbers unknown last.
 */
export function pumpsFrom(response) {
  if (!Array.isArray(response?.pumps)) return null;
  return response.pumps
    .filter((p) => p && typeof p === 'object' && (typeof p.pumpId === 'string' || typeof p.pumpId === 'number'))
    .map((p) => {
      const st = pumpState(p.state);
      const number = Number.isInteger(p.number) && p.number > 0 ? p.number : null;
      const attendant = initialsOf(p.attendant?.name);
      const name = number === null ? 'Pump' : `Pump ${number}`;
      return {
        id: String(p.pumpId), number, name, islandId: p.islandId == null ? null : String(p.islandId),
        state: st, attendant,
        spoken: `${name}, ${st.known ? st.label.toLowerCase() : 'state not known'}${attendant ? `, ${attendant}` : ''}`,
      };
    })
    .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
}

/**
 * How full a tank is and how that is known.
 *   litres   the estimate when the server sent one, else the last dip, else null
 *   basis    'estimate' | 'dip' | null
 *   fill     0..1 when litres and capacity are both known, else null
 *   low      true/false from the station's own reorder level or the server's state; null when neither says
 */
export function tankLevel(t, now = Date.now()) {
  const capacity = numOf(t.capacityL);
  const cap = capacity !== null && capacity > 0 ? capacity : null;
  const estimate = numOf(t.estimatedNowL);
  const dip = numOf(t.lastDipL);
  const litres = estimate !== null && estimate >= 0 ? estimate : dip !== null && dip >= 0 ? dip : null;
  const basis = litres === null ? null : litres === estimate ? 'estimate' : 'dip';
  const reorder = numOf(t.reorderLevelL);
  const serverLow = upper(t.state) === 'LOW' ? true : null;
  const low = litres === null ? null : serverLow ?? (reorder !== null ? litres <= reorder : null);
  const ago = agoText(t.lastDipAt, now);
  return {
    litres, basis, capacity: cap, low,
    fill: litres !== null && cap !== null ? Math.max(0, Math.min(1, litres / cap)) : null,
    reorderFill: reorder !== null && cap !== null ? Math.max(0, Math.min(1, reorder / cap)) : null,
    reading: litres === null ? null : basis === 'estimate' ? (ago ? `estimated from a dip ${ago}` : 'estimated, dip time not known') : (ago ? `dip ${ago}` : 'dip time not known'),
  };
}

/** Tanks from the tanks read: { tanks: [...] }. null when the answer is not in that shape. */
export function tanksFrom(response, now = Date.now()) {
  if (!Array.isArray(response?.tanks)) return null;
  return response.tanks
    .filter((t) => t && typeof t === 'object' && (typeof t.tankId === 'string' || typeof t.tankId === 'number'))
    .map((t, i) => {
      const level = tankLevel(t, now);
      const label = text(t.label) || `Tank ${i + 1}`;
      const grade = text(t.grade) || null;
      const daysLeft = numOf(t.daysLeft);
      const litresText = level.litres === null ? '—' : `${Math.round(level.litres).toLocaleString('en-GH')} L`;
      return {
        id: String(t.tankId), label, grade, level,
        daysLeft: daysLeft !== null && daysLeft >= 0 ? daysLeft : null,
        litresText,
        spoken: level.litres === null
          ? `${label}${grade ? `, ${grade}` : ''}, level not known`
          : `${label}${grade ? `, ${grade}` : ''}, ${litresText}, ${level.reading}${level.low ? ', low' : ''}`,
      };
    });
}

/** The forecourt as the page draws it: islands of pumps (by island id, pumps with none on their own), and the tanks. */
export function forecourtOf({ pumps, tanks }) {
  const islands = new Map();
  for (const p of pumps || []) {
    const key = p.islandId ?? '_none';
    if (!islands.has(key)) islands.set(key, { id: key, name: null, pumps: [] });
    islands.get(key).pumps.push(p);
  }
  const list = [...islands.values()];
  list.forEach((isl, i) => { isl.name = list.length > 1 ? `Island ${i + 1}` : 'Pumps'; });
  return { islands: list, tanks: tanks || [] };
}

/** Counts above the board: states are counted by what the server said; a pump with no known state is its own count. */
export function forecourtCounts({ pumps, tanks }) {
  const ps = pumps || [];
  const ts = tanks || [];
  return {
    pumps: ps.length,
    busy: ps.filter((p) => p.state.tone === 'busy').length,
    offline: ps.filter((p) => p.state.tone === 'off').length,
    issues: ps.filter((p) => p.state.tone === 'issue').length,
    unknownPumps: ps.filter((p) => !p.state.known).length,
    lowTanks: ts.filter((t) => t.level.low === true).length,
    unknownTanks: ts.filter((t) => t.level.litres === null).length,
  };
}
