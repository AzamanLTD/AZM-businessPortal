import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StayEvents from '@/components/growth/StayEvents';
import { eventsFor } from '@/lib/stayEvents';
import { request } from '@/lib/apiCore';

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
  const view = id => <QueryClientProvider client={client}><StayEvents businessId={id} userId={1} /></QueryClientProvider>;
  const app = render(view('inn'));
  return { client, switchVenue: () => app.rerender(view('new')) };
}
beforeEach(() => request.mockReset());
afterEach(cleanup);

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

  it.each([{ attending: null }, { admitted: 3 }, { admitted: -1 }, { businessProfileId: 'other' }, { eventEndsAt: null }])(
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
