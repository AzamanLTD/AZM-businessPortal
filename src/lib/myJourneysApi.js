// src/lib/myJourneysApi.js
// A driver's own journeys at one workplace, as the server serves them
// (AZM-backend routes/businessOSRoutes.js, services/businessOS/transitOpsService.js).
// Every request names the workplace in x-azaman-business.
//
//   GET /api/business-os/employees/me                              { success, employee } the ACTIVE employment there, or null
//   GET /api/business-os/transit/drivers/my-schedule?view=work     { success, schedule: [assignment] } what is still to
//       do, earliest first. 403 NOT_ACTIVE_EMPLOYEE when the person does not work there.
//
// An older server ignores `view=work` and the workplace, and answers whole
// records (every workplace, fares, the employee's own pay). Such an answer is
// refused by its fields: a row must have exactly the agreed ones. One bad row
// refuses the whole answer, so a journey is never silently left out.
import { request } from './apiCore';

const ROW = ['assignmentDate', 'businessProfileId', 'id', 'role', 'status', 'trip', 'vehicle'];
const TRIP = ['arrivalAt', 'departureAt', 'destination', 'id', 'origin', 'routeName', 'status'];
const VEHICLE = ['licensePlate'];
const LIVE = ['ASSIGNED', 'CHECKED_IN', 'ON_DUTY'];
const ENDED_TRIPS = ['CANCELLED', 'ARRIVED', 'COMPLETED'];
// Who can be put on a trip (transitOpsService.js assignDriver).
const DRIVING_ROLES = ['DRIVER', 'MANAGER'];

const unreadable = () => Object.assign(new Error('The server answered in a shape this page does not know.'), { unreadable: true });
const same = (a, b) => a !== null && a !== undefined && a !== '' && String(a) === String(b);
const isText = (v) => typeof v === 'string';
const isId = (v) => isText(v) && v !== '';
const isTime = (v) => isText(v) && /^\d{4}-\d{2}-\d{2}T.+Z$/.test(v) && !Number.isNaN(Date.parse(v));
const hasExactly = (o, keys) => Boolean(o) && typeof o === 'object' && !Array.isArray(o)
  && Object.keys(o).sort().join() === keys.join();

const goodTrip = (t) => hasExactly(t, TRIP) && isId(t.id) && [t.routeName, t.origin, t.destination].every(isText)
  && isTime(t.departureAt) && (t.arrivalAt === null || isTime(t.arrivalAt))
  && isId(t.status) && !ENDED_TRIPS.includes(t.status);
const goodVehicle = (v) => hasExactly(v, VEHICLE) && (v.licensePlate === null || isText(v.licensePlate));

/** The journeys in a my-schedule answer, all of them at this workplace; anything else throws. */
export function readJourneys(answer, { businessId }) {
  const rows = answer?.schedule;
  if (answer?.success !== true || !Array.isArray(rows)) throw unreadable();
  const good = (r) => hasExactly(r, ROW) && isId(r.id) && same(r.businessProfileId, businessId)
    && LIVE.includes(r.status) && isText(r.role) && isTime(r.assignmentDate)
    && (r.trip === null || goodTrip(r.trip)) && (r.vehicle === null || goodVehicle(r.vehicle));
  if (!rows.every(good) || new Set(rows.map((r) => r.id)).size !== rows.length) throw unreadable();
  return rows;
}

/** Whether an earlier answer may no longer be shown: the server said no, or what it sent cannot be trusted. */
export const endsTrust = (error) => Boolean(error)
  && (error.unreadable === true || [401, 403].includes(error.statusCode) || error.code === 'INVALID_BUSINESS');

const headers = (businessId) => ({ 'x-azaman-business': businessId });

export const myJourneysApi = {
  /** Whether the person is an ACTIVE driver or manager of exactly this business. Nothing else of the record is kept. */
  drivesHere: async ({ businessId, userId }) => {
    const answer = await request('/api/business-os/employees/me', { headers: headers(businessId) });
    if (answer?.success !== true || answer.employee === undefined) throw unreadable();
    const job = answer.employee;
    if (job === null) return false;
    if (!job.id || !same(job.businessProfileId, businessId) || !same(job.userId, userId) || !isId(job.role)) throw unreadable();
    return job.status === 'ACTIVE' && DRIVING_ROLES.includes(job.role);
  },
  list: async (who) => readJourneys(
    await request('/api/business-os/transit/drivers/my-schedule?view=work', { headers: headers(who.businessId) }), who,
  ),
};
