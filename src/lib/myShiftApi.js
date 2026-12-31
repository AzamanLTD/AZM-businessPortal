// src/lib/myShiftApi.js
// A member of staff's own shifts at one workplace, as the server serves them
// (AZM-backend routes/businessOSRoutes.js, services/businessOS/shiftService.js).
// None of these asks for a right: each answers the signed-in person about
// themselves. Every request names the workplace in x-azaman-business, so the
// server never picks another of the person's jobs, and every row that comes
// back is checked to be this person's at this workplace.
//
//   GET  /api/business-os/employees/me         { success, employee } the ACTIVE employment there, or null
//   GET  /api/business-os/employees/work/brief?shiftId=…   { success, businessProfileId, shiftId, metrics, checked, items }
//   GET  /api/business-os/employees/my-shifts  { success, shifts } every shift, earliest start first
//   POST /api/business-os/employees/shifts/:id/clock-in   { success, shift }; CLOCKED_IN, or LATE after the start time
//   POST /api/business-os/employees/shifts/:id/clock-out  { success, shift: { shift, workedHours, accruedThisShift } }
//
// The shifts are asked for without dates, as the app does: a shift left open
// last week must still be found, or this would say there is nothing to end.
import { request } from './apiCore';

export const SHIFT_UNREADABLE = 'The answer could not be read.';

const STATUSES = ['SCHEDULED', 'CLOCKED_IN', 'LATE', 'CLOCKED_OUT', 'NO_SHOW'];
const same = (a, b) => a !== null && a !== undefined && a !== '' && String(a) === String(b);
const isTime = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const at = (value) => Date.parse(value);
const unreadable = () => Object.assign(new Error(SHIFT_UNREADABLE), { unreadable: true });

/** Whether an earlier answer may no longer be acted on: the server said no, or what it sent cannot be trusted. */
export const endsTrust = (error) => Boolean(error) && (error.unreadable === true || [401, 403].includes(error.statusCode));

/** On duty: clocked in, whether on time or late, and not out yet. */
export const isOpen = (shift) => (shift.status === 'CLOCKED_IN' || shift.status === 'LATE') && !shift.clockOutTime;
/** Closed by a clock-out the server recorded. */
export const isEnded = (shift) => shift.status === 'CLOCKED_OUT' && isTime(shift.clockOutTime);

/** One shift of this person at this workplace; anything else is refused, never skipped. */
export function readShift(row, { businessId, userId }) {
  if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id
    || !same(row.businessProfileId, businessId) || !same(row.userId, userId)
    || !STATUSES.includes(row.status) || !isTime(row.startTime) || !isTime(row.endTime)
    || (isOpen(row) && !isTime(row.clockInTime))) throw unreadable();
  return row;
}

/** The shift a clock-in or clock-out answer names, once it is the one asked about in the state asked for. */
export function readConfirmed(answer, kind, shiftId, who) {
  if (answer?.success !== true) throw unreadable();
  // Clock-out wraps the shift once more, beside the worked hours.
  const row = readShift(kind === 'end' ? answer.shift?.shift : answer.shift, who);
  if (row.id !== shiftId || !(kind === 'end' ? isEnded(row) : isOpen(row))) throw unreadable();
  return row;
}

/**
 * What the person can do now, by the app's own rule (WorkSchedule.startableAt):
 * a scheduled shift that is not over and has begun, or begins later today. An
 * overnight shift that began yesterday is therefore still startable.
 */
export function shiftView(shifts, now) {
  const today = new Date(now).toDateString();
  const isToday = (iso) => new Date(iso).toDateString() === today;
  const byStart = [...shifts].sort((a, b) => at(a.startTime) - at(b.startTime));
  const open = byStart.find(isOpen) || null;
  const ahead = byStart.filter((s) => s.status === 'SCHEDULED' && at(s.endTime) > now);
  const startable = open ? null : ahead.find((s) => at(s.startTime) <= now || isToday(s.startTime)) || null;
  const next = open || startable ? null : ahead[0] || null;
  const ended = byStart.filter((s) => isEnded(s) && isToday(s.clockOutTime))
    .sort((a, b) => at(b.clockOutTime) - at(a.clockOutTime))[0] || null;
  return { open, startable, next, ended };
}

// The checks name personal duties. A future shift or a shared station queue
// is context only. Do not turn a partial answer into an empty handover list.
const context = new Set(['Later today', 'Waiting at station', 'You acknowledged']);
const assignments = new Set(['Cover requests', 'Open tabs', 'Kitchen tickets', 'Stock counts', 'Room tasks', 'Active trips']);
export function readShiftBrief(answer, who, shiftId) {
  if (answer?.success !== true || !same(answer.businessProfileId, who.businessId)
    || answer.shiftId !== shiftId || !Array.isArray(answer.metrics)
    || !Array.isArray(answer.checked) || !Array.isArray(answer.items)) throw unreadable();
  const labels = new Set();
  const checked = new Set();
  const items = new Set();
  for (const row of answer.metrics) {
    const { label, value } = row || {};
    if ((!assignments.has(label) && !context.has(label)) || labels.has(label)
      || !Number.isSafeInteger(value) || value < 0) throw unreadable();
    labels.add(label);
    if (assignments.has(label)) {
      const duty = label === 'Cover requests' ? 'Pending cover requests' : label;
      checked.add(duty);
      if (value > 0) items.add(duty + ': ' + value);
    }
  }
  if (!labels.has('Later today') || !labels.has('Cover requests')
    || labels.has('Waiting at station') !== labels.has('You acknowledged')
    || checked.size !== answer.checked.length || items.size !== answer.items.length
    || !answer.checked.every(label => checked.delete(label))
    || !answer.items.every(item => items.delete(item?.text))) throw unreadable();
  return {
    metrics: answer.metrics.map(({ label, value }) => ({ label, value })),
    needsReview: answer.items.length > 0,
    station: labels.has('Waiting at station'),
  };
}

const headers = (businessId) => ({ 'x-azaman-business': businessId });
const post = (kind, who, shiftId) => request(
  `/api/business-os/employees/shifts/${encodeURIComponent(shiftId)}/${kind === 'end' ? 'clock-out' : 'clock-in'}`,
  { method: 'POST', headers: headers(who.businessId) },
).then((answer) => readConfirmed(answer, kind, shiftId, who));

export const myShiftApi = {
  /** Whether the person is active staff of exactly this business. */
  worksHere: async (who) => {
    const answer = await request('/api/business-os/employees/me', { headers: headers(who.businessId) });
    if (answer?.success !== true || answer.employee === undefined) throw unreadable();
    const job = answer.employee;
    if (job === null) return false;
    if (!job.id || !same(job.businessProfileId, who.businessId) || !same(job.userId, who.userId)) throw unreadable();
    return job.status === 'ACTIVE';
  },
  list: async (who) => {
    const answer = await request('/api/business-os/employees/my-shifts', { headers: headers(who.businessId) });
    if (answer?.success !== true || !Array.isArray(answer.shifts)) throw unreadable();
    return answer.shifts.map((row) => readShift(row, who));
  },
  brief: async (who, shiftId, signal) => {
    const answer = await request('/api/business-os/employees/work/brief?shiftId=' + encodeURIComponent(shiftId),
      { headers: headers(who.businessId), signal });
    return readShiftBrief(answer, who, shiftId);
  },
  start: (who, shiftId) => post('start', who, shiftId),
  end: (who, shiftId) => post('end', who, shiftId),
};
