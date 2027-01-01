// Paired phones (/settings/devices) and the live hook: show a code, see the
// phone appear once a staff member scans it, end a pairing; scans reach the
// page that is open.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const live = vi.hoisted(() => {
  const handlers = new Map();
  return { handlers, socket: { on: (e, h) => handlers.set(e, h), off: (e, h) => { if (handlers.get(e) === h) handlers.delete(e); } } };
});
vi.mock('@/lib/socket', () => ({ getSocket: () => live.socket }));

const server = vi.hoisted(() => ({ pairings: [], calls: [] }));
vi.mock('@/lib/api', () => ({
  request: vi.fn(async (path, init = {}) => {
    const method = init.method || 'GET';
    server.calls.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
    if (method === 'GET' && path === '/api/devices/pairings') return { success: true, pairings: server.pairings };
    if (method === 'POST' && path === '/api/devices/pairings') {
      const pairing = { id: 'p-new', label: JSON.parse(init.body).label, status: 'PENDING', expiresAt: new Date(Date.now() + 120000).toISOString() };
      server.pairings = [pairing, ...server.pairings];
      return { success: true, pairing, qr: 'azaman://pair/' + 'a'.repeat(43) };
    }
    const end = path.match(/^\/api\/devices\/pairings\/([^/]+)\/end$/);
    if (method === 'POST' && end) {
      server.pairings = server.pairings.filter((p) => p.id !== end[1]);
      return { success: true, pairing: { id: end[1], status: 'ENDED' } };
    }
    throw Object.assign(new Error('not found'), { statusCode: 404 });
  }),
}));

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ bizProfile: { id: 'shop' }, user: { id: 'owner' } }) }));
const rights = vi.hoisted(() => ({ value: { pending: false, can: true, ask: true, denied: false } }));
vi.mock('@/lib/restaurantModel', async (orig) => ({ ...(await orig()), useRight: () => rights.value }));

const { default: PairedPhones, secondsLeft } = await import('@/pages/settings/PairedPhones');
const { useDeviceScans } = await import('@/hooks/useDeviceScans');

const paired = (over = {}) => ({
  id: 'p1', label: 'Till 1', status: 'PAIRED', staffName: 'esi', deviceName: 'Pixel 7',
  endsAt: '2026-12-08T22:00:00.000Z', scanCount: 3, lastScanAt: '2026-12-08T14:05:00.000Z', ...over,
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  return render(<QueryClientProvider client={client}><PairedPhones /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  server.pairings = [];
  server.calls = [];
  rights.value = { pending: false, can: true, ask: true, denied: false };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('paired phones', () => {
  it('lists the paired phones with who, which phone, until when and how many scans; End ends one', async () => {
    server.pairings = [paired()];
    mount();
    const list = await screen.findByTestId('paired-list');
    expect(list).toHaveTextContent('esi · Pixel 7 · Till 1');
    expect(list).toHaveTextContent('3 scans');
    fireEvent.click(screen.getByRole('button', { name: 'End esi' }));
    await waitFor(() => expect(server.calls).toContainEqual({ method: 'POST', path: '/api/devices/pairings/p1/end', body: {} }));
    expect(await screen.findByText('No phone is paired.')).toBeInTheDocument();
  });

  it('shows a code with the steps; once the phone claims it the code goes and the phone is listed', async () => {
    mount();
    await screen.findByText('No phone is paired.');
    fireEvent.change(screen.getByLabelText('Name this portal'), { target: { value: 'Back office' } });
    fireEvent.click(screen.getByRole('button', { name: /Show a pairing code/ }));
    const code = await screen.findByTestId('pair-code');
    expect(code.querySelector('svg')).toBeTruthy();
    expect(code).toHaveTextContent('Back office');
    expect(code).toHaveTextContent('Pair with the portal');
    expect(screen.getByTestId('pair-countdown').textContent).toMatch(/^[12]:\d\d$/);
    expect(server.calls).toContainEqual({ method: 'POST', path: '/api/devices/pairings', body: { label: 'Back office' } });

    server.pairings = [paired({ id: 'p-new', label: 'Back office' })];
    await act(async () => { live.handlers.get('device_paired')({ pairing: server.pairings[0] }); });
    await waitFor(() => expect(screen.queryByTestId('pair-code')).toBeNull());
    expect(toast.go).toHaveBeenCalledWith('esi is paired on Pixel 7.');
    expect(await screen.findByTestId('paired-list')).toHaveTextContent('Back office');
  });

  it('shows the last scan that arrived', async () => {
    server.pairings = [paired()];
    mount();
    await screen.findByTestId('paired-list');
    act(() => live.handlers.get('device_scan')({ kind: 'QR', value: 'AZM-PAY-9', staffName: 'esi' }));
    expect(screen.getByTestId('last-scan')).toHaveTextContent('Last scan from esi: AZM-PAY-9');
  });

  it.each(['connect', 'device_ended'])('retires the last scan when a phone has left on %s', async (event) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    server.pairings = [paired()];
    mount();
    await screen.findByTestId('paired-list');
    const acknowledge = vi.fn();
    const scan = { businessProfileId: 'shop', pairingId: 'p1', kind: 'QR', value: 'counter' };
    act(() => live.handlers.get('device_scan')({ ...scan, pairingId: 'another' }, acknowledge));
    expect(acknowledge).not.toHaveBeenCalled();
    act(() => live.handlers.get('device_scan')(scan, acknowledge));
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith({ received: true, pairingId: 'p1' });
    expect(screen.getByTestId('last-scan')).toHaveTextContent('counter');
    server.pairings = [];
    await act(async () => { await live.handlers.get(event)({ pairing: { id: 'p1' } }); });
    await screen.findByText('No phone is paired.');
    expect(screen.queryByTestId('last-scan')).toBeNull();
    act(() => live.handlers.get('device_scan')(scan, acknowledge));
    expect(acknowledge).toHaveBeenCalledTimes(1);
  });

  it('someone without the right is told so and nothing is asked', async () => {
    rights.value = { pending: false, can: false, ask: false, denied: true };
    mount();
    expect(screen.getByText('You do not have the right to pair phones.')).toBeInTheDocument();
    expect(server.calls).toEqual([]);
  });

  it('secondsLeft rounds at half a second and never goes below zero', () => {
    const now = Date.parse('2026-12-08T14:05:00.000Z');
    const expires = new Date(now + 90500).toISOString();
    expect(secondsLeft(expires, now)).toBe(91);
    expect(secondsLeft(expires, now + 1)).toBe(90);
    expect(secondsLeft(expires, now + 90500)).toBe(0);
    expect(secondsLeft(new Date(now - 5000).toISOString(), now)).toBe(0);
    expect(secondsLeft('nonsense')).toBe(0);
  });
});

describe('useDeviceScans', () => {
  it('only acknowledges a valid scan after the focused business page accepts it', () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const client = new QueryClient();
    const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const seen = vi.fn();
    const acknowledge = vi.fn();
    const { rerender, unmount } = renderHook((options) => useDeviceScans(seen, options), {
      wrapper, initialProps: { businessProfileId: 'shop' },
    });
    const emit = live.handlers.get('device_scan');
    const scan = { businessProfileId: 'shop', pairingId: 'p1', kind: 'BARCODE', value: '123' };
    emit({ ...scan, businessProfileId: 'another' }, acknowledge);
    emit({ ...scan, businessProfileId: undefined }, acknowledge);
    emit({ kind: 'QR', value: 'unscoped' }, acknowledge);
    emit({ ...scan, value: ' ' }, acknowledge);
    emit({ ...scan, pairingId: '' }, acknowledge);
    focus.mockReturnValue(false);
    emit(scan, acknowledge);
    focus.mockReturnValue(true);
    rerender({ businessProfileId: 'shop', enabled: false });
    emit(scan, acknowledge);
    expect(seen).not.toHaveBeenCalled();
    expect(acknowledge).not.toHaveBeenCalled();
    rerender({ businessProfileId: 'shop' });
    emit(scan, acknowledge);
    expect(seen).toHaveBeenCalledExactlyOnceWith(scan);
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith({ received: true, pairingId: 'p1' });
    expect(seen).toHaveBeenCalledBefore(acknowledge);
    unmount();
    expect(live.handlers.has('connect')).toBe(false);
    expect(live.handlers.has('device_ended')).toBe(false);
  });

  it('hands a scan to the page, ignores an empty one, and lets go on unmount', () => {
    const seen = [];
    const client = new QueryClient();
    const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { unmount } = renderHook(() => useDeviceScans((s) => seen.push(s.value)), { wrapper });
    live.handlers.get('device_scan')({ value: '123' });
    live.handlers.get('device_scan')({ value: '' });
    live.handlers.get('device_scan')(null);
    expect(seen).toEqual(['123']);
    unmount();
    expect(live.handlers.has('device_scan')).toBe(false);
  });
});
