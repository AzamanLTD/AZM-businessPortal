// The Building tab of Rooms, mounted for real over the hotel stand-in server
// (e2e/standin/hotel.js, which answers in the real routes' shapes and refusals):
// every room on its floor with the status the server sent, a change that shows
// "updating…" until the server's own list says so, a refusal that says "not
// saved", and the rights that decide whether a status can be changed at all.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home.js';
import { hotelStandIn } from '../../e2e/standin/hotel.js';
import { serve } from '../../e2e/standin/serve.js';
import { CediRateProvider } from '@/lib/CediRate';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { default: HotelRooms } = await import('@/pages/HotelRooms');

let sent;
let release = () => {};

/** The stand-in for one person; `refuse` makes the server refuse every status change; `hold` keeps its answer back until `release()`. */
function startServer(search = '', { refuse = false, hold = false } = {}) {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const hotel = hotelStandIn(q, home.who);
  serve([...hotel.shadowed, ...home.routes, ...hotel.routes], { failing: home.failing });
  const inner = window.fetch;
  sent = [];
  const gate = new Promise((resolve) => { release = resolve; });
  const spy = vi.fn(async (input, init = {}) => {
    const path = (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    const method = (init.method || 'GET').toUpperCase();
    sent.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
    if (hold && method === 'PATCH' && /\/status$/.test(path)) await gate;
    if (refuse && method === 'PATCH' && /\/status$/.test(path)) {
      return new Response(JSON.stringify({ success: false, message: 'Not today.' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    return inner(input, init);
  });
  vi.stubGlobal('fetch', spy);
  window.fetch = spy;
  return home;
}

function mount(home) {
  const auth = {
    user: { id: home.user.id, role: home.user.role }, bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><CediRateProvider rate={10}>{<HotelRooms />}</CediRateProvider></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const asked = (method, pattern) => sent.filter((r) => r.method === method && pattern.test(r.path));
async function openBuilding(search = '', opts) {
  mount(startServer(search, opts));
  fireEvent.click(await screen.findByRole('tab', { name: 'Building' }, { timeout: 20_000 }));
  return screen.findByTestId('flat-building', {}, { timeout: 20_000 });
}

beforeEach(() => { invalidatePermissionCache(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// The tab and its chunk load on first use: allow for a busy machine running the whole suite.
describe('the Building tab', { timeout: 30_000 }, () => {
  it('stacks the hotel floor by floor with every room showing the status the server sent', async () => {
    const plan = await openBuilding();
    const floors = within(plan).getAllByRole('region').map((f) => f.getAttribute('aria-label'));
    expect(floors).toEqual(['Floor 3', 'Floor 2', 'Floor 1', 'No floor']);
    expect(screen.getByTestId('room-tile-' + (await roomId('101'))).getAttribute('aria-label')).toBe('Room 101, vacant');
    expect(screen.getByRole('button', { name: 'Room 102, occupied' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Room 103, dirty' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Room 105, out of service' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Room 204, to be cleaned' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Room 206, reserved' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Room G01, vacant' })).toBeTruthy();
    expect(within(plan).getAllByRole('button')).toHaveLength(18);
  });

  it('does not load the 3D building unless it is switched on', async () => {
    await openBuilding();
    expect(screen.queryByTestId('stay-3d')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Building view' })).toBeNull();
  });

  it('opens the existing room dialog from a room, and offers the front desk for a stay', async () => {
    await openBuilding();
    fireEvent.click(screen.getByRole('button', { name: 'Room 102, occupied' }));
    const panel = await screen.findByTestId('room-panel');
    expect(within(panel).getByText('Occupied')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Open the front desk' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Room details' }));
    expect(await screen.findByRole('dialog', { name: /Room 102/ })).toBeTruthy();
  });

  it('changes a room only after the server says so: updating, then the new status', async () => {
    await openBuilding('', { hold: true });
    fireEvent.click(screen.getByRole('button', { name: 'Room 103, dirty' }));
    const panel = await screen.findByTestId('room-panel');
    fireEvent.click(within(panel).getByRole('button', { name: 'Start cleaning' }));
    // While the server has not answered the tile still says what it last said, and is marked as waiting.
    const frame = screen.getByRole('button', { name: 'Room 103, dirty' }).closest('.az-twin');
    await waitFor(() => expect(frame.getAttribute('data-twin-state')).toBe('pending'));
    expect(frame.textContent).toContain('updating…');
    release();
    await waitFor(() => expect(asked('PATCH', /\/rooms\/[^/]+\/status$/)).toHaveLength(1));
    expect(asked('PATCH', /\/status$/)[0].body).toEqual({ status: 'CLEANING' });
    // Then the server's own list says so, and only then is it confirmed.
    expect(await screen.findByRole('button', { name: 'Room 103, to be cleaned' })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Room 103, to be cleaned' }).closest('.az-twin').getAttribute('data-twin-state')).toBe('confirmed'));
    expect(toast.go).toHaveBeenCalledWith('Room 103 is now marked "To be cleaned"');
  });

  it('keeps the old status and says "not saved" when the server refuses', async () => {
    await openBuilding('', { refuse: true });
    fireEvent.click(screen.getByRole('button', { name: 'Room 103, dirty' }));
    fireEvent.click(within(await screen.findByTestId('room-panel')).getByRole('button', { name: 'Start cleaning' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Not today.'));
    const tile = screen.getByRole('button', { name: 'Room 103, dirty' });
    expect(tile.closest('.az-twin').getAttribute('data-twin-state')).toBe('rejected');
    expect(tile.closest('.az-twin').textContent).toContain('not saved');
  });

  it('offers no status buttons to someone who may only view the rooms', async () => {
    await openBuilding('as=staff&rights=hotel.rooms.view');
    fireEvent.click(screen.getByRole('button', { name: 'Room 103, dirty' }));
    const panel = await screen.findByTestId('room-panel');
    expect(within(panel).queryByRole('button', { name: 'Start cleaning' })).toBeNull();
    expect(within(panel).getByRole('button', { name: 'View room' })).toBeTruthy();
  });

  it('says so when the rooms cannot be loaded, instead of drawing an empty hotel', async () => {
    mount(startServer('fail=hotel-rooms'));
    expect(await screen.findByText('The rooms could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Building' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Building' }));
    expect(await screen.findByText('The rooms could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByTestId('flat-building')).toBeNull();
  });
});

/** The stand-in's id for a room number, from the rack of tiles. */
async function roomId(number) {
  const tile = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.startsWith(`Room ${number},`));
  return tile.getAttribute('data-room-id');
}
