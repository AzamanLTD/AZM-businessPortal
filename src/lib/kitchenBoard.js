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

/** The statuses the server knows. It takes ONE of them, or none for "being cooked". */
export const KITCHEN_STATUSES = ['NEW', 'PREPARING', 'READY', 'SERVED', 'CANCELLED'];
const ACTIVE = new Set(['NEW', 'PREPARING']);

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
