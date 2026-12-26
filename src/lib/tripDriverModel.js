// src/lib/tripDriverModel.js
// Who drives a trip, read from the two answers the server gives:
//   GET /api/business-os/transit/drivers   { success, roster: [assignment + employee, trip, vehicle] }
//   GET /api/business-os/employees         { success, employees: [employee + user] }
// Pure functions, so the rules are tested apart from the dialog.

import { toLocalInput } from '@/lib/transitView';

export const ASSIGNMENT_STATUS = {
  ASSIGNED: { label: 'Assigned', tone: 'neutral' },
  CHECKED_IN: { label: 'Checked in', tone: 'cool' },
  ON_DUTY: { label: 'On duty', tone: 'go', mark: 'live' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'stop' },
};

// services/businessOS/transitOpsService.js assignDriver: the roles it takes, the assignments that
// keep a driver busy, and the trips nobody can be put on.
const DRIVING_ROLES = ['DRIVER', 'MANAGER'];
const LIVE = ['ASSIGNED', 'CHECKED_IN', 'ON_DUTY'];
const CLOSED_TRIPS = ['CANCELLED', 'ARRIVED', 'COMPLETED'];

export const isLive = (a) => LIVE.includes(a?.status);
export const takesDrivers = (trip) => Boolean(trip?.status) && !CLOSED_TRIPS.includes(String(trip.status).toUpperCase());

/** What the server calls a person: their username, else their title. */
export const driverLabel = (e) => e?.user?.displayName || e?.user?.username || e?.title || 'Unnamed staff member';

export const onTrip = (roster, tripId) => (roster || []).filter((a) => a.tripId === tripId);

/**
 * Who can be offered for a trip: active drivers and managers not already on it. Recheck eligibility immediately before sending.
 */
export function candidates(employees, roster, tripId) {
  const already = new Set(onTrip(roster, tripId).filter(isLive).map((a) => a.employeeId));
  return (employees || []).filter((e) => e.status === 'ACTIVE' && DRIVING_ROLES.includes(e.role) && !already.has(e.id));
}

/** The person's other trips that are still to finish, the nearest to this departure first. */
export function otherTrips(roster, employeeId, trip) {
  const at = new Date(trip.departureAt).getTime();
  const gap = (a) => Math.abs(new Date(a.trip.departureAt).getTime() - at);
  return (roster || [])
    .filter((a) => a.employeeId === employeeId && a.tripId !== trip.id && isLive(a) && takesDrivers(a.trip))
    .sort((a, b) => gap(a) - gap(b));
}

/** The server compares arrival times: a trip without one, on either side, is not checked for a clash. */
export const clashUnchecked = (trip, others) => !trip.arrivalAt || others.some((a) => !a.trip.arrivalAt);

/** The day the assignment is rostered for: the departure's own day, as the Drivers page reads it. */
export const rosterDay = (departureAt) => toLocalInput(departureAt).slice(0, 10) || null;

/** Whether the server's answer says THIS person was put on THIS trip. */
export function confirmsAssignment(answer, sent) {
  const a = answer?.assignment;
  return answer?.success === true && Boolean(a?.id) && a.employeeId === sent.employeeId && a.tripId === sent.tripId
    && (a.vehicleId ?? null) === (sent.vehicleId ?? null) && a.role === sent.role && a.status === 'ASSIGNED';
}

/**
 * Whether the server certainly did not make the assignment. A 400 is not certain: the route answers any
 * unexpected fault with one, after which the row may exist, so the roster is read to find out.
 */
export const surelyRefused = (err) => [401, 403, 404, 409, 429].includes(err?.statusCode);

/** The assignment that appeared for this person on this trip since `before` was read, or null. */
export function appeared(roster, before, { employeeId, tripId }) {
  const known = new Set(before);
  return onTrip(roster, tripId).find((a) => a.employeeId === employeeId && isLive(a) && !known.has(a.id)) || null;
}
