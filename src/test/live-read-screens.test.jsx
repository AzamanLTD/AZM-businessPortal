// The working screens of Ride, Fuel and Stay when a read that had worked stops working.
//
// What this guards: a failed refresh keeps the server's last answer on screen, marked as possibly
// out of date, and the mark goes once the server answers again; a refusal does not keep it; an
// offline browser is a failure, never "nothing here"; a change is sent now or not at all; and
// nothing that takes money or sets prices in bulk runs on an answer known to be old.
// The pages run against the stand-in servers (e2e/standin): only fetch is stood in for.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryCache, QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { forgetRefusedRead, isHeld, isLost } from '@/lib/liveRead';
import { homeStandIn } from '../../e2e/standin/home.js';
import { hotelStandIn } from '../../e2e/standin/hotel.js';
import { transitStandIn } from '../../e2e/standin/transit.js';
import { counterStandIn } from '../../e2e/standin/counter.js';
import { fuelStandIn } from '../../e2e/standin/fuel.js';
import { serve } from '../../e2e/standin/serve.js';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast, ToastHost: () => null }));

import HotelFrontDesk from '@/pages/HotelFrontDesk';
import HotelHousekeeping from '@/pages/HotelHousekeeping';
import HotelRooms from '@/pages/HotelRooms';
import StayTerms from '@/pages/settings/StayTerms';
import TransitCargo from '@/pages/TransitCargo';
import TransitDrivers from '@/pages/TransitDrivers';
import TransitFleet from '@/pages/TransitFleet';
import TransitManifests from '@/pages/TransitManifests';
import TransitTrips from '@/pages/TransitTrips';
import { pressInMenu } from './rowMenu';

let client;
let down;   // null, or { path: RegExp, status } for the GETs that fail
let sent;   // every request that reached the network, as "METHOD path"
const realFetch = globalThis.fetch;

function open(Page, type) {
  const q = new URLSearchParams(`type=${type}`);
  const home = homeStandIn(q);
  const hotel = hotelStandIn(q, home.who);
  const transit = transitStandIn(q, home.who);
  serve([...hotel.shadowed, ...(type === 'TRANSIT' ? [transit.tripList] : []), ...home.routes, ...hotel.routes, ...transit.routes, ...counterStandIn(q, home.who).routes, ...fuelStandIn(q).routes]);
  const inner = window.fetch;
  const net = vi.fn(async (input, init = {}) => {
    const path = (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    const method = (init.method || 'GET').toUpperCase();
    sent.push(`${method} ${path}`);
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
    if (down && method === 'GET' && down.path.test(path)) {
      return new Response(JSON.stringify({ success: false, message: 'Internal error' }), { status: down.status || 500, headers: { 'Content-Type': 'application/json' } });
    }
    return inner(input, init);
  });
  window.fetch = net;
  globalThis.fetch = net;
  client = new QueryClient({ queryCache: new QueryCache({ onError: forgetRefusedRead }), defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const auth = { user: home.user, bizProfile: home.bizProfile, isAdmin: false, isAdminView: false, isOwner: true, authed: true, loading: false };
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><CediRateProvider rate={10}><Page /></CediRateProvider></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const refresh = () => act(async () => { await client.invalidateQueries(); });

beforeEach(() => { down = null; sent = []; invalidatePermissionCache(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); act(() => onlineManager.setOnline(true)); client?.clear(); globalThis.fetch = realFetch; window.fetch = realFetch; });

const T = 20_000;
const tab = (name) => () => fireEvent.click(screen.getByRole('tab', { name }));

const SCREENS = [
  ['Trips', TransitTrips, 'TRANSIT', /business\/trips/, () => screen.findAllByRole('button', { name: /^More for / })],
  ['Fleet', TransitFleet, 'TRANSIT', /transit\/fleet/, () => screen.findAllByRole('button', { name: 'Edit the seat grid' })],
  ['Drivers', TransitDrivers, 'TRANSIT', /transit\/drivers/, () => screen.findAllByText(/^\d+ assignments?$/)],
  ['Cargo', TransitCargo, 'TRANSIT', /cargo/, () => screen.findAllByRole('button', { name: /^Move to|Mark|Load/i })],
  ['Manifests', TransitManifests, 'TRANSIT', /transit\/trips/, () => screen.findAllByRole('button', { name: / to .*, / })],
  ['Front desk', HotelFrontDesk, 'HOTEL', /front-desk/, () => screen.findAllByTestId('arrival-row')],
  ['Room rack', HotelFrontDesk, 'HOTEL', /room-rack/, () => screen.findAllByText('Room 101'), tab('Room rack')],
  ['Housekeeping', HotelHousekeeping, 'HOTEL', /housekeeping$/, () => screen.findAllByTestId(/^column-/)],
  ['Rooms', HotelRooms, 'HOTEL', /hotel\/rooms/, () => screen.findAllByTestId('room-row')],
  ['Rate calendar', HotelRooms, 'HOTEL', /rate/, () => screen.findAllByTestId('rate-calendar'), tab('Rate calendar')],
  ['Stay terms', StayTerms, 'HOTEL', /policy\/penalties/, () => screen.findAllByLabelText('A cancellation is late from')],
];

describe('a refresh that fails', () => {
  it.each(SCREENS)('%s: keeps the last answer, says it may be old, and recovers', async (_name, Page, type, path, rows, prepare) => {
    open(Page, type);
    if (prepare) { await waitFor(prepare); }
    const before = (await rows()).length;
    expect(screen.queryByTestId('out-of-date')).toBeNull();

    down = { path };
    await refresh();
    const mark = await screen.findByTestId('out-of-date');
    expect(mark.textContent).toMatch(/may be out of date\. Last read \d/);
    expect(await rows()).toHaveLength(before);

    down = null;
    fireEvent.click(within(mark).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByTestId('out-of-date')).toBeNull());
    expect(await rows()).toHaveLength(before);
  }, T);

  it('does not keep the last answer when the server refuses the person', async () => {
    open(HotelFrontDesk, 'HOTEL');
    await screen.findAllByTestId('arrival-row');
    fireEvent.click(screen.getByTestId('walk-in-open'));
    await screen.findByLabelText("Guest's AZM-ID");
    down = { path: /front-desk/, status: 403 };
    await refresh();
    expect(await screen.findByText("You do not have access to today's front desk.")).toBeTruthy();
    expect(screen.queryAllByTestId('arrival-row')).toHaveLength(0);
    expect(screen.queryByTestId('out-of-date')).toBeNull();
    expect(screen.queryByLabelText("Guest's AZM-ID")).toBeNull();
    expect(screen.queryByTestId('walk-in-open')).toBeNull();
    down = { path: /front-desk/, status: 500 };
    await refresh();
    expect(screen.queryAllByTestId('arrival-row')).toHaveLength(0);
    expect(screen.queryByTestId('out-of-date')).toBeNull();
  }, T);

  it('one day of the rack that cannot be read is a column of "?", and the other days stay', async () => {
    down = { path: new RegExp(`room-rack\\?date=${new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)}`) };
    open(HotelFrontDesk, 'HOTEL');
    await waitFor(tab('Room rack'));
    expect((await screen.findByTestId('rack-days-missing')).textContent).toMatch(/One day could not be loaded/);
    expect(screen.getAllByText('Room 101').length).toBe(1);
    expect(screen.getAllByTitle('Could not be loaded').length).toBeGreaterThan(0);
    down = null;
    fireEvent.click(within(screen.getByTestId('rack-days-missing')).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryAllByTitle('Could not be loaded')).toHaveLength(0));
  }, T);

  it('weekend rates are not set in bulk from a calendar known to be old', async () => {
    open(HotelRooms, 'HOTEL');
    await waitFor(tab('Rate calendar'));
    await screen.findByTestId('rate-calendar');
    const bulk = () => screen.getByRole('button', { name: 'Weekends +20%' });
    await waitFor(() => expect(bulk().disabled).toBe(false));
    down = { path: /rate/ };
    await refresh();
    await waitFor(() => expect(bulk().disabled).toBe(true));
  }, T);
});

describe('a first read that fails', () => {
  it('the trips to move are said to have failed, not explained away as unassigned', async () => {
    down = { path: /transit\/drivers/ };
    open(TransitDrivers, 'TRANSIT');
    fireEvent.click(await screen.findByRole('button', { name: 'Emergency reassign' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('The trips to move could not be loaded just now.')).toBeTruthy();
    expect(within(dialog).queryByText(/Only trips with a driver assigned/)).toBeNull();
  }, T);

  it('a trip report can be asked for again', async () => {
    down = { path: /\/report/ };
    open(TransitTrips, 'TRANSIT');
    await pressInMenu(/^More for /, 'Trip report');
    const dialog = await screen.findByRole('dialog');
    const again = await within(dialog).findByRole('button', { name: 'Try again' });
    down = null;
    fireEvent.click(again);
    expect(await within(dialog).findByTestId('trip-report')).toBeTruthy();
  }, T);
});

describe('offline', () => {
  it('another day at the front desk is a failure, never "no arrivals", and is read on reconnecting', async () => {
    open(HotelFrontDesk, 'HOTEL');
    await screen.findAllByTestId('arrival-row');
    act(() => onlineManager.setOnline(false));
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2031-05-05' } });
    expect(await screen.findByText("Today's front desk could not be loaded just now.")).toBeTruthy();
    expect(screen.queryByText('No arrivals')).toBeNull();
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(screen.queryByText("Today's front desk could not be loaded just now.")).toBeNull());
  }, T);

  it('a check-in is refused at once and is not sent later by itself', async () => {
    open(HotelFrontDesk, 'HOTEL');
    await screen.findAllByTestId('arrival-row');
    const tries = () => sent.filter((r) => /^PATCH .*\/checkin$/.test(r)).length;
    act(() => onlineManager.setOnline(false));
    fireEvent.click(screen.getAllByRole('button', { name: 'Check in' }).find((b) => !b.disabled));
    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(tries()).toBe(1);
    await act(async () => { onlineManager.setOnline(true); await new Promise((r) => { setTimeout(r, 50); }); });
    expect(tries()).toBe(1);
    expect(toast.go).not.toHaveBeenCalled();
  }, T);
});

describe('the forecourt', () => {
  async function forecourt() {
    vi.resetModules();
    vi.stubEnv('MODE', 'demo');
    vi.doMock('@/lib/AuthContext', () => ({ AuthContext, useAuth: () => ({ user: { id: 1 } }) }));
    vi.doMock('@/components/fuel3d/fuelSupport', async (real) => ({ ...(await real()), FUEL_3D_ENABLED: true }));
    const { default: Card } = await import('@/components/fuel3d/ForecourtCard');
    const query = await import('@tanstack/react-query');
    return () => {
      const [own] = React.useState(() => new query.QueryClient({ defaultOptions: { queries: { retry: false } } }));
      client = own;
      return <query.QueryClientProvider client={own}><Card /></query.QueryClientProvider>;
    };
  }
  afterEach(() => { vi.unstubAllEnvs(); vi.doUnmock('@/lib/AuthContext'); vi.doUnmock('@/components/fuel3d/fuelSupport'); });

  it('keeps the pumps and tanks it had when a read fails', async () => {
    const Card = await forecourt();
    open(Card, 'FUEL');
    await screen.findByTestId('fuel-tanks');
    down = { path: /fuel\/pumps/ };
    await refresh();
    expect(await screen.findByTestId('out-of-date')).toBeTruthy();
    expect(screen.getByText('Pump 1')).toBeTruthy();
    expect(screen.getByTestId('fuel-tanks')).toBeTruthy();
  }, T);

  it('draws the tanks when only the pumps never answered, and can ask again', async () => {
    const Card = await forecourt();
    down = { path: /fuel\/pumps/ };
    open(Card, 'FUEL');
    const partial = await screen.findByTestId('forecourt-partial');
    expect(screen.getByTestId('fuel-tanks')).toBeTruthy();
    down = null;
    fireEvent.click(within(partial).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Pump 1')).toBeTruthy();
  }, T);
});

describe('which answers may still be shown', () => {
  it('an earlier answer after a fault, not after a refusal, and not when there is none', () => {
    const failed = (data, statusCode) => ({ isError: true, data, error: { statusCode } });
    expect(isHeld(failed([], 500))).toBe(true);
    expect(isHeld(failed([1], undefined))).toBe(true);
    expect(isLost(failed(undefined, 500))).toBe(true);
    for (const refusal of [401, 403, 404]) expect(isLost(failed([1], refusal))).toBe(true);
    expect(isHeld({ isError: false, data: [1] })).toBe(false);
    expect(isLost({ isError: false, data: undefined })).toBe(false);
  });
});
