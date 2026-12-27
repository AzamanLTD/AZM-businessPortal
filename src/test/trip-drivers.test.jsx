// Putting a driver on a trip from the Trips page, against the stand-in server (e2e/standin/transit.js),
// which refuses what the real route refuses and is as silent as it is about the rest.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { transitStandIn } from '../../e2e/standin/transit';
import { serve } from '../../e2e/standin/serve';
import { localDay } from '../../e2e/standin/kit';
import TransitTrips from '@/pages/TransitTrips';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));
import { toast } from '@/lib/toast';
import { everyMenu, pressInMenu } from './rowMenu';

const ASSIGN = '/api/business-os/transit/drivers/assign';
const ROSTER = '/api/business-os/transit/drivers';
const TEAM = '/api/business-os/employees?status=ACTIVE';
const SHUTTLE = 'Accra - Koforidua Shuttle'; // t9: in 50 hours, with an arrival time and nobody on it
const TAKORADI = 'Accra - Takoradi Daily';   // t4: no arrival time

const realFetch = globalThis.fetch;
let asked;
let stand;

const ask = (verb, path, body = {}) => {
  const route = stand.routes.find((r) => r.verb === verb && r.pattern.test(path));
  return route.answer(route.pattern.exec(path), body, `http://localhost:3000${path}`);
};
const person = (username) => ask('GET', TEAM).body.employees.find((e) => e.user.username === username);
const trips = () => ask('GET', '/api/business-os/transit/trips').body;
const tripOf = (name) => trips().find((t) => t.routeName === name);
const onIt = (name) => ask('GET', ROSTER).body.roster.filter((a) => a.tripId === tripOf(name).id);

/** `answers`: { 'POST path': (real) => answer } in place of the stand-in's own; real() is what it would say. */
function open(search = '', answers = {}) {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  stand = transitStandIn(q, home.who);
  const own = Object.entries(answers).map(([key, answer]) => {
    const [verb, path] = key.split(' ');
    return { verb, pattern: { exec: (p) => (p === path ? [p] : null) }, full: true, feed: null, answer: (m, body) => answer(() => ask(verb, path, body)) };
  });
  serve([...own, stand.tripList, ...home.routes, ...stand.routes], { failing: home.failing });
  const inner = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init = {}) => {
    asked.push({ method: (init.method || 'GET').toUpperCase(), path: String(input).replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null });
    return inner(input, init);
  });
  const auth = { user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner, authed: true, loading: false };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}><MemoryRouter initialEntries={['/transit']}><TransitTrips /></MemoryRouter></LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const sent = () => asked.filter((r) => r.path === ASSIGN).map((r) => r.body);
const reads = (path) => asked.filter((r) => r.method === 'GET' && r.path === path).length;
const openDrivers = async (name = SHUTTLE) => {
  await pressInMenu(name, 'Drivers');
  return screen.findByRole('dialog', { name: `Drivers · ${name}` });
};
const choose = async (dialog, username) => {
  const select = await within(dialog).findByLabelText('Driver');
  fireEvent.change(select, { target: { value: person(username).id } });
};
const press = (dialog, name = 'Assign driver') => fireEvent.click(within(dialog).getByRole('button', { name }));
const listed = (dialog) => within(within(dialog).getByRole('list', { name: 'On this trip' }));

beforeEach(() => { asked = []; invalidatePermissionCache(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); globalThis.fetch = realFetch; });

const T = 20_000;

describe('Drivers of a trip', () => {
  it('puts the chosen driver on the trip and its vehicle, and lists them once the server confirms', async () => {
    open();
    const dialog = await openDrivers();
    expect(await within(dialog).findByText('Nobody is assigned to this trip.')).toBeTruthy();
    await choose(dialog, 'kofi_boateng');
    press(dialog);
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(`kofi_boateng is on ${SHUTTLE}`));
    const trip = tripOf(SHUTTLE);
    const d = new Date(trip.departureAt);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(sent()).toEqual([{ employeeId: person('kofi_boateng').id, tripId: trip.id, vehicleId: trip.vehicleId, assignmentDate: day, role: 'DRIVER' }]);
    expect(day > localDay(0)).toBe(true);
    await waitFor(() => expect(listed(dialog).getByText('kofi_boateng')).toBeTruthy());
    // Another would be added beside them, and they cannot be chosen twice.
    expect(await within(dialog).findByText(/This trip has a driver/)).toBeTruthy();
    expect(within(dialog).queryByRole('option', { name: /kofi_boateng/ })).toBeNull();
  }, T);

  it('offers active drivers and managers only, by the names the server holds', async () => {
    open();
    const dialog = await openDrivers();
    const select = await within(dialog).findByLabelText('Driver');
    const names = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(names).toContain('fiifi_ansah (Depot manager, Manager)');
    expect(names.join()).not.toMatch(/selorm_agbeko|dela_kumah/);
    expect(within(dialog).getByRole('button', { name: 'Assign driver' }).disabled).toBe(true);
  }, T);

  it('says that a trip with no arrival time is not checked for a clash, and names the other trips', async () => {
    open();
    const dialog = await openDrivers(TAKORADI);
    await choose(dialog, 'kofi_boateng');
    expect(within(dialog).getByText(/This trip has no arrival time/)).toBeTruthy();
    expect(within(dialog).getByTestId('driver-other-trips').textContent).toMatch(/Accra - Kumasi Express/);
  }, T);

  it('a clash is refused in the words of the server, and nobody is shown as assigned', async () => {
    open('', { [`POST ${ASSIGN}`]: (real) => { // the driver was put on an overlapping trip a moment ago
      const now = tripOf(SHUTTLE);
      const other = tripOf('Accra - Cape Coast Shuttle');
      Object.assign(other, { departureAt: now.departureAt, arrivalAt: now.arrivalAt });
      ask('POST', ASSIGN, { employeeId: person('kwesi_amoah').id, tripId: other.id, assignmentDate: '2026-01-01' });
      return real();
    } });
    const dialog = await openDrivers();
    await choose(dialog, 'kwesi_amoah');
    press(dialog);
    expect(await within(dialog).findByText('Driver has a conflicting trip at this time.')).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    expect(onIt(SHUTTLE)).toHaveLength(0);
  }, T);

  it('a trip cancelled meanwhile is refused, and the trip list is read again', async () => {
    open('', { [`POST ${ASSIGN}`]: (real) => { tripOf(SHUTTLE).status = 'CANCELLED'; return real(); } });
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    press(dialog);
    expect(await within(dialog).findByText('Cannot assign a driver to a closed trip.')).toBeTruthy();
    expect(await within(dialog).findByText('This trip is closed, so nobody can be put on it.')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Assign driver' })).toBeNull();
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('when someone else was put on the trip first, nothing is sent and they are shown', async () => {
    open();
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    ask('POST', ASSIGN, { employeeId: person('kojo_appiah').id, tripId: tripOf(SHUTTLE).id, assignmentDate: '2026-12-22' });
    press(dialog);
    expect(await within(dialog).findByText(/someone was put on this trip while it was open here/)).toBeTruthy();
    expect(listed(dialog).getByText('kojo_appiah')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    // Seen now, it can still be decided.
    press(dialog);
    await waitFor(() => expect(sent()).toHaveLength(1));
  }, T);

  it('a driver suspended meanwhile is not sent: the server would take them', async () => {
    let gone = false;
    open('', { [`GET ${TEAM}`]: (real) => { const a = real(); return gone ? { ...a, body: { ...a.body, employees: a.body.employees.filter((e) => e.user.username !== 'kofi_boateng') } } : a; } });
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    gone = true;
    press(dialog);
    expect(await within(dialog).findByText('Nothing was sent: kofi_boateng can no longer be put on this trip.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
  }, T);

  it('pressing twice sends once', async () => {
    open();
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    fireEvent.submit(dialog.querySelector('form'));
    fireEvent.submit(dialog.querySelector('form'));
    await waitFor(() => expect(toast.go).toHaveBeenCalledTimes(1));
    expect(sent()).toHaveLength(1);
    expect(onIt(SHUTTLE)).toHaveLength(1);
  }, T);

  it('a lost answer is looked up in the roster, claimed only as what it shows, and not sent again', async () => {
    open('', { [`POST ${ASSIGN}`]: (real) => { real(); throw new TypeError('Failed to fetch'); } });
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    press(dialog);
    expect(await within(dialog).findByText('The roster shows kofi_boateng on this trip')).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
    expect(onIt(SHUTTLE)).toHaveLength(1);
  }, T);

  it.each([
    ['a request that never arrived', () => { throw new TypeError('Failed to fetch'); }],
    ['a server fault', () => ({ status: 500, body: { success: false, message: 'Internal error' } })],
    ['an OK answer about someone else', () => ({ status: 201, body: { success: true, assignment: { id: 'x', employeeId: 'other', tripId: 'other', status: 'ASSIGNED', role: 'DRIVER' } } })],
  ])('%s is not taken as assigned, and can be tried again', async (_, answer) => {
    let first = true;
    open('', { [`POST ${ASSIGN}`]: (real) => { if (first) { first = false; return answer(); } return real(); } });
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    press(dialog);
    expect(await within(dialog).findByText(/the roster does not show it. You can try again/)).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    press(dialog);
    await waitFor(() => expect(toast.go).toHaveBeenCalledTimes(1));
    expect(onIt(SHUTTLE)).toHaveLength(1);
  }, T);

  it('when the roster cannot be read either it is not known, and only checking is offered', async () => {
    let down = false;
    open('', {
      [`POST ${ASSIGN}`]: (real) => { real(); down = true; throw new TypeError('Failed to fetch'); },
      [`GET ${ROSTER}`]: (real) => (down ? { status: 500, body: { success: false, message: 'Internal error' } } : real()),
    });
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    press(dialog);
    expect(await within(dialog).findByText('It is not known whether kofi_boateng was assigned')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Assign driver' })).toBeNull();
    down = false;
    press(dialog, 'Check the roster');
    expect(await within(dialog).findByText('The roster shows kofi_boateng on this trip')).toBeTruthy();
    expect(sent()).toHaveLength(1);
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('a trip moved to another day meanwhile is said, because the roster keeps the old day', async () => {
    open('', { [`POST ${ASSIGN}`]: (real) => { const t = tripOf(SHUTTLE); t.departureAt = new Date(new Date(t.departureAt).getTime() + 3 * 86_400_000).toISOString(); t.arrivalAt = null; return real(); } });
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    press(dialog);
    expect(await within(dialog).findByText('The trip was moved to another day')).toBeTruthy();
    expect(onIt(SHUTTLE)).toHaveLength(1);
  }, T);

  it('a roster that failed is said as a failure, never as nobody, and offers no assignment', async () => {
    open('fail=drivers');
    const dialog = await openDrivers();
    expect(await within(dialog).findByText('The roster could not be loaded just now.')).toBeTruthy();
    expect(within(dialog).queryByText('Nobody is assigned to this trip.')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Assign driver' })).toBeNull();
  }, T);

  it('a team that failed leaves who is on the trip in place and offers no assignment', async () => {
    open('fail=transit-team');
    const dialog = await openDrivers('Accra - Cape Coast Shuttle');
    expect(await within(dialog).findByText('The team could not be loaded just now.')).toBeTruthy();
    expect(listed(dialog).getByText('yaw_darko')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Assign driver' })).toBeNull();
  }, T);
});

describe('who may put a driver on a trip', () => {
  const staff = (rights) => `as=staff&rights=transit.trips.view,transit.fleet.view${rights ? `,${rights}` : ''}`;

  it('staff without the drivers right are offered nothing, and nothing is asked for', async () => {
    open(staff('transit.trips.manage,employees.view'));
    await screen.findByRole('button', { name: `Seats of ${SHUTTLE}` });
    expect((await everyMenu()).flatMap(([, items]) => items)).not.toContain('Drivers');
    expect(reads(ROSTER)).toBe(0);
  }, T);

  it('without the right to see the team they see who is on, are told why they cannot choose, and the team is not asked for', async () => {
    open(staff('transit.drivers.manage'));
    const dialog = await openDrivers('Accra - Cape Coast Shuttle');
    expect(await within(dialog).findByText(/You do not have the right to see the team/)).toBeTruthy();
    expect(listed(dialog).getByText('yaw_darko')).toBeTruthy();
    expect(reads(TEAM)).toBe(0);
    expect(within(dialog).queryByRole('button', { name: 'Assign driver' })).toBeNull();
  }, T);

  it('staff with both rights can assign; a right taken away since is refused and said', async () => {
    open(staff('transit.drivers.manage,employees.view'), {
      [`POST ${ASSIGN}`]: () => ({ status: 403, body: { success: false, message: 'You do not have permission to perform this action. Required: transit.drivers.manage', requiredPermission: 'transit.drivers.manage' } }),
    });
    const dialog = await openDrivers();
    await choose(dialog, 'kofi_boateng');
    press(dialog);
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/^You do not have permission/)));
    expect(toast.go).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
  }, T);

  it('an admin looking in is offered no drivers and nothing is written', async () => {
    open('as=admin');
    expect(await screen.findByTestId('transit-trips-owner-only')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^More for / })).toBeNull();
    expect(asked.some((r) => r.method !== 'GET')).toBe(false);
  }, T);

  it('a closed trip offers no drivers', async () => {
    open();
    const menus = await everyMenu();
    expect(menus.find(([of]) => of === SHUTTLE)[1]).toContain('Drivers');
    expect(menus.find(([of]) => of === 'Takoradi - Accra Daily')[1]).not.toContain('Drivers');
  }, T);
});
