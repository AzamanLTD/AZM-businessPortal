/**
 * The kitchen display's answers, read as the server sends them.
 *
 *   GET /api/business-os/restaurant/kds        { success, board: { allOrders, byStation, totalActive, rushCount } }
 *   GET /api/business-os/restaurant/kds/stats  { success, stats: { totalOrders, newCount, preparingCount, readyCount,
 *                                                                  servedCount, cancelledCount, rushCount, avgPrepTimeMinutes } }
 *
 * The kitchen page read `data.orders` and `data.queueCount`, which are in
 * neither, so the kitchen screen showed no tickets however many were sent.
 */

/**
 * The statuses the server knows. It takes ONE of them, or none for the live
 * board (PENDING, HELD, NEW, PREPARING and READY; an older server sends only
 * NEW and PREPARING).
 */
export const KITCHEN_STATUSES = ['PENDING', 'HELD', 'NEW', 'PREPARING', 'READY', 'SERVED', 'CANCELLED'];
const ACTIVE = new Set(['NEW', 'PREPARING']);

/**
 * Tickets that are not in the kitchen yet, and why. The server refuses to
 * move them on (409 TICKET_NOT_IN_KITCHEN), so the board shows them with
 * their reason and no step.
 */
export const WAITING = {
  PENDING: { word: 'To confirm', tone: 'neutral', mark: 'waiting', reason: 'Waiting for a waiter to confirm it.' },
  HELD: { word: 'On hold', tone: 'hold', mark: 'paused', reason: 'Queued by a kitchen hold until it is released.' },
};
export const isWaiting = (ticket) => Object.hasOwn(WAITING, ticket?.status ?? '');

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
 *   rushCount      the rush tickets among those being cooked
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
    rushCount: active.filter((t) => t.isRush).length,
    longestWait: sentTimes.length ? Math.max(0, Math.floor((now - Math.min(...sentTimes)) / 60_000)) : null,
  };
}

// ── The kitchen rail ────────────────────────────────────────────────────────
// Four columns, one per step a ticket takes. The server hands tickets over one
// status at a time (none asked for = the live board), so the rail is put
// together from up to three answers. A ticket only moves column after the
// server has said it moved: the rail reads what came back, it never moves a
// ticket on its own.

/** The columns, left to right, with the words the kitchen uses for them. */
export const RAIL_COLUMNS = [
  { status: 'NEW', label: 'New', step: 'Start cooking' },
  { status: 'PREPARING', label: 'Cooking', step: 'Mark ready' },
  { status: 'READY', label: 'Ready', step: 'Hand over' },
  { status: 'SERVED', label: 'Handed over', step: null },
];

/** How many handed-over tickets the last column keeps in view, and how many more "Show more" adds (the server takes 1 to 200). */
export const HANDED_OVER_SHOWN = 8;
export const HANDED_OVER_STEP = 16;
export const HANDED_OVER_MAX = 200;
export const moreHandedOver = (shown) => Math.min(HANDED_OVER_MAX, shown + HANDED_OVER_STEP);

const timeOf = (value) => {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Rush tickets first, then the one sent longest ago: the order the kitchen should cook them in. */
const rushThenOldest = (a, b) => Number(Boolean(b.isRush)) - Number(Boolean(a.isRush))
  || (timeOf(a.sentAt) ?? Number.MAX_VALUE) - (timeOf(b.sentAt) ?? Number.MAX_VALUE);

/** The tickets not in the kitchen yet (PENDING and HELD), rush first. */
export const waitingTickets = (tickets) => (tickets || []).filter(isWaiting).sort(rushThenOldest);

/**
 * The rail's columns: [{ ...column, tickets }], rush tickets first in every
 * column but the handed-over one. `cooking` holds NEW and PREPARING
 * tickets, `ready` the READY ones and `served` the SERVED ones, each as the
 * server answered; a source that is not known (null) leaves its column
 * empty and is reported by the page, not drawn as "nothing here".
 */
export function railColumns({ cooking, ready, served } = {}, shown = HANDED_OVER_SHOWN) {
  const byStatus = (list, status) => (list || []).filter((t) => t.status === status);
  const latestFirst = (a, b) => (timeOf(b.servedAt) ?? -Infinity) - (timeOf(a.servedAt) ?? -Infinity);
  return RAIL_COLUMNS.map((column) => {
    let tickets;
    if (column.status === 'NEW') tickets = byStatus(cooking, 'NEW').sort(rushThenOldest);
    else if (column.status === 'PREPARING') tickets = byStatus(cooking, 'PREPARING').sort(rushThenOldest);
    else if (column.status === 'READY') tickets = byStatus(ready, 'READY').sort(rushThenOldest);
    else tickets = byStatus(served, 'SERVED').sort(latestFirst).slice(0, shown);
    return { ...column, tickets };
  });
}

/**
 * How long a ticket has waited in its column, counted from a time the server
 * gave: sent (new and cooking), ready (ready), served (handed over: how long
 * the whole ticket took). `minutes` is null when the server gave no time.
 *
 * `target` is the ticket's own target time, `targetPrepMinutes` (the server
 * works it out from the ticket or its slowest dish and sends null when it has
 * none; an older server sends `prepTimeMinutes`). It is null, never 0, when
 * unknown, and the rail then shows a dash.
 *
 * `tone` is the paper's colour: 'fresh' (white), 'cream' (past half its target)
 * and 'amber' (at or past it, `over`). It only applies while the ticket is
 * being cooked; with no target the tone stays 'fresh'.
 *
 * `stageMinutes` is how long the ticket has been in its current stage: from
 * `kitchenStateSince` when the server sends it, else from the time the server
 * stored for that stage (started, ready, sent). Null when neither exists.
 */
export function ticketAge(ticket, now = Date.now()) {
  const status = ticket?.status;
  const sent = timeOf(ticket?.sentAt);
  const from = status === 'READY' ? timeOf(ticket?.readyAt) : sent;
  const until = status === 'SERVED' ? timeOf(ticket?.servedAt) : now;
  const minutes = from == null || until == null ? null : Math.max(0, Math.floor((until - from) / 60_000));
  const given = ticket?.targetPrepMinutes ?? ticket?.prepTimeMinutes;
  const target = given === null || given === undefined || given === '' ? NaN : Number(given);
  const known = Number.isFinite(target) && target > 0;
  const cooking = status === 'NEW' || status === 'PREPARING';
  let tone = 'fresh';
  if (cooking && minutes != null && known) {
    tone = minutes >= target ? 'amber' : minutes >= target / 2 ? 'cream' : 'fresh';
  }
  const stageFrom = timeOf(ticket?.kitchenStateSince)
    ?? (status === 'PREPARING' ? timeOf(ticket?.startedAt) : status === 'READY' ? timeOf(ticket?.readyAt) : status === 'NEW' ? sent : null);
  const stageMinutes = stageFrom == null || !(cooking || status === 'READY') ? null : Math.max(0, Math.floor((now - stageFrom) / 60_000));
  return { minutes, tone, over: tone === 'amber', target: known ? target : null, stageMinutes };
}
