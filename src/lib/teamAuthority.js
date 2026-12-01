// src/lib/teamAuthority.js
// Whom a person may act on in the team, as the server decides it
// (services/businessOS/employeeService.js assertMayManage): changing someone's
// role, their rights (for someone else), editing, suspending or removing them.
//
//   - the owner (and a full-access admin), holding '*', may act on anyone;
//   - nobody else acts on their own record ("Ask the owner");
//   - nor on anyone holding a right they do not hold themselves, or '*'.
//
// Both sides are compared as the server compares them: stored rights with
// old names are read as the dotted keys they stand for
// (config/permissionTemplates.js LEGACY_ALIASES).

/** Rows saved before the dotted keys keep old names; the server reads them as these. A name it does not know grants nothing. */
export const LEGACY_RIGHTS = {
  manage_employees: ['employees.view', 'employees.create', 'employees.update', 'employees.terminate'],
  view_finance: ['finance.view'], process_payroll: ['payroll.process'], manage_shifts: ['shifts.view', 'shifts.create', 'shifts.update'],
  manage_operations: ['storefront.manage'], approve_swaps: ['shifts.approve_swap'], approve_timeoff: ['shifts.approve_timeoff'],
  view_ledger: ['finance.view'], create_ledger_entry: ['finance.ledger.manage'], view_own_shifts: ['shifts.view'],
  scan_boarding: ['transit.manifests.manage'], update_housekeeping: ['hotel.housekeeping.manage'], take_orders: ['orders.manage'],
  send_kitchen_order: ['orders.manage'], update_kitchen_order: ['restaurant.kitchen.manage'], manage_reservations: ['reservations.manage'],
  check_in_guest: ['hotel.front_desk.manage'], assist_guest: ['hotel.guests.view'], 'team_access.manage': [],
};

/** A set of rights in the dotted keys the server checks (old names expanded, duplicates dropped). */
export const expandRights = (rights) => [...new Set((rights || []).flatMap((p) => LEGACY_RIGHTS[p] || [p]))];

/**
 * Whether the person acting may act on `target` (an employee row: userId, permissions).
 *
 * @param {{ userId?: any, permissions?: string[] }} target
 * @param {{ userId?: any, rights?: string[], unknown?: boolean }} actor
 *   `rights` are the actor's effective rights (GET /employees/me); `unknown`
 *   when they could not be fetched: the server then decides on the ceiling,
 *   and only the own-record rule, which needs no rights, is applied here.
 */
export function mayManage(target, { userId, rights = [], unknown = false } = {}) {
  if (!target) return false;
  if (rights.includes('*')) return true;
  if (target.userId != null && userId != null && String(target.userId) === String(userId)) return false;
  if (unknown) return true;
  const theirs = Array.isArray(target.permissions) ? target.permissions : [];
  if (theirs.includes('*')) return false;
  const ceiling = new Set(expandRights(rights));
  return expandRights(theirs).every((p) => ceiling.has(p));
}
