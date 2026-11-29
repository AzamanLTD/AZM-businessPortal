/**
 * The stack: which pages are open on the desk, in what order, and which one
 * is the full sheet.
 *
 * The address bar decides which sheet is in use. Everything here follows from
 * "the address is now X": if X's page is already open it comes forward where
 * it lies, otherwise it is laid down beside the sheet that was in use. The
 * other sheets fold to spines and keep what was on them.
 *
 * Pure functions over plain data, so the rules can be tested without a browser.
 */

/** No more sheets than this, however wide the screen. */
export const MOST_PANES = 8;

/** Only what a sheet needs of a router location; `state` rides along untouched. */
export const slim = (location) => ({
  pathname: location.pathname || '/',
  search: location.search || '',
  hash: location.hash || '',
  state: location.state ?? null,
  key: location.key || 'default',
});

export const hrefOf = (location) => `${location.pathname}${location.search || ''}${location.hash || ''}`;

/**
 * @param {object} start
 * @param {string} start.home          the page that is always first and never closed
 * @param {string} start.key           the page the address is on now
 * @param {object} start.location      that address
 * @param {Array<{key:string, href:string}>} [start.remembered]  sheets left open last time
 */
export function initStack({ home, key, location, remembered = [] }) {
  const panes = [];
  const seen = new Set();
  const lay = (pane) => { if (!seen.has(pane.key)) { seen.add(pane.key); panes.push(pane); } };
  // A sheet from last time is asleep: it shows its spine and is not drawn
  // (or asked for anything) until someone opens it.
  const asleep = (k, href) => {
    const [path, hash = ''] = String(href || k).split('#');
    const [pathname, search = ''] = path.split('?');
    return {
      key: k, used: 0, asleep: true,
      location: { pathname: pathname || k, search: search ? `?${search}` : '', hash: hash ? `#${hash}` : '', state: null, key: 'default' },
    };
  };
  lay(asleep(home, home));
  remembered.slice(0, MOST_PANES).forEach((r) => { if (r && typeof r.key === 'string') lay(asleep(r.key, r.href)); });
  const state = { home, panes, activeKey: home, clock: 0 };
  return visit(state, key, location, MOST_PANES);
}

/** The address arrived at `key`. */
export function visit(state, key, location, most = MOST_PANES) {
  const clock = state.clock + 1;
  const loc = slim(location);
  let panes;
  if (state.panes.some((p) => p.key === key)) {
    panes = state.panes.map((p) => (p.key === key ? { ...p, location: loc, used: clock, asleep: false } : p));
  } else {
    const at = state.panes.findIndex((p) => p.key === state.activeKey);
    panes = [...state.panes];
    panes.splice(at + 1, 0, { key, location: loc, used: clock, asleep: false });
  }
  return trim({ ...state, panes, activeKey: key, clock }, most);
}

/** A sheet moved within itself while it was not the one in use. */
export function relocate(state, key, location) {
  if (!state.panes.some((p) => p.key === key)) return state;
  return { ...state, panes: state.panes.map((p) => (p.key === key ? { ...p, location: slim(location) } : p)) };
}

/**
 * Fold away the sheets used longest ago until `most` remain. Home stays, the
 * sheet in use stays, and so does the one used just before it (the page a
 * person is most likely going back to).
 */
export function trim(state, most = MOST_PANES) {
  const limit = Math.max(1, Math.min(MOST_PANES, most));
  if (state.panes.length <= limit) return state;
  const keep = new Set([state.home, state.activeKey]);
  const before = [...state.panes].filter((p) => !keep.has(p.key)).sort((a, b) => b.used - a.used)[0];
  if (before && limit >= 3) keep.add(before.key);
  let panes = [...state.panes];
  while (panes.length > limit) {
    const oldest = panes.filter((p) => !keep.has(p.key)).sort((a, b) => a.used - b.used)[0];
    if (!oldest) break;
    panes = panes.filter((p) => p.key !== oldest.key);
  }
  return { ...state, panes };
}

/** The sheet to show when `key` is closed: the one to its left, else home. */
export function neighbourOf(state, key) {
  const at = state.panes.findIndex((p) => p.key === key);
  if (at < 0) return null;
  return state.panes[at - 1] || state.panes[at + 1] || null;
}

/**
 * Take a sheet off the desk. Home cannot be closed. Closing the sheet in use
 * leaves `activeKey` pointing at its neighbour; the caller moves the address
 * there, which is what actually brings it forward.
 */
export function close(state, key) {
  if (key === state.home || !state.panes.some((p) => p.key === key)) return state;
  const next = key === state.activeKey ? neighbourOf(state, key) : null;
  return {
    ...state,
    panes: state.panes.filter((p) => p.key !== key),
    activeKey: next ? next.key : state.activeKey,
  };
}

export function stackReducer(state, action) {
  switch (action.type) {
    case 'visit': return visit(state, action.key, action.location, action.most);
    case 'relocate': return relocate(state, action.key, action.location);
    case 'close': return close(state, action.key);
    case 'trim': return trim(state, action.most);
    default: return state;
  }
}

/** What to remember between visits: which sheets, and where each was. */
export const remember = (state) => state.panes
  .filter((p) => p.key !== state.home)
  .map((p) => ({ key: p.key, href: hrefOf(p.location) }));
