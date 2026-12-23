// The person's rights are asked for once and shared: however many components
// read them, one request; a focus asks again at most once, and only when the
// answer is old; a refusal that names a right asks once, one that does not
// (not verified, owner only) does not ask.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';

const requestMock = vi.fn();
vi.mock('@/lib/api', () => ({ request: (...args) => requestMock(...args) }));

import { AuthContext } from '@/lib/AuthContext';
import { usePermission, rightsKey } from './usePermission';
import { invalidatePermissionCache } from '@/lib/permissionCache';

function Probe({ id }) {
  const { status, hasPermission } = usePermission();
  return <div data-testid={`probe-${id}`}>{status}:{String(hasPermission('orders.view'))}</div>;
}

function renderMany(client, count = 5) {
  const auth = { user: { id: 'user-emp' }, bizProfile: { id: 'biz-1', userId: 'user-owner' }, isAdmin: false };
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        {Array.from({ length: count }, (_, i) => <Probe key={i} id={i} />)}
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const asks = () => requestMock.mock.calls.filter(([path]) => path === '/api/business-os/employees/me').length;

describe('usePermission shares one answer', () => {
  let client;
  beforeEach(() => {
    requestMock.mockReset();
    requestMock.mockResolvedValue({ employee: { role: 'STAFF', effectivePermissions: ['orders.view'] } });
    invalidatePermissionCache();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('reads rights for each selected workplace and rejects an answer for another job', async () => {
    requestMock.mockResolvedValue({ employee: {
      userId: 'staff', businessProfileId: 'first', status: 'ACTIVE', effectivePermissions: ['orders.view'],
    } });
    const tree = (id) => (
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={{ user: { id: 'staff' }, bizProfile: { id, userId: 'owner' } }}>
          <Probe id="worker" />
        </AuthContext.Provider>
      </QueryClientProvider>
    );
    const view = render(tree('first'));
    await waitFor(() => expect(screen.getByTestId('probe-worker').textContent).toBe('resolved:true'));
    view.rerender(tree('second'));
    await waitFor(() => expect(screen.getByTestId('probe-worker').textContent).toBe('resolved:false'));
    expect(requestMock.mock.calls.map(([, options]) => options.headers['x-azaman-business']))
      .toEqual(['first', 'second']);
  });

  it('asks the server once for five components', async () => {
    renderMany(client, 5);
    await waitFor(() => expect(screen.getByTestId('probe-4').textContent).toBe('resolved:true'));
    expect(asks()).toBe(1);
  });

  it('a focus soon after asks nothing; a focus once the answer is old asks once for all', async () => {
    renderMany(client, 5);
    await waitFor(() => expect(screen.getByTestId('probe-0').textContent).toBe('resolved:true'));
    await act(async () => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
    expect(asks()).toBe(1);
    // The answer is now old.
    const key = rightsKey('biz-1', 'user-emp');
    const state = client.getQueryCache().find({ queryKey: key }).state;
    client.getQueryCache().find({ queryKey: key }).setState({ ...state, dataUpdatedAt: Date.now() - 60_000 });
    await act(async () => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(asks()).toBe(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(asks()).toBe(2);
  });

  it('never shows one person\'s rights while the next person\'s load, even with the app\'s keep-previous default', async () => {
    const app = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
    const tree = (userId) => (
      <QueryClientProvider client={app}>
        <AuthContext.Provider value={{ user: { id: userId }, bizProfile: { id: 'biz-1', userId: 'user-owner' }, isAdmin: false }}>
          <Probe id="x" />
        </AuthContext.Provider>
      </QueryClientProvider>
    );
    const view = render(tree('user-a'));
    await waitFor(() => expect(screen.getByTestId('probe-x').textContent).toBe('resolved:true'));
    requestMock.mockImplementation(() => new Promise(() => {})); // the next person's rights never arrive
    view.rerender(tree('user-b'));
    expect(screen.getByTestId('probe-x').textContent).toBe('unresolved:false');
  });

  it('a refusal naming a right asks again once, even when several arrive together', async () => {
    renderMany(client, 5);
    await waitFor(() => expect(screen.getByTestId('probe-0').textContent).toBe('resolved:true'));
    requestMock.mockResolvedValue({ employee: { role: 'STAFF', effectivePermissions: [] } });
    await act(async () => { invalidatePermissionCache(); invalidatePermissionCache(); invalidatePermissionCache(); });
    await waitFor(() => expect(screen.getByTestId('probe-3').textContent).toBe('resolved:false'));
    expect(asks()).toBe(2);
  });
});
