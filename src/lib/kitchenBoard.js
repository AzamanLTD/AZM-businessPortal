/**
 * The kitchen display's answers, read as the server sends them.
 *
 *   GET /api/business-os/restaurant/kds        { success, board: { allOrders, byStation, totalActive, rushCount,
 *                                                                  counts: { PENDING, HELD, NEW, PREPARING, READY }, stations } }
 *   GET /api/business-os/restaurant/kds/stats  { success, stats: { totalOrders, newCount, preparingCount, readyCount,
 *                                                                  servedCount, cancelledCount, rushCount, avgPrepTimeMinutes } }
 *
 * With no status asked for, the board is every live ticket: PENDING (waiting
 * for a waiter to confirm), HELD (queued while the kitchen is on hold), NEW,
 * PREPARING and READY (on the pass). SERVED and CANCELLED leave the board.
 *
 * The kitchen page read `data.orders` and `data.queueCount`, which are in
 * neither, so the kitchen screen showed no tickets however many were sent.
 */

/** The statuses the server knows. It takes ONE of them, or none for the live board. */
export const KITCHEN_STATUSES = ['PENDING', 'HELD', 'NEW', 'PREPARING', 'READY', 'SERVED', 'CANCELLED'];
const ACTIVE = new Set(['NEW', 'PREPARING']);

/** The tickets the live board holds; anything else leaves it. */
export const LIVE_STATUSES = ['PENDING', 'HELD', 'NEW', 'PREPARING', 'READY'];

/** The board's columns, left to right, in the words the floor uses. */
export const BOARD_COLUMNS = [
  { status: 'PENDING', title: 'Waiting for a waiter', empty: 'Nothing waiting to be confirmed.' },
  { status: 'HELD', title: 'Held for the kitchen', empty: 'Nothing held.' },
  { status: 'NEW', title: 'New', empty: 'No new tickets.' },
  { status: 'PREPARING', title: 'Cooking', empty: 'Nothing on the stove.' },
  { status: 'READY', title: 'Ready on the pass', empty: 'Nothing waiting to go out.' },
];

/** How often the board is asked again: every 15 s when nothing is live, a slow safety net when the kitchen room is. */
export const POLL_FALLBACK_MS = 15_000;
export const POLL_SAFETY_MS = 120_000;
export function boardPollInterval({ connected, joined }) {
  return connected && joined ? POLL_SAFETY_MS : POLL_FALLBACK_MS;
}

/** The station a line is cooked at: its own, else its ticket's. */
export const stationOfItem = (item, ticket) => item?.station || ticket?.station || null;

/** The stations to offer as chips: the server's list when it sends one, else every station on the tickets. */
export function boardStations(response, tickets = ticketsFrom(response)) {
  const sent = response?.board?.stations;
  if (Array.isArray(sent) && sent.length > 0) return [...new Set(sent.filter(Boolean))].sort();
  return [...new Set((tickets || []).flatMap((t) => (t.items || []).map((i) => stationOfItem(i, t))).filter(Boolean))].sort();
}

/**
 * The tickets one station cooks, each with only that station's lines. A ticket
 * with no line there is left out. 'ALL' (or nothing) is every ticket, whole.
 */
export function filterByStation(tickets, station) {
  if (!station || station === 'ALL') return tickets || [];
  const out = [];
  for (const ticket of tickets || []) {
    const items = (ticket.items || []).filter((i) => stationOfItem(i, ticket) === station);
    if (items.length > 0) out.push({ ...ticket, items });
    else if ((ticket.items || []).length === 0 && ticket.station === station) out.push(ticket);
  }
  return out;
}

/** The live tickets in their columns: { PENDING: [], HELD: [], NEW: [], PREPARING: [], READY: [] }. */
export function groupByColumn(tickets) {
  const columns = Object.fromEntries(LIVE_STATUSES.map((s) => [s, []]));
  for (const ticket of tickets || []) if (columns[ticket.status]) columns[ticket.status].push(ticket);
  return columns;
}

/**
 * Which columns to draw. The kitchen's own three always; the waiter's column
 * when the restaurant asks waiters to confirm (or something is waiting there),
 * the held column when the kitchen is on hold (or something is still held).
 */
export function visibleColumns(columns, { kitchenRouting, holdActive } = {}) {
  return BOARD_COLUMNS.filter(({ status }) => {
    if (status === 'PENDING') return kitchenRouting === 'CONFIRM' || (columns?.PENDING?.length ?? 0) > 0;
    if (status === 'HELD') return Boolean(holdActive) || (columns?.HELD?.length ?? 0) > 0;
    return true;
  });
}

/** Rush first, then the ticket number: the order the server sends them in. */
export function sortTickets(tickets) {
  return [...tickets].sort((a, b) => (Number(Boolean(b.isRush)) - Number(Boolean(a.isRush)))
    || ((a.ticketNumber ?? 0) - (b.ticketNumber ?? 0))
    || String(a.sentAt || '').localeCompare(String(b.sentAt || '')));
}

/**
 * A ticket the server sent over the socket, put on a list of tickets: it
 * replaces the one with its id, or joins the list; a ticket whose status the
 * list does not keep (SERVED, CANCELLED on the live board) leaves it.
 */
export function upsertTicket(tickets, order, keep = LIVE_STATUSES) {
  const list = tickets || [];
  if (!order?.id) return list;
  const rest = list.filter((t) => t.id !== order.id);
  if (!keep.includes(order.status)) return rest.length === list.length ? list : rest;
  return sortTickets([...rest, order]);
}

/** The same, on a whole GET /restaurant/kds answer (as the page caches it). Nothing cached stays nothing. */
export function withTicket(response, order, keep = LIVE_STATUSES) {
  if (!response) return response;
  const before = ticketsFrom(response);
  const after = upsertTicket(before, order, keep);
  if (after === before) return response;
  return { ...response, board: { ...(response.board || {}), allOrders: after } };
}

/** Several tickets at once (a confirmed tab, a released queue). */
export function withTickets(response, orders, keep = LIVE_STATUSES) {
  return (orders || []).reduce((r, o) => withTicket(r, o, keep), response);
}

/**
 * Whether a socket event is for the board on screen. A board for one branch
 * takes only that branch's tickets; the whole business's board takes them all.
 */
export function eventInScope(payload, locationId) {
  if (!locationId) return true;
  return (payload?.locationId ?? payload?.order?.locationId ?? null) === locationId;
}

/**
 * The kitchen settings answer with a kds_hold_changed event put in. The event
 * carries the hold of the room it was sent for (payload.locationId); it is
 * only taken when that is the hold on screen (the same branch, or both the
 * whole business). Otherwise null: ask the server again.
 */
export function withHoldEvent(settingsResponse, payload, locationId = null) {
  if (!settingsResponse?.settings) return null;
  if ((payload?.locationId ?? null) !== (locationId ?? null)) return null;
  const s = settingsResponse.settings;
  return {
    ...settingsResponse,
    settings: {
      ...s,
      hold: {
        ...(s.hold || {}),
        holdActive: Boolean(payload.holdActive),
        holdSetById: payload.holdSetById ?? null,
        holdSetByName: payload.holdSetByName ?? null,
        holdSetAt: payload.holdSetAt ?? null,
      },
      queuedCount: Number.isFinite(payload.queuedCount) ? payload.queuedCount : s.queuedCount,
    },
  };
}

/** Where a ticket is going, for the person at the counter: the table, the guest, or the counter. */
export function ticketPlace(ticket) {
  const tab = ticket?.dineInTab;
  return tab?.table?.label || ticket?.tableNumber || tab?.guestLabel || tab?.customer?.username || 'Bar / counter';
}

/**
 * The tickets waiting for a waiter, by the tab they are on, oldest tab first.
 * [{ tabId (null for a ticket on no tab), place, tickets }]
 */
export function pendingByTab(tickets) {
  const groups = new Map();
  for (const ticket of tickets || []) {
    if (ticket.status !== 'PENDING') continue;
    const tabId = ticket.dineInTab?.id ?? null;
    const key = tabId ?? `ticket:${ticket.id}`;
    if (!groups.has(key)) groups.set(key, { tabId, place: ticketPlace(ticket), tickets: [] });
    groups.get(key).tickets.push(ticket);
  }
  const first = (g) => Math.min(...g.tickets.map((t) => new Date(t.sentAt).getTime()).filter(Number.isFinite), Infinity);
  return [...groups.values()].sort((a, b) => first(a) - first(b));
}

/** The ids still held among those picked: a released or declined ticket drops out of the pick. */
export function stillHeld(selected, tickets) {
  const held = new Set((tickets || []).filter((t) => t.status === 'HELD').map((t) => t.id));
  return [...(selected || [])].filter((id) => held.has(id));
}

/** The tickets on a board, in the server's order (rush first, then ticket number). */
export function ticketsFrom(response) {
  const board = response?.board;
  if (Array.isArray(board?.allOrders)) return board.allOrders;
  if (Array.isArray(response?.data?.orders)) return response.data.orders;
  return [];
}

/**
 * The three figures over the board.
 *
 *   avgTicketTime  the server's average minutes from sent to ready, or null when it has none
 *   activeCount    tickets being cooked now
 *   queueCount     those tickets by station (a ticket counts once at each station it has items for)
 *   longestWait    minutes since the oldest ticket still being cooked was sent, or null when none is
 */
export function kitchenSummary(statsResponse, tickets, now = Date.now()) {
  const stats = statsResponse?.stats || {};
  const active = (tickets || []).filter((t) => ACTIVE.has(t.status));
  const queueCount = {};
  for (const ticket of active) {
    const stations = new Set((ticket.items || []).map((i) => i.station || ticket.station || 'HOT'));
    if (stations.size === 0) stations.add(ticket.station || 'HOT');
    for (const station of stations) queueCount[station] = (queueCount[station] || 0) + 1;
  }
  const sentTimes = active.map((t) => new Date(t.sentAt).getTime()).filter(Number.isFinite);
  const avg = Number(stats.avgPrepTimeMinutes);
  return {
    avgTicketTime: Number.isFinite(avg) && avg > 0 ? Math.round(avg) : null,
    activeCount: active.length,
    queueCount,
    longestWait: sentTimes.length ? Math.max(0, Math.floor((now - Math.min(...sentTimes)) / 60_000)) : null,
  };
}
