// Azaman Presence in the portal: the Beacons page and the "Here now" panel,
// against the stand-in server in e2e/standin/presence.js (which answers as
// the backend contract for /api/business-os/presence says). Nothing here
// mocks the portal's own API client: each request goes all the way to fetch.
//
// What must never happen: Presence switched off drawn as "no beacons" or
// "nobody here"; a failed request drawn as zero; a beacon registered with IDs
// the server will refuse; a rotation sent without the person confirming it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { PermissionGate } from '@/components/PermissionGate';
import { gateFor } from '@/lib/routeGates';
import { adminContractFor } from '@/lib/adminContract';
import { DOMAINS } from '@/lib/nav';
import {
  beaconErrorText, beaconsAt, checkIds, checkRegister, checkRotate, displayUuid, normaliseShort, normaliseUuid, readBeacons,
  readPresentNow, sinceText, lastSeenText, PRESENT_NOW_REFRESH_MS,
} from '@/lib/presence';
import { homeStandIn } from '../../e2e/standin/home.js';
import { growthStandIn } from '../../e2e/standin/growth.js';
import { presenceStandIn, PRESENCE_LOCATIONS, PLATFORM_EDDYSTONE_NAMESPACE, PLATFORM_IBEACON_UUID } from '../../e2e/standin/presence.js';
import { serve } from '../../e2e/standin/serve.js';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { default: Beacons } = await import('@/pages/presence/Beacons');
const { default: PresentNowPanel } = await import('@/components/presence/PresentNowPanel');

let sent;

/**
 * The stand-in for one person: `as=staff&rights=a,b`, `as=admin`, `presence=on`, `fail=presence`.
 * `olderServer` drops `locations` from GET /beacons, as a server from before it sent them.
 */
function startServer(search = '', { olderServer = false } = {}) {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const presence = presenceStandIn(q, home.who);
  const routes = presence.routes.map((r) => (olderServer && r.verb === 'GET' && String(r.pattern).includes('beacons')
    ? { ...r, answer: (...args) => { const a = r.answer(...args); if (a.body) delete a.body.locations; return a; } }
    : r));
  serve([...routes, ...home.routes, ...growthStandIn(q, home.who).routes], { failing: home.failing });
  const inner = window.fetch;
  sent = [];
  const spy = vi.fn(async (input, init = {}) => {
    sent.push({
      workplace: new Headers(init.headers).get('x-azaman-business'),
      method: (init.method || 'GET').toUpperCase(),
      path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''),
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    return inner(input, init);
  });
  vi.stubGlobal('fetch', spy);
  window.fetch = spy;
  return home;
}

const asked = (method, pattern) => sent.filter((r) => r.method === method && pattern.test(r.path));

function mount(ui, home) {
  const auth = {
    user: { id: home.user.id, role: home.user.role }, bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter>{ui}</MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => { invalidatePermissionCache(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

// ── The rules, with no screen ────────────────────────────────────────────────
describe('beacon IDs are checked as the server checks them', () => {
  it('a UUID is 32 hex digits; hyphens are fine, anything else is not', () => {
    expect(normaliseUuid('F7826DA6-4FA2-4E98-8024-BC5B71E0893E')).toBe('f7826da64fa24e988024bc5b71e0893e');
    expect(normaliseUuid('f7826da64fa24e988024bc5b71e0893e')).toBe('f7826da64fa24e988024bc5b71e0893e');
    expect(normaliseUuid('f7826da64fa24e988024bc5b71e0893')).toBeNull();   // 31
    expect(normaliseUuid('g7826da64fa24e988024bc5b71e0893e')).toBeNull();  // not hex
    expect(displayUuid('f7826da64fa24e988024bc5b71e0893e')).toBe('F7826DA6-4FA2-4E98-8024-BC5B71E0893E');
  });

  it('a major or minor is a whole number from 0 to 65535', () => {
    expect(normaliseShort('0')).toBe(0);
    expect(normaliseShort('65535')).toBe(65535);
    expect(normaliseShort('65536')).toBeNull();
    expect(normaliseShort('-1')).toBeNull();
    expect(normaliseShort('1.5')).toBeNull();
    expect(normaliseShort('')).toBeNull();
  });

  it('an Eddystone namespace is 20 hex digits and an instance 12', () => {
    const good = checkIds('EDDYSTONE_UID', { eddystoneNamespace: 'edd1ebeac04e5defa017', eddystoneInstance: '0000000000a1' });
    expect(good.errors).toEqual({});
    const bad = checkIds('EDDYSTONE_UID', { eddystoneNamespace: 'edd1ebeac04e5defa01', eddystoneInstance: '0000000000a1ff' });
    expect(Object.keys(bad.errors).sort()).toEqual(['eddystoneInstance', 'eddystoneNamespace']);
  });

  it('"Generate IDs for me" sends no IDs at all, for either frame type', () => {
    const generated = checkRegister({ locationId: 'l1', label: 'Door', frameType: 'IBEACON', generate: true, ibeaconUuid: 'junk' });
    expect(generated.ok).toBe(true);
    expect(generated.body).toEqual({ locationId: 'l1', label: 'Door', frameType: 'IBEACON', zone: null, floor: null, generate: true });
    const eddystone = checkRegister({ locationId: 'l1', label: 'Door', frameType: 'EDDYSTONE_UID', generate: true, eddystoneNamespace: 'x' });
    expect(eddystone.ok).toBe(true);
    expect(eddystone.body).toEqual({ locationId: 'l1', label: 'Door', frameType: 'EDDYSTONE_UID', zone: null, floor: null, generate: true });
    expect(checkRegister({ locationId: 'l1', label: '  ', frameType: 'IBEACON', generate: true }).errors.label).toBeTruthy();
    expect(checkRegister({ locationId: 'l1', label: 'Door', frameType: 'ALTBEACON', generate: true }).ok).toBe(false);
  });

  it('a UUID may carry braces and spaces, as the server allows', () => {
    expect(normaliseUuid('{A2A7F3E4 5C1B 4E8D 9B6A 0C3D2E1F4A5B}')).toBe(PLATFORM_IBEACON_UUID);
  });

  it('says each of the server\'s refusals in plain words', () => {
    expect(beaconErrorText({ code: 'PRESENCE_DISABLED' }, 'x')).toMatch(/not switched on for Azaman yet/);
    expect(beaconErrorText({ code: 'BEACON_KEY_TAKEN' }, 'x')).toMatch(/already uses these IDs/);
    expect(beaconErrorText({ code: 'BEACON_RETIRED' }, 'x')).toMatch(/already retired/);
    expect(beaconErrorText({ code: 'BEACON_NOT_FOUND' }, 'x')).toMatch(/no longer on the list/);
    expect(beaconErrorText({ code: 'LOCATION_NOT_FOUND' }, 'x')).toMatch(/location was not found/);
    expect(beaconErrorText({ code: 'VALIDATION', message: 'The zone can be at most 60 characters.' }, 'x')).toBe('The zone can be at most 60 characters.');
    expect(beaconErrorText({ message: 'Request failed' }, 'fallback')).toBe('fallback');
  });

  it('a rotation with no IDs asks the server for new ones; explicit IDs are checked first', () => {
    expect(checkRotate('IBEACON', { generate: true })).toEqual({ errors: {}, body: {}, ok: true });
    expect(checkRotate('IBEACON', { generate: false, ibeaconUuid: PLATFORM_IBEACON_UUID, major: '1', minor: '70000' }).ok).toBe(false);
    expect(checkRotate('IBEACON', { generate: false, ibeaconUuid: PLATFORM_IBEACON_UUID, major: '1', minor: '2' }).body)
      .toEqual({ ibeaconUuid: PLATFORM_IBEACON_UUID, major: 1, minor: 2 });
  });

  it('reads an answer in another shape as a failure, and Presence switched off as its own answer', () => {
    expect(() => readBeacons({ success: true, enabled: true })).toThrow();
    expect(() => readPresentNow({ success: true, enabled: true, customers: [] })).toThrow();
    expect(readBeacons({ success: true, enabled: false, beacons: [] }).enabled).toBe(false);
    expect(readPresentNow({ success: true, enabled: false }).enabled).toBe(false);
    const read = readBeacons({ success: true, enabled: true, beacons: [{ id: 'a', locationId: 'l1' }, { id: 'b', locationId: 'l1', retiredAt: '2026-12-01T00:00:00Z' }, { id: 'c', locationId: 'l2' }] });
    expect(read.locations).toBeNull(); // an older server: the page asks for the locations elsewhere
    const split = beaconsAt(read.beacons, 'l1');
    expect(split.active.map((b) => b.id)).toEqual(['a']);
    expect(split.retired.map((b) => b.id)).toEqual(['b']);
    const off = readBeacons({ success: true, enabled: false, platformIbeaconUuid: PLATFORM_IBEACON_UUID, locations: [], beacons: [] });
    expect(off).toMatchObject({ enabled: false, locations: [], beacons: [] });
  });

  it('says when a beacon was last heard, or that it never was', () => {
    const now = Date.parse('2026-12-07T12:00:00Z');
    expect(lastSeenText(null, now)).toBe('Never seen');
    expect(lastSeenText('2026-12-07T11:56:00Z', now)).toBe('Seen 4 min ago');
    expect(sinceText('not a date', now)).toBe('—');
    expect(PRESENT_NOW_REFRESH_MS).toBe(30_000);
  });
});

describe('who may open what', () => {
  it('the Beacons page is gated on presence.beacons.manage, in the map and at its address', () => {
    expect(gateFor('/presence/beacons').permission).toBe('presence.beacons.manage');
    const item = DOMAINS.flatMap((d) => d.groups).flatMap((g) => g.items).find((i) => i.to === '/presence/beacons');
    expect(item.perm).toBe('presence.beacons.manage');
    // An admin looking in is answered by /api/business-os: the page is certified for admin view.
    expect(adminContractFor('/presence/beacons').level).toBe('supported');
  });

  it('staff without the beacons right are told so at the address, and nothing is asked', async () => {
    const home = startServer('as=staff&rights=presence.view');
    mount(<PermissionGate permission={gateFor('/presence/beacons').permission} area="/presence/beacons"><Beacons /></PermissionGate>, home);
    expect(await screen.findByText(/No access to/)).toBeTruthy();
    expect(asked('GET', /presence\/beacons/)).toHaveLength(0);
  });
});

// ── The Beacons page ─────────────────────────────────────────────────────────
describe('beacons page', () => {
  it('while Presence is switched off it says so, offers nothing, and lists no beacons', async () => {
    mount(<Beacons />, startServer());
    expect(await screen.findByText('Presence is not switched on for Azaman yet')).toBeTruthy();
    expect(screen.queryByTestId('register-open')).toBeNull();
    expect(screen.queryByText(/No beacons here yet/)).toBeNull();
    expect(screen.queryAllByTestId('beacon-row')).toHaveLength(0);
  });

  it('lists the beacons of a location with their IDs, when each was last seen, and the retired ones apart', async () => {
    const home = startServer('presence=on');
    mount(<Beacons />, home);
    const rows = await screen.findAllByTestId('beacon-row');
    expect(rows).toHaveLength(3);
    expect(asked('GET', /presence\/beacons$/)[0].workplace).toBe(String(home.bizProfile.id));
    // One request: the business's beacons and its locations together.
    expect(asked('GET', /presence\/beacons$/)).toHaveLength(1);
    expect(asked('GET', /^\/api\/business\/locations/)).toHaveLength(0);
    expect(asked('GET', /present-now/)).toHaveLength(0);
    const door = rows.find((r) => within(r).queryByText('Front door'));
    expect(within(door).getByText(displayUuid(PLATFORM_IBEACON_UUID)).className).toContain('i-code');
    expect(within(door).getByText('101')).toBeTruthy();
    expect(within(door).getByText(/Seen 3 min ago/)).toBeTruthy();
    const terrace = rows.find((r) => within(r).queryByText('Rooftop terrace'));
    expect(within(terrace).getByText(PLATFORM_EDDYSTONE_NAMESPACE)).toBeTruthy();
    expect(within(terrace).getByText('Never seen')).toBeTruthy();
    expect(within(terrace).getByText('Paused')).toBeTruthy();
    const retired = screen.getByTestId('beacons-retired');
    expect(retired.open).toBe(false);
    expect(within(retired).getByText('Old door unit')).toBeTruthy();
    expect(screen.getByTestId('beacons-hardware-note').textContent).toMatch(/program each device with the IDs/);
  });

  it('a bad ID is caught before anything is sent', async () => {
    mount(<Beacons />, startServer('presence=on'));
    fireEvent.click(await screen.findByTestId('register-open'));
    const form = await screen.findByTestId('register-form');
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Side door' } });
    fireEvent.click(within(form).getByLabelText(/Generate IDs for me/));
    fireEvent.change(within(form).getByLabelText('UUID'), { target: { value: 'not-a-uuid' } });
    fireEvent.change(within(form).getByLabelText('Major'), { target: { value: '70000' } });
    fireEvent.change(within(form).getByLabelText('Minor'), { target: { value: '3' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Register' }));
    expect(await within(form).findByText(/A UUID is 32 hex digits/)).toBeTruthy();
    expect(within(form).getByText(/A whole number from 0 to 65535/)).toBeTruthy();
    expect(asked('POST', /presence\/beacons$/)).toHaveLength(0);
  });

  it('registers a beacon with IDs Azaman generates, and lists it', async () => {
    mount(<Beacons />, startServer('presence=on'));
    fireEvent.click(await screen.findByTestId('register-open'));
    const form = await screen.findByTestId('register-form');
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Side door' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(asked('POST', /presence\/beacons$/)).toHaveLength(1));
    expect(asked('POST', /presence\/beacons$/)[0].body).toEqual({
      locationId: PRESENCE_LOCATIONS[0].id, label: 'Side door', frameType: 'IBEACON', zone: null, floor: null, generate: true,
    });
    await waitFor(() => expect(screen.getAllByTestId('beacon-row')).toHaveLength(4));
    expect(toast.go).toHaveBeenCalled();
  });

  it('says plainly when the IDs are already taken', async () => {
    mount(<Beacons />, startServer('presence=on'));
    fireEvent.click(await screen.findByTestId('register-open'));
    const form = await screen.findByTestId('register-form');
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Copy of the door' } });
    fireEvent.click(within(form).getByLabelText(/Generate IDs for me/));
    fireEvent.change(within(form).getByLabelText('UUID'), { target: { value: displayUuid(PLATFORM_IBEACON_UUID) } });
    fireEvent.change(within(form).getByLabelText('Major'), { target: { value: '101' } });
    fireEvent.change(within(form).getByLabelText('Minor'), { target: { value: '1' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Register' }));
    expect(await within(form).findByText(/Another beacon already uses these IDs/)).toBeTruthy();
  });

  it('rotating asks first, says the old IDs stop matching at once, and sends nothing until confirmed', async () => {
    mount(<Beacons />, startServer('presence=on'));
    const rows = await screen.findAllByTestId('beacon-row');
    const door = rows.find((r) => within(r).queryByText('Front door'));
    fireEvent.click(within(door).getByRole('button', { name: 'Rotate' }));
    const dialog = await screen.findByTestId('rotate-form');
    expect(dialog.textContent).toMatch(/stop matching/);
    expect(dialog.textContent).toMatch(/reprogrammed with the new IDs/);
    expect(asked('POST', /rotate$/)).toHaveLength(0);
    fireEvent.click(within(dialog).getByTestId('rotate-confirm'));
    await waitFor(() => expect(asked('POST', /rotate$/)).toHaveLength(1));
    expect(asked('POST', /rotate$/)[0].body).toEqual({});
    // The old IDs are retired; a row with new IDs takes the door's place.
    await waitFor(() => expect(within(screen.getByTestId('beacons-retired')).getByText('Front door')).toBeTruthy());
    expect(screen.getAllByTestId('beacon-row').some((r) => within(r).queryByText('Front door'))).toBe(true);
  });

  it('cancelling a rotation sends nothing', async () => {
    mount(<Beacons />, startServer('presence=on'));
    const rows = await screen.findAllByTestId('beacon-row');
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Rotate' }));
    const dialog = await screen.findByTestId('rotate-form');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('rotate-form')).toBeNull());
    expect(asked('POST', /rotate$/)).toHaveLength(0);
  });

  it('a failed list is a failure, never "no beacons"', async () => {
    mount(<Beacons />, startServer('presence=on&fail=presence'));
    expect(await screen.findByTestId('beacons-failed')).toBeTruthy();
    expect(screen.queryByText(/No beacons here yet/)).toBeNull();
  });

  it('staff with the beacons right alone choose from the locations the beacons list sends', async () => {
    mount(<Beacons />, startServer('presence=on&as=staff&rights=presence.beacons.manage'));
    expect(await screen.findAllByTestId('beacon-row')).toHaveLength(3);
    const picker = screen.getByLabelText('Location');
    expect(within(picker).getAllByRole('option')).toHaveLength(PRESENCE_LOCATIONS.length);
    expect(within(picker).getByRole('option', { name: /Tamale pop-up \(closed\) \(deactivated\)/ })).toBeTruthy();
    fireEvent.change(picker, { target: { value: PRESENCE_LOCATIONS[1].id } });
    await waitFor(() => expect(screen.getAllByTestId('beacon-row')).toHaveLength(1));
    expect(screen.getByText('Adum counter')).toBeTruthy();
    expect(asked('GET', /^\/api\/business\/locations/)).toHaveLength(0);
  });

  it('with an older server that sends no locations, the owner\'s come from the locations list', async () => {
    mount(<Beacons />, startServer('presence=on', { olderServer: true }));
    expect(await screen.findAllByTestId('beacon-row')).toHaveLength(3);
    expect(asked('GET', /^\/api\/business\/locations$/)).toHaveLength(1);
  });

  it('with an older server, staff with presence.view take the locations from present-now', async () => {
    mount(<Beacons />, startServer('presence=on&as=staff&rights=presence.view,presence.beacons.manage', { olderServer: true }));
    expect(await screen.findAllByTestId('beacon-row')).toHaveLength(3);
    expect(asked('GET', /presence\/present-now$/)).toHaveLength(1);
    expect(asked('GET', /^\/api\/business\/locations/)).toHaveLength(0);
  });

  it('with an older server, staff with the beacons right alone are told why no location can be chosen', async () => {
    mount(<Beacons />, startServer('presence=on&as=staff&rights=presence.beacons.manage', { olderServer: true }));
    expect(await screen.findByText('Your account cannot list the locations')).toBeTruthy();
    expect(screen.queryAllByTestId('beacon-row')).toHaveLength(0);
  });

  it('an admin looking in sees the beacons; a look-only admin role is refused a change in the server\'s words', async () => {
    mount(<Beacons />, startServer('presence=on&as=admin&adminRole=viewer'));
    const rows = await screen.findAllByTestId('beacon-row');
    expect(asked('GET', /^\/api\/business\/locations/)).toHaveLength(0);
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Retire' }));
    const dialog = await screen.findByTestId('retire-form');
    fireEvent.click(within(dialog).getByTestId('retire-confirm'));
    expect(await within(dialog).findByText(/can view this business but not change it/)).toBeTruthy();
    expect(screen.getAllByTestId('beacon-row')).toHaveLength(3);
  });

  it('an admin looking in while Presence is off is told it is off', async () => {
    mount(<Beacons />, startServer('as=admin'));
    expect(await screen.findByTestId('beacons-off')).toBeTruthy();
  });
});

// ── The "Here now" panel ─────────────────────────────────────────────────────
describe('here now panel', () => {
  it('draws nothing for someone without presence.view, and asks nothing', async () => {
    const home = startServer('presence=on&as=staff&rights=orders.view');
    const { container } = mount(<PresentNowPanel />, home);
    await waitFor(() => expect(asked('GET', /employees\/me/)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
    expect(asked('GET', /present-now/)).toHaveLength(0);
  });

  it('while Presence is switched off it draws nothing at all: no card, no counts, no "nobody here"', async () => {
    const { container } = mount(<PresentNowPanel />, startServer());
    await waitFor(() => expect(asked('GET', /present-now/)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent).toBe('');
    expect(screen.queryByTestId('present-now')).toBeNull();
  });

  it('lists the customers who chose to share and the staff here, with the counts, and says only sharers are listed', async () => {
    mount(<PresentNowPanel />, startServer('presence=on&as=staff&rights=presence.view'));
    expect(await screen.findByTestId('present-now-counts')).toHaveTextContent('3 customers · 3 staff');
    expect(screen.getAllByTestId('present-customer')).toHaveLength(3);
    expect(screen.getAllByTestId('present-staff')).toHaveLength(3);
    expect(screen.getByText('Ama Owusu')).toBeTruthy();
    expect(screen.getByText(/Only customers who chose/)).toBeTruthy();
    expect(screen.getAllByText('On shift')).toHaveLength(2);
    expect(screen.getByText('Here, off shift')).toBeTruthy();
    // The owner has no employee row: the role is said in words.
    expect(screen.getByText(/^Owner/)).toBeTruthy();
  });

  it('filters by location', async () => {
    mount(<PresentNowPanel />, startServer('presence=on'));
    const select = await screen.findByLabelText('Location');
    fireEvent.change(select, { target: { value: PRESENCE_LOCATIONS[1].id } });
    await waitFor(() => expect(asked('GET', new RegExp(`present-now\\?locationId=${PRESENCE_LOCATIONS[1].id}`))).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId('present-now-counts')).toHaveTextContent('1 customer · 1 staff'));
    expect(screen.getByText('Esi Quaye')).toBeTruthy();
    expect(screen.queryByText('Ama Owusu')).toBeNull();
    // The other locations stay to choose from.
    expect(within(screen.getByLabelText('Location')).getAllByRole('option')).toHaveLength(PRESENCE_LOCATIONS.length + 1);
  });

  it('a failed request is a failure with a way to try again, never zero', async () => {
    mount(<PresentNowPanel />, startServer('presence=on&fail=presence'));
    expect(await screen.findByTestId('present-now-failed')).toBeTruthy();
    expect(screen.queryByTestId('present-now-counts')).toBeNull();
    expect(screen.queryByText(/^0 /)).toBeNull();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });

  it('asks again every 30 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount(<PresentNowPanel />, startServer('presence=on'));
    await screen.findByTestId('present-now-counts');
    expect(asked('GET', /present-now/)).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(PRESENT_NOW_REFRESH_MS + 50); });
    await waitFor(() => expect(asked('GET', /present-now/)).toHaveLength(2));
  });
});
