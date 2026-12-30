import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { resolveNav } from '@/lib/nav';
import StationDesk from '@/components/home/StationDesk';

const state = vi.hoisted(() => ({ get: vi.fn(), id: 'BIZ-1', manager: false, admin: false }));
vi.mock('@/lib/api', () => ({ locations: { getPublic: state.get } }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ bizProfile: { bizId: state.id }, isAdminView: state.admin }) }));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => ({ hasPermission: (p) => state.manager && p === 'locations.manage' }) }));
afterEach(() => { cleanup(); vi.useRealTimers(); state.get.mockReset(); state.id = 'BIZ-1'; state.manager = state.admin = false; });
const station = { id: 'one', label: 'Osu', address: 'Oxford Street', latitude: 5.55, longitude: -0.17, phoneNumber: '+233 30 212 3456' };
const data = (place) => ({ success: true, locations: [place] });
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => <QueryClientProvider client={client}><MemoryRouter><StationDesk /></MemoryRouter></QueryClientProvider>;
  const r = render(view());
  return () => r.rerender(view());
}

it('staff can see special hours, call and get directions without station edit access', async () => {
  state.get.mockResolvedValue(data({ ...station, upcomingHoursExceptions: [{ date: new Date().toISOString().slice(0,10), isClosed: true }] }));
  open();
  expect(await screen.findByText('Special hours today · Closed')).toBeTruthy();
  expect(state.get).toHaveBeenCalledWith('BIZ-1');
  expect(screen.getByText(/Call /)).not.toBeVisible();
  fireEvent.click(screen.getByText('Branch contacts and location'));
  expect(screen.getByText(/Call /)).toBeVisible();
  expect(screen.getByText(/Call /).getAttribute('href')).toBe('tel:+233302123456');
  expect(screen.getByText('Directions').getAttribute('href')).toContain('destination=5.55,-0.17');
  expect(screen.queryByText(/Edit station/)).toBeNull();
});
it('keeps last night’s special opening on its own branch until closing, even on a closed date', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T00:59:59Z'));
  const closed = { date: '2027-01-01', isClosed: true };
  const overnight = { date: '2026-12-31', isClosed: false, openTime: '22:00', closeTime: '01:00' };
  state.get.mockResolvedValue({ success: true, locations: [
    { ...station, upcomingHoursExceptions: [closed] },
    { id: 'two', label: 'Tema', previousHoursException: overnight, upcomingHoursExceptions: [closed] },
  ] });
  open();
  const selected = (await screen.findByText('Tema')).closest('section');
  expect(selected).toHaveTextContent('Yesterday’s special hours until 01:00 · No new shift today');
  expect(screen.getByText('Osu').closest('section')).toHaveTextContent('Special hours today · Closed');
  vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
  fireEvent(document, new Event('visibilitychange'));
  expect(selected).toHaveTextContent('Special hours today · Closed');
  expect(state.get).toHaveBeenCalledTimes(1);
});
it('no pin or number is invented and no opening claim is made without exceptions', async () => {
  state.manager = true;
  state.get.mockResolvedValue(data({ ...station, latitude: null, phoneNumber: 'x' }));
  open();
  expect(await screen.findByText('Usual hours today · —')).toBeTruthy();
  expect(screen.queryByText('Directions')).toBeNull();
  expect(screen.queryByText(/Call /)).toBeNull();
  expect(screen.getByText(/Edit station/).getAttribute('href')).toBe('/locations');
});
it('hides the previous workplace immediately and distinguishes a failed read from an empty one', async () => {
  state.get.mockResolvedValueOnce(data(station)).mockResolvedValueOnce({ success: false, locations: [] }).mockResolvedValueOnce({ success: true, locations: [] });
  const redraw = open();
  await screen.findByText('Osu');
  state.id = 'BIZ-2';
  redraw();
  expect(screen.queryByText('Osu')).toBeNull();
  expect(await screen.findByText('Could not read the stations')).toBeTruthy();
  fireEvent.click(screen.getByText('Refresh stations'));
  expect(await screen.findByText('No stations are published yet.')).toBeTruthy();
});
it('does not load stations during admin inspection', () => {
  state.admin = true; open(); expect(state.get).not.toHaveBeenCalled();
});
it('names the counter by business kind', () => {
  const label = (businessType) => resolveNav({ businessType, isOwner: true }).flatMap(d => d.groups.flatMap(g => g.items)).find(i => i.to === '/pos')?.label;
  expect(label('FUEL')).toBe('Station desk');
  expect(label('RETAIL')).toBe('Point of sale');
  expect(label('RESTAURANT')).toBe('Point of sale');
});
