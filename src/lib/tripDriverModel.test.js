import { describe, expect, it } from 'vitest';
import {
  appeared, candidates, clashUnchecked, confirmsAssignment, driverLabel, otherTrips, rosterDay, surelyRefused, takesDrivers,
} from './tripDriverModel';

const trip = { id: 't1', status: 'SCHEDULED', departureAt: '2026-12-22T10:00:00.000Z', arrivalAt: '2026-12-22T14:00:00.000Z' };
const row = (id, employeeId, over = {}) => ({ id, employeeId, tripId: 't1', status: 'ASSIGNED', role: 'DRIVER', trip, ...over });

describe('who can be put on a trip', () => {
  const people = [
    { id: 'd1', role: 'DRIVER', status: 'ACTIVE' }, { id: 'm1', role: 'MANAGER', status: 'ACTIVE' }, { id: 's1', role: 'STAFF', status: 'ACTIVE' },
    { id: 'd2', role: 'DRIVER', status: 'SUSPENDED' }, { id: 'd3', role: 'DRIVER', status: 'ON_LEAVE' }, { id: 'd4', role: 'DRIVER' },
  ];
  const ids = (roster) => candidates(people, roster, 't1').map((e) => e.id);

  it('active drivers and managers only: the server does not check that they are active', () => {
    expect(ids([])).toEqual(['d1', 'm1']);
  });

  it('nobody already on the trip, but someone whose assignment was cancelled may be put back', () => {
    expect(ids([row('a', 'd1', { status: 'CHECKED_IN' })])).toEqual(['m1']);
    expect(ids([row('a', 'd1', { status: 'CANCELLED' }), row('b', 'm1', { tripId: 't2' })])).toEqual(['d1', 'm1']);
  });

  it('a trip on the road takes a relief driver; a closed one, or one of no known status, takes nobody', () => {
    expect(['SCHEDULED', 'DELAYED', 'BOARDING', 'ACTIVE', 'DEPARTED'].every((status) => takesDrivers({ status }))).toBe(true);
    expect(['CANCELLED', 'ARRIVED', 'COMPLETED', undefined].some((status) => takesDrivers({ status }))).toBe(false);
  });

  it('a person is called what the server calls them, and never given a name', () => {
    expect(driverLabel({ user: { username: 'kofi' }, title: 'Driver' })).toBe('kofi');
    expect(driverLabel({ title: 'Relief driver' })).toBe('Relief driver');
    expect(driverLabel(null)).toBe('Unnamed staff member');
  });
});

describe('a clash the server cannot see', () => {
  const at = (id, departureAt, arrivalAt, status = 'SCHEDULED') => row(id, 'd1', { tripId: id, trip: { id, status, departureAt, arrivalAt } });

  it('lists the other unfinished trips, nearest first', () => {
    const roster = [at('far', '2026-12-30T10:00:00Z', null), at('near', '2026-12-22T16:00:00Z', null), at('done', '2026-12-22T09:00:00Z', null, 'ARRIVED'), row('own', 'd1'), row('none', 'd1', { tripId: null, trip: null })];
    expect(otherTrips(roster, 'd1', trip).map((a) => a.id)).toEqual(['near', 'far']);
  });

  it('is said when either trip has no arrival time', () => {
    expect(clashUnchecked(trip, [])).toBe(false);
    expect(clashUnchecked({ ...trip, arrivalAt: null }, [])).toBe(true);
    expect(clashUnchecked(trip, [at('x', '2026-12-22T09:00:00Z', null)])).toBe(true);
  });
});

describe('what the answer proves', () => {
  const sent = { employeeId: 'd1', tripId: 't1', vehicleId: 'v1', role: 'DRIVER' };
  const good = { success: true, assignment: { id: 'a1', ...sent, status: 'ASSIGNED' } };

  it('confirms only this person, this trip, this vehicle and this role', () => {
    expect(confirmsAssignment(good, sent)).toBe(true);
    for (const over of [{ id: null }, { employeeId: 'd2' }, { tripId: 't2' }, { vehicleId: null }, { role: 'CONDUCTOR' }, { status: 'CANCELLED' }]) {
      expect(confirmsAssignment({ success: true, assignment: { ...good.assignment, ...over } }, sent)).toBe(false);
    }
    expect(confirmsAssignment({ success: true }, sent)).toBe(false);
    expect(confirmsAssignment({ assignment: good.assignment }, sent)).toBe(false);
  });

  it('a 400, a server fault and silence are not certain refusals', () => {
    expect([403, 404, 409].every((statusCode) => surelyRefused({ statusCode }))).toBe(true);
    expect([400, 408, 500, undefined].some((statusCode) => surelyRefused({ statusCode }))).toBe(false);
  });

  it('only a live assignment that was not there before counts as having appeared', () => {
    expect(appeared([row('old', 'd1')], ['old'], sent)).toBeNull();
    expect(appeared([row('new', 'd1', { status: 'CANCELLED' })], [], sent)).toBeNull();
    expect(appeared([row('old', 'd1'), row('new', 'd1')], ['old'], sent).id).toBe('new');
  });

  it('the rostered day is the day of departure on the clock here, or none', () => {
    expect(rosterDay(new Date(2026, 11, 22, 23, 30).toISOString())).toBe('2026-12-22');
    expect(rosterDay(null)).toBeNull();
  });
});
