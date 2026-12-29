// src/lib/floorAttentionApi.js
// What needs a waiter on the restaurant floor, as the server serves it
// (AZM-backend routes/dineInRoutes.js). Every request names the workplace in
// x-azaman-business, so the server never answers for another of the person's jobs.
//
//   GET  /api/business-os/employees/me           { success, employee } the ACTIVE employment there, or null
//   GET  /api/dine-in/floor/attention            { success, onDuty, alerts: [{ tabId, tableName, kind, mine }] }
//   POST /api/dine-in/floor/tabs/:tabId/claim    { success, table: { tabId, mine, ... } }
//
// The server picks the tables: the person's own, and those nobody has taken
// (mine: false). An answer in any other shape is refused whole, so a missing
// alert is never mistaken for a quiet floor.
import { estimateAlerts } from './kitchenEstimate';
import { request } from './apiCore';

export const ATTENTION_UNREADABLE = 'The answer could not be read.';
export const ALERT_KINDS = ['ARRIVAL', 'BILL', 'READY', 'ORDER'];
/** Any one of these lets a person wait tables (dineInRoutes.js floorServe). */
export const FLOOR_RIGHTS = ['restaurant.floor.serve', 'restaurant.dinein.manage'];

// An unanswered check must fail before the alerts on screen grow old.
const ANSWER_WITHIN = 10_000;

const unreadable = () => new Error(ATTENTION_UNREADABLE);
const same = (a, b) => a !== null && a !== undefined && a !== '' && String(a) === String(b);
const headers = (businessId) => ({ 'x-azaman-business': businessId });

/** One alert, named by its table and its reason: the same one in every answer that repeats it. */
export const alertKey = (alert) => alert.kind === 'ESTIMATE'
  ? JSON.stringify([alert.kind, alert.tabId, alert.ticketId, alert.readyBy])
  : `${alert.tabId}:${alert.kind}`;

/** { onDuty, alerts }, with a repeated alert listed once and none for someone off duty. */
export function readAttention(answer) {
  if (answer?.success !== true || typeof answer.onDuty !== 'boolean' || !Array.isArray(answer.alerts)) throw unreadable();
  const alerts = new Map();
  for (const row of answer.alerts) {
    if (!row || typeof row.tabId !== 'string' || !row.tabId || !ALERT_KINDS.includes(row.kind) || typeof row.mine !== 'boolean'
      || !(row.tableName === null || typeof row.tableName === 'string')) throw unreadable();
    const alert = { tabId: row.tabId, tableName: row.tableName?.trim() || null, kind: row.kind, mine: row.mine };
    if (!alerts.has(alertKey(alert))) alerts.set(alertKey(alert), alert);
  }
  const reasons = [...alerts.values()];
  return { onDuty: answer.onDuty, alerts: answer.onDuty ? [...reasons, ...estimateAlerts(answer.estimates, reasons)] : [] };
}

export const floorAttentionApi = {
  /** Whether the person is active staff of exactly this business and may wait its tables. */
  mayServe: async ({ businessId, userId }) => {
    const answer = await request('/api/business-os/employees/me', { headers: headers(businessId) });
    if (answer?.success !== true || answer.employee === undefined) throw unreadable();
    const job = answer.employee;
    if (job === null) return false;
    if (!same(job.businessProfileId, businessId) || !same(job.userId, userId)) throw unreadable();
    const rights = job.effectivePermissions || job.permissions || [];
    return job.status === 'ACTIVE' && ['*', ...FLOOR_RIGHTS].some((right) => rights.includes(right));
  },
  read: async ({ businessId }) => readAttention(
    await request('/api/dine-in/floor/attention', { headers: headers(businessId), timeoutMs: ANSWER_WITHIN }),
  ),
  /** Take a table nobody has. Resolves only when the server says the table is this person's. */
  claim: async ({ businessId }, tabId) => {
    const answer = await request(`/api/dine-in/floor/tabs/${encodeURIComponent(tabId)}/claim`,
      { method: 'POST', headers: headers(businessId) });
    if (answer?.success !== true || answer.table?.tabId !== tabId || answer.table.mine !== true) throw unreadable();
    return answer.table;
  },
};
