import { request } from './apiCore';

export const validMinutes = (minutes) => Number.isInteger(minutes) && minutes >= 1 && minutes <= 180;
const iso = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const active = (ticket) => ['NEW', 'PREPARING'].includes(ticket.status) && ticket.dineInTab?.status === 'OPEN';
const identifier = (id) => typeof id === 'string' && id.trim() !== '';

// An absent location field cannot stand in for a ticket explicitly issued
// without a branch. The server checks the grant for this exact outlet.
export function canEstimate(ticket, businessId) {
  return active(ticket) && identifier(businessId) && ticket.businessProfileId === businessId
    && identifier(ticket.id) && identifier(ticket.dineInTab.id)
    && (ticket.locationId === null || (identifier(ticket.locationId) && ticket.locationId.length <= 64))
    && iso(ticket.updatedAt) && iso(ticket.sentAt);
}

export function estimatedReadyAt(ticket) {
  if (!active(ticket) || !iso(ticket.sentAt) || !Number.isInteger(ticket.prepTimeMinutes) || ticket.prepTimeMinutes < 1) return null;
  const date = new Date(Date.parse(ticket.sentAt) + ticket.prepTimeMinutes * 60000);
  return Number.isFinite(date.getTime()) ? date : null;
}

export const readyTime = (when) => when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export async function reviseEstimate(ticket, businessId, minutesFromNow) {
  if (!canEstimate(ticket, businessId) || !validMinutes(minutesFromNow)) {
    throw new Error('Check the ticket and minutes.');
  }
  const response = await request(`/api/business-os/restaurant/kds/${encodeURIComponent(ticket.id)}/estimate`, {
    method: 'PATCH',
    headers: { 'x-azaman-business': businessId },
    body: JSON.stringify({ locationId: ticket.locationId, expectedUpdatedAt: ticket.updatedAt, minutesFromNow }),
  });
  const saved = response?.order;
  if (response?.success !== true || saved?.id !== ticket.id || !iso(saved.updatedAt)
    || Date.parse(saved.updatedAt) <= Date.parse(ticket.updatedAt)
    || !Number.isInteger(saved.prepTimeMinutes) || saved.prepTimeMinutes < minutesFromNow) {
    throw new Error('The estimate could not be confirmed.');
  }
  return saved;
}

// Display only the names and quantities from the assigned table. Keep the
// original time on its own if an older server omits dishes or a line is bad.
function dishSummary(dishes) {
  if (!Array.isArray(dishes) || !dishes.length || !dishes.every((dish) =>
    identifier(dish?.name) && Number.isSafeInteger(dish.quantity) && dish.quantity > 0)) return null;
  const lines = dishes.slice(0, 2).map(({ name, quantity }) => `${quantity} × ${name.trim()}`);
  if (dishes.length > 2) lines.push(`+${dishes.length - 2} more`);
  return lines.join(' · ');
}

// A faulty optional estimate must never hide an urgent bill or a ready dish.
// Only the server's assigned-waiter feed supplies these rows.
export function estimateAlerts(estimates, alerts) {
  if (!Array.isArray(estimates)) return [];
  const unassigned = new Set(alerts.filter((row) => !row.mine).map((row) => row.tabId));
  const unique = new Map();
  for (const row of estimates) {
    if (!identifier(row?.tabId) || row.mine === false || !identifier(row.ticketId) || !iso(row.readyBy) || unassigned.has(row.tabId)
      || !(row.tableName === null || typeof row.tableName === 'string')) continue;
    unique.set(JSON.stringify([row.tabId, row.ticketId]), {
      kind: 'ESTIMATE', tabId: row.tabId, tableName: row.tableName?.trim() || null, mine: true,
      ticketId: row.ticketId, ticketNumber: Number.isInteger(row.ticketNumber) ? row.ticketNumber : null,
      readyBy: row.readyBy, dishSummary: dishSummary(row.dishes),
    });
  }
  return [...unique.values()];
}
