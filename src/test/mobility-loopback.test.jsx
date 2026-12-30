// Run explicitly with VITE_API_URL=http://127.0.0.1:53120, MOBILITY_LAB=1, TZ=UTC and
// MOBILITY_STEP=publish or finish. See test-support/mobility-loopback.md in the backend.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { locations } from '@/lib/api';
import { fuelRequestsFor } from '@/lib/fuelRequests';
import { transitOpsApi } from '@/lib/marketplaceApi';
import { myJourneysApi } from '@/lib/myJourneysApi';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { toast } from '@/lib/toast';
import StationDesk from '@/components/home/StationDesk';
import Locations from '@/pages/Locations';
import TransitDrivers from '@/pages/TransitDrivers';
import TransitTrips from '@/pages/TransitTrips';
import { pressInMenu } from './rowMenu';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));

const ORIGIN = 'http://127.0.0.1:53120';
const RIDE = { id: 'ride-lab', userId: 1, bizId: 'BIZ-RIDE-LAB', businessName: 'Local Ride', category: 'LOGISTICS' };
const FUEL = { id: 'fuel-lab', userId: 5, bizId: 'BIZ-FUEL-LAB', businessName: 'Local Fuel', category: 'FUEL' };
const MANAGER = 2;
const DRIVER = 3;
const COLLEAGUE = 4;
const STATION_OWNER = 5;
const ATTENDANT = 6;
const CASHIER = 9;
const RELIEF = 10;
const step = process.env.MOBILITY_LAB === '1' ? process.env.MOBILITY_STEP : null;
const T = 60_000;

describe('journeys and station hours handed from the portal to Work', () => {
  let user;
  let fuelMinute;
  const today = new Date().toISOString().slice(0, 10);
  const weekday = new Date().toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });

  beforeEach(() => {
    fuelMinute = undefined;
    invalidatePermissionCache();
    vi.clearAllMocks();
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options) => {
      if (new URL(url).origin !== ORIGIN) throw new Error('Local mobility server only');
      const headers = new Headers(options.headers);
      headers.set('x-lab-user', String(user));
      if (fuelMinute && new URL(url).pathname.endsWith('/acknowledge')) {
        headers.set('x-lab-fuel-minute', String(fuelMinute));
      }
      return send(url, { ...options, headers, redirect: 'error' });
    });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const open = (page, who, bizProfile) => {
    user = who;
    const auth = {
      user: { id: who, username: `local${who}` }, bizProfile, isAdmin: false, isAdminView: false,
      isOwner: bizProfile.userId === who, authed: true, loading: false,
    };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <AuthContext.Provider value={auth}>
          <LazyMotion features={domAnimation}><MemoryRouter>{page}</MemoryRouter></LazyMotion>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
  };
  const wait = { timeout: 15_000 };
  const journeys = (who, businessId = RIDE.id) => { user = who; return myJourneysApi.list({ businessId, userId: who }); };
  const told = (words) => waitFor(() => expect(toast.go).toHaveBeenCalledWith(words), wait);

  it.runIf(step === 'publish')('the manager puts a driver on a trip from the Trips page', async () => {
    open(<TransitTrips />, MANAGER, RIDE);
    await screen.findByRole('button', { name: 'More for Accra - Kumasi' }, wait);
    await pressInMenu('Accra - Kumasi', 'Drivers');
    const dialog = await screen.findByRole('dialog', { name: 'Drivers · Accra - Kumasi' });
    expect(await within(dialog).findByText('Nobody is assigned to this trip.', {}, wait)).toBeTruthy();
    const select = await within(dialog).findByLabelText('Driver', {}, wait);
    const option = within(select).getByRole('option', { name: /^local3/ });
    fireEvent.change(select, { target: { value: option.value } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign driver' }));
    await told('local3 is on Accra - Kumasi');
    const list = await within(dialog).findByRole('list', { name: 'On this trip' }, wait);
    expect(within(list).getByText('local3')).toBeTruthy();
    expect(within(list).getByText('Assigned')).toBeTruthy();
  }, T);

  it.runIf(step === 'publish')('the server refuses a clash, and a driver who tries to assign', async () => {
    user = MANAGER;
    const [mine] = (await transitOpsApi.drivers()).roster;
    const clash = { employeeId: mine.employeeId, tripId: 'trip-takoradi', assignmentDate: today, role: 'DRIVER' };
    await expect(transitOpsApi.assignDriver(clash)).rejects.toMatchObject({ statusCode: 409 });
    user = DRIVER;
    await expect(transitOpsApi.assignDriver(clash)).rejects.toMatchObject({
      statusCode: 403, requiredPermission: 'transit.drivers.manage',
    });
    user = MANAGER;
    expect((await transitOpsApi.drivers()).roster).toHaveLength(1);
  }, T);

  it.runIf(step === 'publish')('the driver reads that journey, at this workplace only', async () => {
    user = DRIVER;
    expect(await myJourneysApi.drivesHere({ businessId: RIDE.id, userId: DRIVER })).toBe(true);
    const mine = await journeys(DRIVER);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      businessProfileId: RIDE.id, status: 'ASSIGNED', role: 'DRIVER',
      trip: { id: 'trip-kumasi', origin: 'Accra', destination: 'Kumasi', status: 'SCHEDULED' },
      vehicle: { licensePlate: 'GR 100-26' },
    });
    expect((await journeys(DRIVER, 'ride-other')).map((j) => j.trip.id)).toEqual(['trip-tamale']);
    expect(await journeys(COLLEAGUE)).toEqual([]);
    await expect(journeys(ATTENDANT)).rejects.toMatchObject({ statusCode: 403, code: 'NOT_ACTIVE_EMPLOYEE' });
  }, T);

  it.runIf(step === 'publish')('the station owner saves new hours, and closes today', async () => {
    open(<Locations />, STATION_OWNER, FUEL);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }, wait))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Edit location' });
    expect(within(dialog).getByLabelText('Branch name').value).toBe('Tema Road');
    fireEvent.change(within(dialog).getByLabelText(`${weekday} opens`), { target: { value: '05:30' } });
    fireEvent.change(within(dialog).getByLabelText(`${weekday} closes`), { target: { value: '21:15' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await told('Location updated');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit location' })).toBeNull(), wait);

    fireEvent.click(screen.getAllByRole('button', { name: 'Holiday hours' })[0]);
    expect(await screen.findByText('No holiday hours are set.', {}, wait)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add holiday hours' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: today } });
    fireEvent.click(screen.getByLabelText('Closed all day'));
    fireEvent.click(screen.getByRole('button', { name: 'Save holiday hours' }));
    await told('Holiday hours added');
  }, T);

  it.runIf(step === 'publish')('the attendant sees today closed, and cannot open the manager list', async () => {
    open(<StationDesk />, ATTENDANT, FUEL);
    expect(await screen.findByText('Special hours today · Closed', {}, wait)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Tema Road' })).toBeTruthy();
    expect(screen.queryByText('Old depot')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Edit station details and hours' })).toBeNull();
    await expect(locations.list()).rejects.toMatchObject({ statusCode: 403 });
  }, T);

  it.runIf(step === 'finish' && process.env.FUEL_HANDOFF === '1')(
    'only current station staff can act on the mobile request, and a stale queue cannot extend it',
    async () => {
      const queue = fuelRequestsFor(FUEL.id);
      user = RELIEF;
      const pending = await queue.list();
      expect(pending).toHaveLength(1);
      const [row] = pending;
      expect(row).toMatchObject({
        businessProfileId: FUEL.id, locationId: 'station-tema', station: 'Tema Road',
        grade: 'PETROL', amountGhs: '85.50', status: 'PENDING', acknowledgedAt: null,
      });
      expect(Date.parse(row.expiresAt) - Date.parse(row.createdAt)).toBe(10 * 60000);

      // Keep the browser at review time while the server advances. Each refusal
      // must come from the real route, even with a slow clock on the device.
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(row.createdAt) + 1000);
      try {
        const forbidden = { statusCode: 403, requiredPermission: 'fuel.board.manage' };
        user = ATTENDANT;
        await expect(queue.list()).rejects.toMatchObject(forbidden);
        await expect(queue.acknowledge(row)).rejects.toMatchObject(forbidden);

        user = RELIEF;
        fuelMinute = 5;
        await expect(queue.acknowledge(row)).rejects.toMatchObject(forbidden);
        await expect(queue.list()).rejects.toMatchObject(forbidden);

        user = CASHIER;
        expect(await queue.list()).toEqual(pending);
        fuelMinute = 11;
        await expect(queue.acknowledge(row)).rejects.toMatchObject({ statusCode: 409, code: 'REQUEST_CHANGED' });
        expect(await queue.list()).toEqual([]);
      } finally {
        clock.mockRestore();
      }
      process.stdout.write('Fuel handoff verified\n');
    }, T,
  );

  it.runIf(step === 'finish')('the manager moves the duty along to completed on the Drivers page', async () => {
    open(<TransitDrivers />, MANAGER, RIDE);
    for (const next of ['checked in', 'on duty', 'completed']) {
      if (next === 'completed') {
        const [duty] = (await transitOpsApi.drivers()).roster;
        expect(duty.status).toBe('ON_DUTY');
        expect(duty.tripId).toBe('trip-kumasi');
        await expect(transitOpsApi.updateDriverStatus(duty.id, 'COMPLETED', duty.tripId, RIDE.id))
          .rejects.toMatchObject({ statusCode: 409, code: 'TRIP_NOT_ARRIVED' });
        for (const status of ['DEPARTED', 'ARRIVED']) {
          const answer = await transitOpsApi.tripStatus(duty.tripId, { status, eventId: 'lab-' + status });
          expect(answer).toMatchObject({ success: true, trip: { id: duty.tripId, status } });
        }
      }
      fireEvent.click(await screen.findByRole('button', { name: `Move to ${next}` }, wait));
      await told(`local3 is now ${next}`);
    }
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Move to/ })).toBeNull(), wait);
  }, T);

  it.runIf(step === 'finish')('the completed journey leaves the driver, and the other workplace keeps its own', async () => {
    expect(await journeys(DRIVER)).toEqual([]);
    expect((await journeys(DRIVER, 'ride-other')).map((j) => j.trip.id)).toEqual(['trip-tamale']);
  }, T);

  it.runIf(step === 'finish')('removing the holiday brings back the saved hours', async () => {
    open(<Locations />, STATION_OWNER, FUEL);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Holiday hours' }, wait))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove these holiday hours' }, wait));
    await told('Holiday hours removed');
    cleanup();
    open(<StationDesk />, ATTENDANT, FUEL);
    expect(await screen.findByText('Today · 05:30 – 21:15', {}, wait)).toBeTruthy();
  }, T);

  it.skipIf(step)('needs the local mobility server', () => {});
});
