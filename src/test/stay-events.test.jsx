import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StayEvents from '@/components/growth/StayEvents';
import { eventsFor } from '@/lib/stayEvents';
import { request } from '@/lib/apiCore';
import { AuthContext } from '@/lib/AuthContext';
import { resolveNav } from '@/lib/nav';
import { gateFor } from '@/lib/routeGates';
import { rightsKey } from '@/hooks/usePermission';
import HotelEventEntry from '@/pages/HotelEventEntry';

vi.mock('@/lib/apiCore', async original => ({ ...await original(), request: vi.fn() }));
const pass = 'AZEVENT1.' + 'u'.repeat(43);
const iso = hours => new Date(Date.now() + hours * 3600000).toISOString().slice(0, 16) + ':00.000Z';
const event = { id: 24, businessProfileId: 'inn', eventStartsAt: iso(-1), eventEndsAt: iso(2), caption: 'Jazz #event', attending: 2 };
const report = (over = {}) => ({ success: true, asOf: iso(0), events: [{ ...event, admitted: 1, ...over }] });
const future = { ...event, eventStartsAt: iso(2), eventEndsAt: iso(5), eventCapacity: 4, eventLocation: 'Garden' };
const entry = { success: true, storyId: '24', businessProfileId: 'inn', eventStartsAt: event.eventStartsAt, admittedAt: iso(0) };
const click = name => fireEvent.click(screen.getByRole('button', { name }));
function mount() {
  const client = new QueryClient();
  const view = id => <QueryClientProvider client={client}><StayEvents businessId={id} userId={1} canManage canAdmit /></QueryClientProvider>;
  const app = render(view('inn'));
  return { client, switchVenue: () => app.rerender(view('new')) };
}
beforeEach(() => request.mockReset());
afterEach(cleanup);

const door = 'hotel.events.admit';
const venue = { id: 'inn', userId: 9, category: 'HOSPITALITY' };
const staff = { user: { id: 1 }, bizProfile: venue };
function mountDoor(auth = staff) {
  const client = new QueryClient();
  const page = actor => <QueryClientProvider client={client}>
    <AuthContext.Provider value={actor}><HotelEventEntry /></AuthContext.Provider>
  </QueryClientProvider>;
  const app = render(page(auth));
  return { client, switchTo: actor => app.rerender(page(actor)) };
}
const access = (grants, over = {}) => ({ employee: {
  businessProfileId: 'inn', userId: 1, status: 'ACTIVE', role: 'MANAGER',
  permissions: [door], effectivePermissions: grants, ...over,
} });

describe('Event entry from the Stay front desk', () => {
  it('routes the door grant separately from room check-in and campaigns', () => {
    function links(type, grants) {
      return resolveNav({ businessType: type, hasPermission: key => [key].flat().some(k => grants.includes(k)) })
        .flatMap(domain => domain.groups.flatMap(group => group.items.map(item => item.to)));
    }
    expect(gateFor('/hotel-event-entry').permission).toBe(door);
    const only = links('HOTEL', [door]);
    expect(only).toContain('/hotel-event-entry');
    for (const route of ['/marketing', '/hotel-front-desk', '/checkin', '/hotel-rooms']) expect(only).not.toContain(route);
    expect(links('HOTEL', ['marketing.publish', 'hotel.front_desk.manage'])).not.toContain('/hotel-event-entry');
    for (const kind of ['FUEL', 'RETAIL', 'RESTAURANT', 'TRANSIT']) {
      expect(links(kind, [door])).not.toContain('/hotel-event-entry');
    }
  });

  it('admits with only the door right, without requesting rooms, schedules or marketing data', async () => {
    request.mockResolvedValueOnce(access([door])).mockResolvedValueOnce(report()).mockResolvedValueOnce(entry)
      .mockResolvedValue(report({ admitted: 2 }));
    mountDoor();
    fireEvent.click(await screen.findByRole('button', { name: 'Check in guest' }));
    expect(screen.queryByText('Upcoming events')).toBeNull();
    expect(screen.queryByText('Reschedule')).toBeNull();
    fireEvent.change(screen.getByLabelText('Guest pass from scanner'), { target: { value: pass } });
    click('Confirm entry');
    expect(await screen.findByText(/Guest checked in for Jazz/)).toBeVisible();
    expect(await screen.findByText('2 RSVPs · 2 checked in')).toBeVisible();
    const list = '/api/stories/events/attendance?businessProfileId=inn';
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      '/api/business-os/employees/me', list, '/api/stories/24/admit', list,
    ]);
    for (const [, options] of request.mock.calls) expect(options.headers['x-azaman-business']).toBe('inn');
  });

  it('opens attendance for the venue owner without a staff record', async () => {
    request.mockResolvedValueOnce(report());
    mountDoor({ ...staff, user: { id: venue.userId } });
    expect(await screen.findByText('Jazz')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['marketing only', access(['marketing.publish'])],
    ['wrong venue', access([door], { businessProfileId: 'elsewhere' })],
    ['suspended staff', access([door], { status: 'SUSPENDED' })],
    ['other employee', access([door], { userId: 2 })],
  ])('does not start attendance for %s', async (_, employee) => {
    request.mockResolvedValue(employee);
    mountDoor();
    expect(await screen.findByText(/Event entry is unavailable/)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stops a scoped admin and an owner in a different vertical before any event read', async () => {
    const { switchTo } = mountDoor({ ...staff, isAdmin: true, actsAsOwner: true });
    expect(screen.getByText(/Event entry is unavailable/)).toBeVisible();
    switchTo({ bizProfile: { ...venue, category: 'RETAIL' }, user: { id: 9 } });
    expect(screen.getByText(/Event entry is unavailable/)).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it('drops an open scanner and its pass after a downgrade, then requires a fresh read on return', async () => {
    request.mockResolvedValueOnce(access([door, 'marketing.publish'])).mockResolvedValueOnce(report())
      .mockResolvedValueOnce(report({ caption: 'New show' }));
    const { client } = mountDoor();
    fireEvent.click(await screen.findByRole('button', { name: 'Check in guest' }));
    fireEvent.change(screen.getByLabelText('Guest pass from scanner'), { target: { value: pass } });
    client.setQueryData(rightsKey('inn', 1), ['marketing.publish']);
    expect(await screen.findByText(/Event entry is unavailable/)).toBeVisible();
    expect(screen.queryByText('Jazz')).toBeNull();
    expect(screen.queryByLabelText('Guest pass from scanner')).toBeNull();
    client.setQueryData(rightsKey('inn', 1), [door]);
    expect(await screen.findByText('New show')).toBeVisible();
    click('Check in guest');
    expect(screen.getByLabelText('Guest pass from scanner')).toHaveValue('');
    expect(request.mock.calls.every(([, options]) => !options.method)).toBe(true);
  });
});

describe('Managing Stay listings from the portal', () => {
  it('loads the selected venue on demand, keeps RSVP counts and sends both original times for a move', async () => {
    const start = iso(3);
    request.mockResolvedValueOnce({ success: true, events: [future] })
      .mockResolvedValueOnce({ success: true, storyId: '24', cancelled: false, eventStartsAt: start, eventEndsAt: future.eventEndsAt })
      .mockResolvedValue({ success: true, events: [{ ...future, eventStartsAt: start }] });
    mount();
    expect(request).not.toHaveBeenCalled();
    click('Upcoming events');
    expect(await screen.findByText('Garden')).toBeVisible();
    expect(screen.getByText('2 RSVPs · 2 spaces left')).toBeVisible();
    click('Reschedule');
    click('Save and notify guests');
    expect(screen.getByText('Choose a different time.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('New start (Ghana time)'), { target: { value: start.slice(0, 16) } });
    click('Save and notify guests');
    expect(await screen.findByText('Schedule updated for Jazz.')).toBeVisible();
    const [url, options] = request.mock.calls[1];
    expect(url).toBe('/api/stories/24/schedule');
    expect(options.method).toBe('PUT');
    expect(options.headers['x-azaman-business']).toBe('inn');
    expect(JSON.parse(options.body)).toEqual({ businessProfileId: 'inn', expectedStartsAt: future.eventStartsAt,
      expectedEndsAt: future.eventEndsAt, eventStartsAt: start, eventEndsAt: future.eventEndsAt });
  });

  it('rejects a stale cancellation response', async () => {
    request.mockResolvedValueOnce({ ...entry, cancelled: true, eventEndsAt: future.eventEndsAt });
    await expect(eventsFor('inn').change(future, null)).rejects.toThrow();
  });

  it('identifies simultaneous events by room through the camera, manual scanner and confirmed entry', async () => {
    const snapshot = report({ eventLocation: 'Garden terrace' });
    snapshot.events.push({ ...event, id: 25, admitted: 0, eventLocation: 'Main hall' });
    request.mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({ ...entry, storyId: '25' })
      .mockResolvedValue({ ...snapshot, events: snapshot.events.map(row => ({ ...row, admitted: 1 })) });
    mount();
    click('Check-in & attendance');
    expect(await screen.findByText('Garden terrace')).toBeVisible();
    expect(screen.getByText('Main hall')).toBeVisible();
    click('Check in guest for Jazz · Main hall');
    const scanner = within(screen.getByRole('form', { name: 'Entry for Jazz · Main hall' }));
    click('Scan guest QR');
    expect(scanner.getByText('Jazz · Main hall')).toBeVisible();
    click('Close the camera');
    fireEvent.change(scanner.getByLabelText('Guest pass from scanner'), { target: { value: pass } });
    click('Confirm entry');
    expect(await screen.findByText(/Guest checked in for Jazz · Main hall at/)).toBeVisible();
    expect(request.mock.calls[1][0]).toBe('/api/stories/25/admit');
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ businessProfileId: 'inn', pass, expectedStartsAt: event.eventStartsAt });
  });

  it('shows a room for archived attendance and still reads older records without one', async () => {
    const snapshot = report({ eventLocation: 'Garden terrace', eventEndsAt: iso(-0.5) });
    snapshot.events.push({ ...event, id: 25, admitted: 0, eventEndsAt: iso(-0.5), caption: 'Old show' });
    request.mockResolvedValue(snapshot);
    mount();
    click('Check-in & attendance');
    expect(await screen.findByText('Garden terrace')).toBeVisible();
    expect(screen.getByText('Old show')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Check in guest/ })).toBeNull();
  });

  it('accepts one pass, waits for a matching admission and reads the confirmed counts again', async () => {
    let reply;
    request.mockResolvedValueOnce(report()).mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }))
      .mockResolvedValue(report({ admitted: 2 }));
    const { client } = mount();
    click('Check-in & attendance');
    expect(await screen.findByText('2 RSVPs · 1 checked in')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/api/stories/events/attendance?businessProfileId=inn',
      { cache: 'no-store', headers: { 'x-azaman-business': 'inn' } });
    click('Check in guest');
    const input = screen.getByLabelText('Guest pass from scanner');
    fireEvent.change(input, { target: { value: 'no' } });
    click('Confirm entry');
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: pass } });
    click('Confirm entry');
    expect(screen.queryByText(/Guest checked in/)).toBeNull();
    expect(screen.queryByLabelText('Guest pass from scanner')).toBeNull();
    expect(screen.getByRole('button', { name: 'Check in guest' })).toBeDisabled();
    expect(request.mock.calls[1][0]).toBe('/api/stories/24/admit');
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ businessProfileId: 'inn', pass, expectedStartsAt: event.eventStartsAt });
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    expect(JSON.stringify(client.getQueriesData({}))).not.toContain(pass);
    reply(entry);
    expect(await screen.findByText(/Guest checked in for Jazz/)).toBeVisible();
    expect(await screen.findByText('2 RSVPs · 2 checked in')).toBeVisible();
  });

  it('closes only the expired scanner and reads final counts while the attendance page stays open', async () => {
    vi.useFakeTimers();
    try {
      const first = report();
      const end = new Date(Date.parse(first.asOf) + 60_000).toISOString();
      first.events[0].eventEndsAt = end;
      const second = { ...event, id: 25, caption: 'Supper #event', admitted: 0 };
      const final = { ...first, asOf: end, events: [{ ...first.events[0], admitted: 2 }, second] };
      request.mockResolvedValueOnce({ ...first, events: [...first.events, second] }).mockResolvedValue(final);
      mount();
      click('Check-in & attendance');
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
      fireEvent.click(screen.getAllByRole('button', { name: 'Check in guest' })[0]);
      fireEvent.change(screen.getByLabelText('Guest pass from scanner'), { target: { value: pass } });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(screen.queryByLabelText('Guest pass from scanner')).toBeNull();
      expect(screen.getByText('2 RSVPs · 2 checked in')).toBeVisible();
      expect(screen.getAllByRole('button', { name: 'Check in guest' })).toHaveLength(1);
      click('Check in guest');
      expect(screen.getByLabelText('Guest pass from scanner')).toHaveValue('');
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls.every(([, options]) => !options.method)).toBe(true);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('checks elapsed time before a suspended tab can submit an expired pass', async () => {
    const snapshot = report();
    request.mockResolvedValue(snapshot);
    mount();
    click('Check-in & attendance');
    fireEvent.click(await screen.findByRole('button', { name: 'Check in guest' }));
    fireEvent.change(screen.getByLabelText('Guest pass from scanner'), { target: { value: pass } });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 3600000);
    try {
      click('Confirm entry');
      expect(await screen.findByText('Entry has closed for this event.')).toBeVisible();
      await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      expect(request.mock.calls.every(([, options]) => !options.method)).toBe(true);
      expect(screen.queryByRole('button', { name: 'Check in guest' })).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it('does not reopen a door refused by the server when the next report still shows the old schedule', async () => {
    const snapshot = report();
    request.mockResolvedValueOnce(snapshot)
      .mockRejectedValueOnce(Object.assign(new Error('Closed'), { statusCode: 409, code: 'ENTRY_CLOSED' }))
      .mockResolvedValue(snapshot);
    mount();
    click('Check-in & attendance');
    fireEvent.click(await screen.findByRole('button', { name: 'Check in guest' }));
    fireEvent.change(screen.getByLabelText('Guest pass from scanner'), { target: { value: pass } });
    click('Confirm entry');
    await screen.findByText(/event changed or entry is closed/);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh events' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Check in guest' })).toBeNull();
    expect(request.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
  });

  it('does not reopen entry on an archived listing or keep results across venues', async () => {
    request.mockResolvedValueOnce(report({ eventEndsAt: iso(-0.5) })).mockResolvedValueOnce(report());
    const { switchVenue } = mount();
    click('Check-in & attendance');
    expect(await screen.findByText('Jazz')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Check in guest' })).toBeNull();
    switchVenue();
    expect(screen.queryByText('Jazz')).toBeNull();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not verify/);
  });

  it.each([{ eventLocation: {} }, { eventLocation: 'Hall\nB' }, { eventLocation: 'x'.repeat(121) }, { attending: null }, { admitted: 3 }, { admitted: -1 }, { businessProfileId: 'other' }, { eventEndsAt: null }])(
    'rejects invalid or foreign reports %o', async fields => {
      request.mockResolvedValue(report(fields));
      await expect(eventsFor('inn').list('attendance')).rejects.toThrow();
    });

  it.each([{ admittedAt: iso(4) }, { businessProfileId: 'other' }, { storyId: '25' }, { success: false }])(
    'does not confirm a mismatched admission %o', async fields => {
      request.mockResolvedValue({ ...entry, ...fields });
      await expect(eventsFor('inn').admit(event, pass)).rejects.toThrow();
    });

  it('does not replay entry after a lost response', async () => {
    request.mockResolvedValueOnce(report()).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(report());
    mount();
    click('Check-in & attendance');
    fireEvent.click(await screen.findByRole('button', { name: 'Check in guest' }));
    fireEvent.change(screen.getByLabelText('Guest pass from scanner'), { target: { value: pass } });
    click('Confirm entry');
    expect(await screen.findByText(/Could not confirm this action/)).toBeVisible();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(request.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
  });
});
