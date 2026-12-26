/**
 * The open pages: which there are, in what order, which one is in use, and
 * which one (if any) lies beside it.
 *
 * The address bar decides which page is in use. Everything here follows from
 * "the address is now X": if X's page is already open it comes forward,
 * otherwise it is opened next to the one that was in use. The others are out
 * of sight and keep what was on them.
 *
 * Two pages may lie side by side: `split` names the second one and the side
 * it is on. Going to a third page changes the page in use and leaves the
 * second where it is; going to the second itself only moves the attention, so
 * the two stay where they lie.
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
  // A sheet from last time is asleep: it shows its tab and is not drawn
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
  const state = { home, panes, activeKey: home, clock: 0, split: null };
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
  // The page beside the one in use was chosen: the two change parts, not places.
  const split = state.split?.key === key && state.activeKey !== key
    ? { key: state.activeKey, side: other(state.split.side) }
    : state.split ?? null;
  return trim({ ...state, panes, activeKey: key, clock, split }, most);
}

const other = (side) => (side === 'left' ? 'right' : 'left');

/**
 * Put a page on one side, beside the page in use. When it is the page in use
 * that is put aside, the page used before it takes the other half.
 * @param {any} state
 * @param {string} key
 * @param {'left'|'right'} side
 */
export function beside(state, key, side) {
  if (!state.panes.some((p) => p.key === key)) return state;
  let at = { key, side };
  if (key === state.activeKey) {
    const partner = state.split
      ? state.panes.find((p) => p.key === state.split.key)
      : [...state.panes].filter((p) => p.key !== key).sort((a, b) => b.used - a.used)[0];
    if (!partner) return state;
    at = { key: partner.key, side: other(side) };
  }
  return { ...state, split: at, panes: state.panes.map((p) => (p.key === at.key && p.asleep ? { ...p, asleep: false } : p)) };
}

/** Back to one page: the one in use. */
export const alone = (state) => (state.split ? { ...state, split: null } : state);

/** A tab was put in another place. Home stays first. `to` counts the places before the move. */
export function move(state, key, to) {
  const from = state.panes.findIndex((p) => p.key === key);
  if (from < 1) return state;
  const panes = [...state.panes];
  const [pane] = panes.splice(from, 1);
  panes.splice(Math.max(1, to > from ? to - 1 : to), 0, pane);
  return panes.every((p, i) => p === state.panes[i]) ? state : { ...state, panes };
}

/** A sheet moved within itself while it was not the one in use. */
export function relocate(state, key, location) {
  if (!state.panes.some((p) => p.key === key)) return state;
  return { ...state, panes: state.panes.map((p) => (p.key === key ? { ...p, location: slim(location) } : p)) };
}

/**
 * Close the pages used longest ago until `most` remain. Home stays, the page in
 * use stays, and so do the one beside it and the one used just before it (the
 * page a person is most likely going back to).
 */
export function trim(state, most = MOST_PANES) {
  const limit = Math.max(1, Math.min(MOST_PANES, most));
  if (state.panes.length <= limit) return state;
  const keep = new Set([state.home, state.activeKey]);
  if (state.split) keep.add(state.split.key);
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

/** The page to show when `key` is closed: the one beside it, else the tab before it, else home. */
export function neighbourOf(state, key) {
  if (key === state.activeKey && state.split) return state.panes.find((p) => p.key === state.split.key) || null;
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
    // Two become one when either of them closes.
    split: state.split && key !== state.activeKey && key !== state.split.key ? state.split : null,
  };
}

export function stackReducer(state, action) {
  switch (action.type) {
    case 'visit': return visit(state, action.key, action.location, action.most);
    case 'relocate': return relocate(state, action.key, action.location);
    case 'close': return close(state, action.key);
    case 'beside': return beside(state, action.key, action.side);
    case 'alone': return alone(state);
    case 'move': return move(state, action.key, action.to);
    default: return state;
  }
}

/** What to remember between visits: which sheets, and where each was. */
export const remember = (state) => state.panes
  .filter((p) => p.key !== state.home)
  .map((p) => ({ key: p.key, href: hrefOf(p.location) }));
