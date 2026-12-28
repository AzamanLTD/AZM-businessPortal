import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, waitFor, act } from '@testing-library/react';
import { AuthProvider, useAuth } from '@/lib/AuthContext';

const {
  mockAuth,
  mockBusiness,
  mockRequest,
  mockSetAccessToken,
  mockConnectSocket,
  mockJoinUserRoom,
  mockDisconnectSocket,
  mockEnsureRealtimeQueryBridge,
  mockQueryClient,
} = vi.hoisted(() => ({
  mockAuth: { login: vi.fn(), restore: vi.fn(), logout: vi.fn() },
  mockBusiness: { me: vi.fn() },
  mockRequest: vi.fn(),
  mockSetAccessToken: vi.fn(),
  mockConnectSocket: vi.fn(),
  mockJoinUserRoom: vi.fn(),
  mockDisconnectSocket: vi.fn(),
  mockEnsureRealtimeQueryBridge: vi.fn(),
  mockQueryClient: {
    cancelQueries: vi.fn().mockResolvedValue(undefined),
    removeQueries: vi.fn(),
    isMutating: vi.fn().mockReturnValue(0),
    getMutationCache: vi.fn().mockReturnValue({ subscribe: vi.fn().mockReturnValue(vi.fn()) }),
  },
}));

vi.mock('@/lib/api', () => ({
  auth: mockAuth,
  business: mockBusiness,
  request: mockRequest,
}));

vi.mock('@/lib/apiCore', () => ({
  setAccessToken: mockSetAccessToken,
}));

vi.mock('@/lib/socket', () => ({
  connectSocket: mockConnectSocket,
  joinUserRoom: mockJoinUserRoom,
  disconnectSocket: mockDisconnectSocket,
}));

vi.mock('@/lib/query-client', () => ({
  ensureRealtimeQueryBridge: mockEnsureRealtimeQueryBridge,
  queryClient: mockQueryClient,
}));

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <output data-testid="loading">{String(auth.loading)}</output>
      <output data-testid="authed">{String(auth.authed)}</output>
      <output data-testid="is-admin">{String(auth.isAdmin)}</output>
      <output data-testid="username">{auth.user?.username || ''}</output>
      <output data-testid="business-name">{auth.bizProfile?.name || ''}</output>
      <output data-testid="selected-business">{auth.selectedBusinessId || ''}</output>
      <output data-testid="switching">{auth.switching ? auth.switching.targetId : ''}</output>
      <output data-testid="switch-error">{auth.switchError?.targetName || ''}</output>
      <output data-testid="business-moved">{auth.businessMoved ? `${auth.businessMoved.fromName} -> ${auth.businessMoved.toName}` : ''}</output>
      <button onClick={() => void auth.selectBusiness('biz-A', { targetName: 'Biz A' })}>Select A</button>
      <button onClick={() => void auth.selectBusiness('biz-B', { targetName: 'Biz B' })}>Select B</button>
      <button onClick={() => void auth.login('owner@example.com', 'secret')}>Login</button>
      <button onClick={() => void auth.logout()}>Logout</button>
    </div>
  );
}

function renderProvider() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>
  );
}

describe('AuthProvider runtime behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockConnectSocket.mockReturnValue({ connected: true, once: vi.fn() });
  });

  it('restores a business session, loads its profile, and wires realtime state', async () => {
    mockAuth.restore.mockResolvedValue({
      accessToken: 'access-123',
      user: { id: 7, username: 'owner', role: 'BUSINESS' },
    });
    mockBusiness.me.mockResolvedValue({ business: { id: 'biz-7', name: 'Owner Shop' } });

    renderProvider();

    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));

    expect(screen.getByTestId('authed')).toHaveTextContent('true');
    expect(screen.getByTestId('username')).toHaveTextContent('owner');
    expect(screen.getByTestId('business-name')).toHaveTextContent('Owner Shop');
    expect(mockSetAccessToken).toHaveBeenCalledWith('access-123');
    expect(mockBusiness.me).toHaveBeenCalledTimes(1);
    expect(mockConnectSocket).toHaveBeenCalledWith('access-123');
    expect(mockJoinUserRoom).toHaveBeenCalledWith(7);
    expect(mockEnsureRealtimeQueryBridge).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('biz_user'))).toEqual({ id: 7, username: 'owner', role: 'BUSINESS' });
  });

  it('fails closed when session restore fails', async () => {
    localStorage.setItem('biz_user', JSON.stringify({ id: 9, username: 'stale' }));
    mockAuth.restore.mockRejectedValue(new Error('expired'));

    renderProvider();

    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));

    expect(screen.getByTestId('authed')).toHaveTextContent('false');
    expect(screen.getByTestId('username')).toHaveTextContent('');
    expect(mockSetAccessToken).toHaveBeenCalledWith(null);
    expect(mockBusiness.me).not.toHaveBeenCalled();
    expect(localStorage.getItem('biz_user')).toBeNull();
  });

  it('restores an admin session and selects a persisted business without loading the owner profile', async () => {
    localStorage.setItem('admin_selected_biz', 'biz-42');
    mockAuth.restore.mockResolvedValue({
      accessToken: 'admin-token',
      user: { id: 42, username: 'admin', role: 'ADMIN' },
    });
    mockRequest.mockImplementation((path) => {
      if (path === '/api/admin/marketplace-businesses') {
        return Promise.resolve({ businesses: [{ id: 'biz-10', name: 'First Shop' }, { id: 'biz-42', name: 'Selected Shop' }] });
      }
      if (path === '/api/admin/marketplace-businesses/biz-42') {
        return Promise.resolve({ business: { id: 'biz-42', name: 'Selected Shop' } });
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    renderProvider();

    await waitFor(() => expect(screen.getByTestId('selected-business')).toHaveTextContent('biz-42'));

    expect(screen.getByTestId('is-admin')).toHaveTextContent('true');
    expect(screen.getByTestId('business-name')).toHaveTextContent('Selected Shop');
    expect(mockBusiness.me).not.toHaveBeenCalled();
    expect(mockRequest).toHaveBeenCalledWith('/api/admin/marketplace-businesses');
    expect(mockRequest).toHaveBeenCalledWith('/api/admin/marketplace-businesses/biz-42');
    // Controlled transition: the query cache was cancelled and cleared
    // BEFORE the new context committed.
    expect(mockQueryClient.cancelQueries).toHaveBeenCalled();
    expect(mockQueryClient.removeQueries).toHaveBeenCalled();
    expect(localStorage.getItem('admin_selected_biz')).toBe('biz-42');
  });

  it('logs an admin in WITHOUT auto-selecting a business — the marketplace overview is the landing surface', async () => {
    mockAuth.restore.mockRejectedValue(new Error('no existing session'));
    mockAuth.login.mockResolvedValue({
      accessToken: 'login-token',
      user: { id: 11, username: 'operator', role: 'ADMIN' },
    });
    mockRequest.mockImplementation((path) => {
      if (path === '/api/admin/marketplace-businesses') {
        return Promise.resolve({ businesses: [{ id: 'biz-99', name: 'Demo Business' }] });
      }
      if (path === '/api/admin/marketplace-businesses/biz-99') {
        return Promise.resolve({ business: { id: 'biz-99', name: 'Demo Business' } });
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    // A stale selection from a previous session must NOT leak into the new one.
    localStorage.setItem('admin_selected_biz', 'stale-biz-from-previous-session');

    renderProvider();
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));

    fireEvent.click(screen.getByRole('button', { name: 'Login' }));

    await waitFor(() => expect(screen.getByTestId('is-admin')).toHaveTextContent('true'));

    expect(screen.getByTestId('authed')).toHaveTextContent('true');
    expect(screen.getByTestId('username')).toHaveTextContent('operator');
    // NO implicit first-business selection: the admin chooses explicitly.
    expect(screen.getByTestId('selected-business')).toHaveTextContent('');
    expect(screen.getByTestId('business-name')).toHaveTextContent('');
    expect(localStorage.getItem('admin_selected_biz')).toBeNull();
    expect(mockRequest).toHaveBeenCalledWith('/api/admin/marketplace-businesses');
    // No business profile was fetched — none is in context yet.
    expect(mockRequest).not.toHaveBeenCalledWith('/api/admin/marketplace-businesses/biz-99');
    expect(mockBusiness.me).not.toHaveBeenCalled();
    expect(mockAuth.login).toHaveBeenCalledWith('owner@example.com', 'secret');
  });

  // The real login answer (POST /api/auth/business-session/login) carries no
  // role and no username: the server builds `user` from the row its lockout
  // check narrows to { id, password, lockedUntil, failedLoginAttempts }. The
  // access token it signs does carry them.
  it('knows an admin from the signed token when the login answer leaves the role out', async () => {
    const claims = { id: 34, username: 'bpadmin', role: 'ADMIN', tokenVersion: 0, typ: 'access' };
    const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    mockAuth.restore.mockRejectedValue(new Error('no existing session'));
    mockAuth.login.mockResolvedValue({
      accessToken: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.signature`,
      user: { id: 34, displayName: null, kycStatus: 'UNVERIFIED' },
    });
    mockRequest.mockImplementation((path) => (path === '/api/admin/marketplace-businesses'
      ? Promise.resolve({ businesses: [] })
      : Promise.reject(new Error(`Unexpected request: ${path}`))));

    renderProvider();
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    fireEvent.click(screen.getByRole('button', { name: 'Login' }));

    await waitFor(() => expect(screen.getByTestId('is-admin')).toHaveTextContent('true'));
    expect(screen.getByTestId('username')).toHaveTextContent('bpadmin');
    // An admin has no business of their own to load.
    expect(mockBusiness.me).not.toHaveBeenCalled();
  });

  it('when the server starts answering for another of the owner\'s businesses, drops what was shown and says so', async () => {
    let onMutation = null;
    mockQueryClient.getMutationCache.mockReturnValue({ subscribe: (cb) => { onMutation = cb; return vi.fn(); } });
    mockAuth.restore.mockResolvedValue({ accessToken: 'access-owner', user: { id: 2, username: 'owner', role: 'VENDOR' } });
    mockBusiness.me.mockResolvedValueOnce({ business: { id: 'hotel', name: 'Royal Acacia Hotel', businessName: 'Royal Acacia Hotel' } });

    renderProvider();
    await waitFor(() => expect(screen.getByTestId('business-name')).toHaveTextContent('Royal Acacia Hotel'));
    expect(onMutation).toBeTypeOf('function');

    // The owner saves something; the server now answers for the restaurant.
    mockBusiness.me.mockResolvedValueOnce({ business: { id: 'kitchen', name: "Binta's Kitchen", businessName: "Binta's Kitchen" } });
    onMutation({ type: 'updated', action: { type: 'success' } });

    await waitFor(() => expect(screen.getByTestId('business-name')).toHaveTextContent("Binta's Kitchen"));
    expect(screen.getByTestId('business-moved')).toHaveTextContent("Royal Acacia Hotel -> Binta's Kitchen");
    expect(mockQueryClient.removeQueries).toHaveBeenCalled();
  });

  it('closes the desk on sign-out from another tab without sending a second logout', async () => {
    mockAuth.restore.mockResolvedValue({ accessToken: 'old', user: { id: 9, role: 'BUSINESS' } });
    mockBusiness.me.mockResolvedValue({ business: { id: 'old', name: 'Old shop' } });
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('business-name')).toHaveTextContent('Old shop'));
    localStorage.setItem('admin_selected_biz', 'new');
    act(() => window.dispatchEvent(new StorageEvent('storage', {
      storageArea: localStorage, key: 'biz_signed_out', newValue: '1',
    })));
    expect(screen.getByTestId('authed')).toHaveTextContent('false');
    expect(screen.getByTestId('business-name').textContent).toBe('');
    expect(mockSetAccessToken).toHaveBeenCalledWith(null);
    expect(mockDisconnectSocket).toHaveBeenCalled();
    expect(mockAuth.logout).not.toHaveBeenCalled();
    expect(localStorage.getItem('admin_selected_biz')).toBe('new');
  });

  it('clears the desk before a slow logout finishes', async () => {
    mockAuth.restore.mockResolvedValue({ accessToken: 'old', user: { id: 9, role: 'BUSINESS' } });
    mockBusiness.me.mockResolvedValue({ business: { id: 'old', name: 'Old shop' } });
    let finish;
    mockAuth.logout.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('business-name')).toHaveTextContent('Old shop'));
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    expect(screen.getByTestId('authed')).toHaveTextContent('false');
    expect(localStorage.getItem('biz_user')).toBeNull();
    expect(mockQueryClient.removeQueries).toHaveBeenCalled();
    await act(async () => finish());
  });

  it('does not restore a signed-out desk after a network failure', async () => {
    mockAuth.restore.mockResolvedValue({ accessToken: 'old', user: { id: 9, role: 'BUSINESS' } });
    mockBusiness.me.mockResolvedValue({ business: { id: 'old', name: 'Old shop' } });
    mockAuth.logout.mockRejectedValueOnce(new Error('offline'));
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('business-name')).toHaveTextContent('Old shop'));
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    await waitFor(() => expect(screen.getByTestId('authed')).toHaveTextContent('false'));
    expect(screen.getByTestId('business-name').textContent).toBe('');
    expect(localStorage.getItem('biz_user')).toBeNull();
  });

  it('logout disconnects realtime state and clears persisted session selections', async () => {
    mockAuth.restore.mockResolvedValue({
      accessToken: 'access-logout',
      user: { id: 15, username: 'owner', role: 'BUSINESS' },
    });
    mockBusiness.me.mockResolvedValue({ business: { id: 'biz-15', name: 'Logout Shop' } });
    mockAuth.logout.mockResolvedValue(undefined);

    renderProvider();
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));

    localStorage.setItem('admin_selected_biz', 'stale-biz');
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));

    await waitFor(() => expect(screen.getByTestId('authed')).toHaveTextContent('false'));

    expect(mockDisconnectSocket).toHaveBeenCalledTimes(1);
    expect(mockAuth.logout).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('username')).toHaveTextContent('');
    expect(screen.getByTestId('business-name')).toHaveTextContent('');
    expect(screen.getByTestId('is-admin')).toHaveTextContent('false');
    expect(localStorage.getItem('biz_user')).toBeNull();
    expect(localStorage.getItem('admin_selected_biz')).toBeNull();
  });
});

describe('AuthProvider profile re-reads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockConnectSocket.mockReturnValue({ connected: true, once: vi.fn() });
    mockQueryClient.getMutationCache.mockReturnValue({ subscribe: vi.fn().mockReturnValue(vi.fn()) });
  });

  const seen = [];
  function ProfileProbe() {
    const auth = useAuth();
    if (seen[seen.length - 1] !== auth.bizProfile) seen.push(auth.bizProfile);
    return (
      <div>
        <output data-testid="profile-name">{auth.bizProfile?.businessName || ''}</output>
        <button onClick={() => void auth.refreshProfile()}>Refresh</button>
      </div>
    );
  }

  it('keeps the same profile object when a re-read says nothing new', async () => {
    seen.length = 0;
    mockAuth.restore.mockResolvedValue({ accessToken: 'a', user: { id: 2, username: 'owner', role: 'VENDOR' } });
    mockBusiness.me.mockResolvedValue({ business: { id: 'biz', businessName: 'Shop', updatedAt: '2026-11-01', hours: { mon: '9-5' } } });
    render(<AuthProvider><ProfileProbe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Shop'));
    const first = seen[seen.length - 1];

    // Same content in another key order: still the same profile.
    mockBusiness.me.mockResolvedValue({ business: { hours: { mon: '9-5' }, updatedAt: '2026-11-01', businessName: 'Shop', id: 'biz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(mockBusiness.me).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(seen[seen.length - 1]).toBe(first);

    mockBusiness.me.mockResolvedValue({ business: { id: 'biz', businessName: 'Shop Renamed', updatedAt: '2026-11-02', hours: { mon: '9-5' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Shop Renamed'));
    expect(seen[seen.length - 1]).not.toBe(first);
  });

  it('never lets an older answer that arrives late overwrite a newer one', async () => {
    mockAuth.restore.mockResolvedValue({ accessToken: 'a', user: { id: 2, username: 'owner', role: 'VENDOR' } });
    mockBusiness.me.mockResolvedValueOnce({ business: { id: 'biz', businessName: 'Shop v1' } });
    render(<AuthProvider><ProfileProbe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Shop v1'));

    let answerOld;
    mockBusiness.me.mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve; }));
    mockBusiness.me.mockResolvedValueOnce({ business: { id: 'biz', businessName: 'Shop v3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); // slow, older read
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); // quick, newer read
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Shop v3'));

    await act(async () => { answerOld({ business: { id: 'biz', businessName: 'Shop v2' } }); await Promise.resolve(); });
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Shop v3');
  });
});

describe('AuthProvider context value', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockConnectSocket.mockReturnValue({ connected: true, once: vi.fn() });
    mockQueryClient.getMutationCache.mockReturnValue({ subscribe: vi.fn().mockReturnValue(vi.fn()) });
  });

  it('hands out the same clear callbacks on every render', async () => {
    const seen = { clearSwitchError: new Set(), clearPendingEntry: new Set(), clearBusinessMoved: new Set() };
    function Callbacks() {
      const auth = useAuth();
      for (const name of Object.keys(seen)) seen[name].add(auth[name]);
      return <output data-testid="cb-name">{auth.bizProfile?.businessName || ''}</output>;
    }
    mockAuth.restore.mockResolvedValue({ accessToken: 'a', user: { id: 2, username: 'owner', role: 'VENDOR' } });
    mockBusiness.me.mockResolvedValue({ business: { id: 'biz', businessName: 'Shop' } });
    render(<AuthProvider><Callbacks /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('cb-name')).toHaveTextContent('Shop'));
    for (const name of Object.keys(seen)) expect(seen[name].size).toBe(1);
  });
});
