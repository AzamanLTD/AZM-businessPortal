import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PaneActiveContext } from '@/lib/paneActive';
import StationRequests from '@/components/home/StationRequests';
import { fuelRequestsFor } from '@/lib/fuelRequests';

const state = vi.hoisted(() => ({ request: vi.fn(), rights: true, admin: false, business: 'shop', user: 7 }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({
  user: { id: state.user }, bizProfile: { id: state.business }, isAdminView: state.admin,
}) }));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => ({
  status: 'resolved', hasPermission: key => key === 'fuel.board.manage' && state.rights,
}) }));
vi.mock('@/lib/api', () => ({ request: state.request }));

let row;
const list = (...requests) => ({ success: true, requests });
const receipt = changes => ({ success: true, request: { ...row, acknowledgedAt: new Date().toISOString(), status: 'ACKNOWLEDGED', ...changes } });
beforeEach(() => {
  Object.assign(state, { rights: true, admin: false, business: 'shop', user: 7 });
  row = { id: 'r/1', locationId: 'loc 1', station: 'Osu', businessProfileId: 'shop', grade: 'PREMIUM',
    amountGhs: '152.25', reference: '2BC34Z', status: 'PENDING', acknowledgedAt: null,
    createdAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 500000).toISOString() };
  state.request.mockResolvedValue(list(row));
});
afterEach(() => { cleanup(); state.request.mockReset(); vi.useRealTimers(); });
function open(active = true) {
  const client = new QueryClient();
  const view = visible => <QueryClientProvider client={client}><PaneActiveContext.Provider value={visible}>
    <StationRequests /></PaneActiveContext.Provider></QueryClientProvider>;
  const app = render(view(active));
  return (visible = true) => app.rerender(view(visible));
}
const match = () => screen.findByRole('button', { name: 'Acknowledge 2BC34Z' });
describe('station requests on the desk', () => {
  it('checks a scoped reply, blocks a double tap and never claims any payment', async () => {
    open();
    const button = await match();
    expect(screen.getByText('GH₵ 152.25 · Premium petrol')).toBeVisible();
    expect(state.request).toHaveBeenCalledWith('/api/business-os/fuel/requests', { headers: { 'x-azaman-business': 'shop' } });
    let answer;
    state.request.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; })).mockResolvedValue(list());
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    expect(screen.queryByText(/acknowledged/i)).toBeNull();
    expect(state.request.mock.calls.filter(([,o]) => o.method === 'POST')).toEqual([
      ['/api/business-os/fuel/stations/loc%201/requests/r%2F1/acknowledge', { method: 'POST', headers: { 'x-azaman-business': 'shop' } }],
    ]);
    answer(receipt());
    expect(await screen.findByText(/2BC34Z acknowledged/)).toBeVisible();
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    expect(screen.queryByText(/paid|payment received/i)).toBeNull();
  });
  it('does not retain requests after loss of access, a pane switch or a new identity', async () => {
    const repaint = open(false);
    expect(state.request).not.toHaveBeenCalled();
    state.admin = true;
    repaint();
    expect(state.request).not.toHaveBeenCalled();
    state.admin = false;
    repaint();
    await match();
    state.rights = false;
    repaint();
    expect(screen.queryByText('2BC34Z')).toBeNull();
    state.rights = true;
    state.business = 'second';
    state.user = 8;
    state.request.mockResolvedValue(list());
    repaint();
    expect(screen.queryByText('2BC34Z')).toBeNull();
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    expect(state.request.mock.lastCall[1].headers['x-azaman-business']).toBe('second');
  });
  it('stops stale acknowledgement after a station refusal', async () => {
    open();
    const button = await match();
    state.request.mockRejectedValueOnce(Object.assign(new Error('lost scope'), { statusCode: 403 }));
    fireEvent.click(button);
    expect(await screen.findByText(/Refresh before reviewing/)).toBeVisible();
    expect(screen.queryByText('2BC34Z')).toBeNull();
  });
  it('refreshes a changed request and never converts a conflict to success', async () => {
    open();
    const button = await match();
    state.request.mockRejectedValueOnce(Object.assign(new Error(), { statusCode: 409 })).mockResolvedValue(list());
    fireEvent.click(button);
    expect(await screen.findByText(/request changed/)).toBeVisible();
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    expect(screen.queryByText(/acknowledged/i)).toBeNull();
  });
  it('drops a stale button if a click beats the expiry timer', async () => {
    open();
    const button = await match();
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(row.expiresAt));
    fireEvent.click(button);
    expect(screen.queryByText('2BC34Z')).toBeNull();
    expect(state.request.mock.calls.filter(([,o]) => o.method)).toHaveLength(0);
  });
  it('drops local expiry on wake even without a new server answer', async () => {
    open();
    await match();
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(row.expiresAt));
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.queryByText('2BC34Z')).toBeNull();
    await expect(fuelRequestsFor('shop').acknowledge(row)).rejects.toThrow(/verified/);
    expect(state.request.mock.calls.filter(([,o]) => o.method)).toHaveLength(0);
  });
  it('does not repeat an uncertain write or present the request as acknowledged', async () => {
    open();
    const button = await match();
    state.request.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(button);
    expect(await screen.findByText(/uncertain/)).toBeVisible();
    await waitFor(() => expect(button).toBeEnabled());
    expect(state.request.mock.calls.filter(([,o]) => o.method)).toHaveLength(1);
  });
  it.each([{ amountGhs: '0.00' }, { amountGhs: '500' }, { grade: '?' }, { status: 'EXPIRED' },
    { businessProfileId: 'other' }, { reference: '' }, { reference: 333333 }, { expiresAt: null }])('rejects an invalid queue row %o', async changes => {
    state.request.mockResolvedValue(list({ ...row, ...changes }));
    await expect(fuelRequestsFor('shop').list()).rejects.toThrow(/verified/);
  });
  it.each([{ locationId: 'different' }, { amountGhs: '2.00' }, { status: 'PENDING' }, { acknowledgedAt: null }])('rejects an invalid receipt %o', async changes => {
    state.request.mockResolvedValue(receipt(changes));
    await expect(fuelRequestsFor('shop').acknowledge(row)).rejects.toThrow(/verified/);
  });
});
