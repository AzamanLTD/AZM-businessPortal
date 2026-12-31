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
afterEach(() => { cleanup(); state.request.mockReset(); vi.restoreAllMocks(); vi.useRealTimers(); });
function open(active = true) {
  const client = new QueryClient();
  const view = visible => <QueryClientProvider client={client}><PaneActiveContext.Provider value={visible}>
    <StationRequests /></PaneActiveContext.Provider></QueryClientProvider>;
  const app = render(view(active));
  return (visible = true) => app.rerender(view(visible));
}
const match = () => screen.findByRole('button', { name: 'Acknowledge 2BC34Z' });
function stock(locationId, grade, available, mins = 0) {
  return {
    success: true, freshHours: 12, grades: [{ id: grade }],
    stations: [{ id: locationId, board: [{
      grade, isAvailable: available, priceGhs: null, state: available ? 'AVAILABLE' : 'FINISHED',
      saidAt: new Date(Date.now() - mins * 60000).toISOString(),
    }] }],
  };
}
const finished = { statusCode: 409, code: 'GRADE_FINISHED', message: 'Private server detail' };
const refresh = () => screen.getByRole('button', { name: 'Refresh requests' });
const posts = () => state.request.mock.calls.filter(([, options]) => options.method === 'POST');
function holdNext() {
  let release;
  const response = new Promise(resolve => { release = resolve; });
  state.request.mockReturnValueOnce(response);
  return data => act(async () => { release(data); });
}
describe('station requests on the desk', () => {
  it('loads the whole queue, even when expiry empties a page, and can act on the last driver', async () => {
    const last = { ...row, id: 'last', locationId: 'branch-2', station: 'Tema', reference: 'XBC34Z' };
    const first = Array.from({ length: 100 }, (_, i) => ({ ...row, id: 'initial-' + i }));
    state.request.mockResolvedValueOnce({ ...list(...first), nextCursor: 'after_first' })
      .mockResolvedValueOnce({ ...list(), nextCursor: 'after-empty' })
      .mockResolvedValueOnce(list(last)).mockResolvedValueOnce(receipt({ ...last,
        status: 'ACKNOWLEDGED', acknowledgedAt: new Date().toISOString() })).mockResolvedValue(list(row));
    open();
    expect(await screen.findByText('101 drivers waiting')).toBeVisible();
    expect(state.request.mock.calls.map(([url]) => url)).toEqual([
      '/api/business-os/fuel/requests',
      '/api/business-os/fuel/requests?cursor=after_first',
      '/api/business-os/fuel/requests?cursor=after-empty',
    ]);
    for (const [, options] of state.request.mock.calls) {
      expect(options).toEqual({ cache: 'no-store', headers: { 'x-azaman-business': 'shop' } });
    }
    fireEvent.click(screen.getByLabelText('Acknowledge XBC34Z'));
    expect(await screen.findByText(/XBC34Z acknowledged/)).toBeVisible();
    expect(posts().map(([url]) => url)).toEqual(['/api/business-os/fuel/stations/branch-2/requests/last/acknowledge']);
  });

  it.each(['repeated cursor', 'bad cursor', 'repeated request', 'another business', 'failed page'])(
    'does not present the first page as a complete queue after a %s', async problem => {
      const pages = {
        'repeated cursor': { ...list(), nextCursor: 'more' },
        'bad cursor': { ...list(), nextCursor: 'a&b' },
        'repeated request': list(row),
        'another business': list({ ...row, id: 'another', businessProfileId: 'other' }),
        'failed page': { ...list(), success: false },
      };
      state.request.mockResolvedValueOnce({ ...list(row), nextCursor: 'more' }).mockResolvedValueOnce(pages[problem]);
      open();
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not check driver requests');
      expect(screen.queryByText(row.reference)).toBeNull();
      expect(state.request).toHaveBeenCalledTimes(2);
    });

  it('does not follow a late cursor after changing workplaces', async () => {
    const finish = holdNext();
    const update = open();
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(1));
    state.business = 'next';
    state.request.mockResolvedValue(list());
    update();
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    await finish({ ...list(row), nextCursor: 'old' });
    expect(state.request).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(row.reference)).toBeNull();
  });

  it('checks a scoped reply, blocks a double tap and never claims any payment', async () => {
    open();
    const button = await match();
    expect(screen.getByText('GH₵ 152.25 · Premium petrol')).toBeVisible();
    expect(state.request).toHaveBeenCalledWith('/api/business-os/fuel/requests', { cache: 'no-store', headers: { 'x-azaman-business': 'shop' } });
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
  it('keeps a refresh in charge when a click arrives before the loading state renders', async () => {
    open();
    const button = await match();
    const finish = holdNext();
    act(() => { refresh().click(); button.click(); });
    await waitFor(() => expect(button).toBeDisabled());
    state.request.mockResolvedValue(list());
    await finish(list());
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    expect(state.request).toHaveBeenCalledTimes(2);
    expect(posts()).toHaveLength(0);
  });
  it('hides an interrupted queue until a new read confirms which drivers are still waiting', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    open();
    const button = await match();
    const prior = holdNext();
    fireEvent.click(refresh());
    await waitFor(() => expect(button).toBeDisabled());
    fireEvent.click(button);
    hidden.mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.queryByText(row.reference)).toBeNull();
    const fresh = holdNext();
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(3));
    await prior(list(row));
    expect(screen.queryByText(row.reference)).toBeNull();
    expect(screen.getByText(/Checking for requests/)).toBeVisible();
    await fresh(list());
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    expect(posts()).toHaveLength(0);
  });
  it('requires a successful read after going offline, including on first open', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    open();
    expect(state.request).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    const button = await match();
    online.mockReturnValue(false);
    fireEvent.click(button);
    fireEvent(window, new Event('offline'));
    expect(screen.queryByText(row.reference)).toBeNull();
    state.request.mockRejectedValueOnce(new Error('offline'));
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    expect(await screen.findByText(/Could not check driver requests/)).toBeVisible();
    expect(screen.queryByText(row.reference)).toBeNull();
    fireEvent.click(refresh());
    expect(await match()).toBeEnabled();
    expect(posts()).toHaveLength(0);
  });
  it('reconciles a late write after page restore without replaying or showing an old receipt', async () => {
    open();
    const button = await match();
    const answer = holdNext();
    fireEvent.click(button);
    await waitFor(() => expect(posts()).toHaveLength(1));
    fireEvent(window, new Event('pagehide'));
    const beforeAnswer = holdNext();
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(3));
    state.request.mockResolvedValue(list());
    await answer(receipt());
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    await beforeAnswer(list(row));
    expect(screen.queryByText(row.reference)).toBeNull();
    expect(screen.queryByText(/acknowledged/i)).toBeNull();
    expect(posts()).toHaveLength(1);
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
  it('holds only the sold-out grade at that branch until a current board confirms restocking', async () => {
    let board = stock(row.locationId, row.grade, false);
    const requests = list(row,
      { ...row, id: 'other-grade', grade: 'DIESEL', reference: 'ZBC34Z' },
      { ...row, id: 'other-branch', locationId: 'loc 2', station: 'Tema', reference: 'YBC34Z' },
      { ...row, id: 'same-grade', reference: 'XBC34Z' });
    state.request.mockImplementation(async (path, options) => {
      if (options.method === 'POST') throw finished;
      return path.endsWith('/stations') ? board : requests;
    });
    open();
    const button = await match();
    fireEvent.click(button);
    expect(await screen.findByText(/Osu reported Premium petrol sold out/)).toBeVisible();
    await waitFor(() => expect(refresh()).toBeEnabled());
    expect(button).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Acknowledge XBC34Z' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Acknowledge ZBC34Z' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Acknowledge YBC34Z' })).toBeEnabled();
    expect(screen.queryByText(/Private server detail/)).toBeNull();
    expect(state.request).toHaveBeenCalledWith('/api/business-os/fuel/stations', { cache: 'no-store', headers: { 'x-azaman-business': 'shop' } });
    for (const stale of [stock('loc 2', row.grade, true), stock(row.locationId, 'DIESEL', true),
      stock(row.locationId, row.grade, true, 13 * 60), stock(row.locationId, row.grade, true, -5)]) {
      board = stale;
      const before = state.request.mock.calls.length;
      fireEvent.click(refresh());
      await waitFor(() => expect(state.request.mock.calls.length).toBeGreaterThanOrEqual(before + 2));
      await waitFor(() => expect(refresh()).toBeEnabled());
      expect(button).toBeDisabled();
    }
    board = stock(row.locationId, row.grade, true);
    fireEvent.click(refresh());
    await waitFor(() => expect(button).toBeEnabled());
    expect(state.request.mock.calls.filter(([,o]) => o.method === 'POST')).toHaveLength(1);
    expect(screen.queryByText(/acknowledged/i)).toBeNull();
  });
  it('does not clear a sold-out block with a restock read from before the page was hidden', async () => {
    open();
    const button = await match();
    state.request.mockRejectedValueOnce(finished);
    const oldBoard = holdNext();
    fireEvent.click(button);
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(3));
    fireEvent(window, new Event('pagehide'));
    fireEvent(window, new Event('pageshow'));
    const resumed = await match();
    await oldBoard(stock(row.locationId, row.grade, true));
    await waitFor(() => expect(refresh()).toBeEnabled());
    expect(resumed).toBeDisabled();
    expect(posts()).toHaveLength(1);
  });
  it('keeps a refused grade disabled when the board cannot be read, then removes a cancelled request', async () => {
    open();
    const button = await match();
    state.request.mockRejectedValueOnce(finished).mockRejectedValueOnce(new Error('private details'));
    fireEvent.click(button);
    expect(await screen.findByText(/Stock could not be checked/)).toBeVisible();
    await waitFor(() => expect(refresh()).toBeEnabled());
    expect(button).toBeDisabled();
    state.request.mockResolvedValue(list());
    fireEvent.click(refresh());
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    expect(screen.queryByText(/acknowledged/i)).toBeNull();
  });
  it('withdraws the queue after an unavailable branch response until an explicit successful refresh', async () => {
    open();
    const button = await match();
    state.request.mockRejectedValueOnce({ statusCode: 404, code: 'REQUEST_NOT_FOUND' });
    fireEvent.click(button);
    expect(await screen.findByText(/station or request is no longer available/)).toBeVisible();
    await waitFor(() => expect(refresh()).toBeEnabled());
    expect(screen.queryByText(row.reference)).toBeNull();
    state.request.mockRejectedValueOnce({ statusCode: 403 });
    fireEvent.click(refresh());
    await waitFor(() => expect(refresh()).toBeEnabled());
    expect(screen.queryByText(row.reference)).toBeNull();
    state.request.mockResolvedValue(list());
    fireEvent.click(refresh());
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
  });
  it('never follows a late sold-out answer into another workplace', async () => {
    const repaint = open();
    const button = await match();
    let reject;
    state.request.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    fireEvent.click(button);
    await waitFor(() => expect(reject).toBeTypeOf('function'));
    state.business = 'second';
    state.request.mockResolvedValue(list());
    repaint();
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    await act(async () => reject(finished));
    expect(screen.queryByText(/sold out/)).toBeNull();
    expect(state.request.mock.calls.some(([path]) => path.endsWith('/stations'))).toBe(false);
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
  it.each([undefined, 408, 503])('recovers a lost response (%s) with one scoped read and no extra notification', async statusCode => {
    open();
    const button = await match();
    state.request.mockRejectedValueOnce(Object.assign(new Error('lost'), { statusCode }));
    const finish = holdNext();
    state.request.mockResolvedValue(list());
    fireEvent.click(button);
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(3));
    expect(state.request.mock.calls[2]).toEqual(['/api/business-os/fuel/stations/loc%201/requests/r%2F1',
      { cache: 'no-store', headers: { 'x-azaman-business': 'shop' } }]);
    expect(button).toBeDisabled();
    expect(screen.queryByText(/acknowledged/i)).toBeNull();
    await finish(receipt());
    expect(await screen.findByText(/2BC34Z acknowledged/)).toBeVisible();
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    expect(posts()).toHaveLength(1);
  });

  it.each([{ status: 'PENDING', acknowledgedAt: null }, { id: 'different' }, { locationId: 'other' },
    { businessProfileId: 'another' }, { amountGhs: '1.00' }, { grade: 'DIESEL' }])(
    'does not infer confirmation from a missing queue row or a mismatched recovery %o', async fields => {
      open();
      const button = await match();
      state.request.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(receipt(fields)).mockResolvedValue(list());
      fireEvent.click(button);
      expect(await screen.findByText(/uncertain/)).toBeVisible();
      expect(await screen.findByText('No drivers waiting.')).toBeVisible();
      expect(screen.queryByText(/acknowledged/i)).toBeNull();
      expect(posts()).toHaveLength(1);
    });

  it('does not recover under the next attendant after a lost response', async () => {
    const update = open();
    const button = await match();
    let reject;
    state.request.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    fireEvent.click(button);
    await waitFor(() => expect(posts()).toHaveLength(1));
    state.user = 8;
    state.request.mockResolvedValue(list());
    update();
    expect(await screen.findByText('No drivers waiting.')).toBeVisible();
    await act(async () => reject(new Error('lost')));
    expect(state.request.mock.calls.filter(([path]) => path.includes('/stations/'))).toEqual(posts());
    expect(screen.queryByText(/acknowledged/i)).toBeNull();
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
  it.each([{ locationId: 'different' }, { station: 'Accra' }, { amountGhs: '2.00' }, { status: 'PENDING' }, { acknowledgedAt: null },
    { acknowledgedAt: '2001-01-01T00:00:00.000Z' }, { acknowledgedAt: '2099-01-01T00:00:00.000Z' },
    { expiresAt: '2099-01-01T00:00:00.000Z' }])('rejects an invalid receipt %o', async changes => {
    state.request.mockResolvedValue(receipt(changes));
    await expect(fuelRequestsFor('shop').acknowledge(row)).rejects.toThrow(/verified/);
  });
});
