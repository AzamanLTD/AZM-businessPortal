// Azaman's own testing businesses in the business portal: an admin the server
// lets change one works in it as its owner would; every other business stays
// look-only; everyone who opens one is told that no money moves there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import AdminContextBanner from '@/components/AdminContextBanner';
import AdminContractGate from '@/components/AdminContractGate';
import { BusinessCard } from '@/components/desk/BusinessCard';
import { AuthContext, AuthProvider, useAuth } from '@/lib/AuthContext';
import { isTestingBusiness, needsVerification } from '@/lib/testingBusiness';
import AdminMarketplace from '@/pages/AdminMarketplace';
import KYB from '@/pages/KYB';

const { mockAuth, mockBusiness, mockRequest, mockKyb } = vi.hoisted(() => ({
  mockAuth: { login: vi.fn(), restore: vi.fn(), logout: vi.fn() },
  mockBusiness: { me: vi.fn() },
  mockRequest: vi.fn(),
  mockKyb: { status: vi.fn(), submit: vi.fn() },
}));
vi.mock('@/lib/api', async (original) => ({ ...(await original()), auth: mockAuth, business: mockBusiness, request: mockRequest, kyb: mockKyb }));
vi.mock('@/lib/socket', () => ({ connectSocket: () => ({ connected: true, once: vi.fn() }), joinUserRoom: vi.fn(), disconnectSocket: vi.fn(), updateSocketToken: vi.fn(), getSocket: () => null }));

const TESTING = { id: 'biz-t', userId: 900, businessName: 'Azaman Eats', category: 'FOOD_BEVERAGE', isTesting: true, isVerified: false, kybStatus: 'UNVERIFIED' };
const REAL = { id: 'biz-r', userId: 901, businessName: 'Zoey Restaurant', category: 'FOOD_BEVERAGE', isTesting: false, kybStatus: 'VERIFIED' };

let access;
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  access = { 'biz-t': { canChange: true }, 'biz-r': { canChange: false } };
  mockAuth.restore.mockResolvedValue({ accessToken: 'admin-token', user: { id: 42, username: 'admin', role: 'ADMIN' } });
  mockRequest.mockImplementation((path) => {
    if (path === '/api/admin/marketplace-businesses') return Promise.resolve({ success: true, businesses: [TESTING, REAL] });
    const id = path.split('/').pop();
    return Promise.resolve({ success: true, business: id === 'biz-t' ? TESTING : REAL, ...(access[id] ? { access: access[id] } : {}) });
  });
});
afterEach(cleanup);

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <output data-testid="who">{[auth.isAdminView && 'looking', auth.actsAsOwner && 'acting', auth.isOwner && 'owner'].filter(Boolean).join(' ')}</output>
      <output data-testid="on-screen">{auth.switching ? '…' : auth.bizProfile?.businessName || ''}</output>
      <output data-testid="list">{auth.adminBusinesses.map((b) => b.businessName).join(', ')}</output>
      <output data-testid="moved">{auth.businessMoved ? 'moved' : ''}</output>
      <button onClick={() => auth.selectBusiness('biz-t')}>Open testing</button>
      <button onClick={() => auth.selectBusiness('biz-r')}>Open real</button>
      <button onClick={() => auth.selectBusiness(null)}>Leave</button>
      <button onClick={() => auth.refreshProfile()}>Refresh</button>
      <button onClick={() => auth.logout()}>Sign out</button>
    </div>
  );
}
const who = () => screen.getByTestId('who').textContent;
const onScreen = (name) => waitFor(() => expect(screen.getByTestId('on-screen')).toHaveTextContent(name));
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
async function signIn() {
  render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('Azaman Eats, Zoey Restaurant'));
}

describe('who an admin is inside a business', () => {
  it('works as the owner in a testing business, and only looks in on a real one', async () => {
    await signIn();
    press('Open testing');
    await onScreen('Azaman Eats');
    expect(who()).toBe('acting owner');
    press('Open real');
    await onScreen('Zoey Restaurant');
    expect(who()).toBe('looking');
    press('Open testing');
    await onScreen('Azaman Eats');
    press('Leave');
    await waitFor(() => expect(who()).toBe(''));
  });

  it.each([
    ['the server refuses this admin', { canChange: false }],
    ['an older server says nothing about it', undefined],
  ])('only looks in on a testing business when %s', async (_why, said) => {
    access['biz-t'] = said;
    await signIn();
    press('Open testing');
    await onScreen('Azaman Eats');
    expect(who()).toBe('looking');
  });

  it('never works as the owner of a business without the testing mark, whatever is said', async () => {
    access['biz-r'] = { canChange: true };
    await signIn();
    press('Open real');
    await onScreen('Zoey Restaurant');
    expect(who()).toBe('looking');
  });

  it('shows a new name everywhere after it is saved, without a warning that the business changed', async () => {
    await signIn();
    press('Open testing');
    await onScreen('Azaman Eats');
    mockBusiness.me.mockResolvedValue({ success: true, business: { ...TESTING, businessName: 'Azaman Kitchen' } });
    press('Refresh');
    await onScreen('Azaman Kitchen');
    expect(screen.getByTestId('list')).toHaveTextContent('Azaman Kitchen, Zoey Restaurant');
    expect(screen.getByTestId('moved')).toHaveTextContent('');
    press('Open real');
    await onScreen('Zoey Restaurant');
    mockBusiness.me.mockResolvedValue({ success: true, business: REAL });
    press('Refresh');
    await waitFor(() => expect(mockBusiness.me).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('moved')).toHaveTextContent('');
  });

  it('is nobody’s owner after signing out', async () => {
    await signIn();
    press('Open testing');
    await onScreen('Azaman Eats');
    press('Sign out');
    await waitFor(() => expect(who()).toBe(''));
  });
});

const ACTING = { user: { id: 42, role: 'ADMIN' }, isAdmin: true, isAdminView: false, actsAsOwner: true, isOwner: true, bizProfile: TESTING, selectedBusinessId: 'biz-t', selectBusiness: vi.fn(), clearSwitchError: vi.fn() };
const LOOKING = { ...ACTING, isAdminView: true, actsAsOwner: false, isOwner: false };
const STAFF = { user: { id: 7, role: 'USER' }, isAdmin: false, isAdminView: false, actsAsOwner: false, isOwner: false, bizProfile: TESTING };
const show = (auth, ui) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><AuthContext.Provider value={auth}>{ui}</AuthContext.Provider></MemoryRouter>
  </QueryClientProvider>,
);

describe('the Testing banner', () => {
  it('tells an admin at work that no money moves and that changes carry their name', () => {
    show(ACTING, <AdminContextBanner />);
    const banner = screen.getByTestId('admin-context-banner');
    expect(banner).toHaveTextContent('Testing');
    expect(banner).not.toHaveTextContent('Admin view');
    expect(banner).toHaveTextContent('no money can move here');
    expect(banner).toHaveTextContent('recorded under your name');
    expect(screen.getByTestId('return-to-marketplace')).toBeTruthy();
  });
  it('tells an admin who may only look exactly that', () => {
    show(LOOKING, <AdminContextBanner />);
    expect(screen.getByTestId('admin-context-banner')).toHaveTextContent('Testing · Admin view');
    expect(screen.getByTestId('testing-business-note')).toHaveTextContent('can look but not change it');
  });
  it('tells its staff too, without the way back to the marketplace', () => {
    show(STAFF, <AdminContextBanner />);
    expect(screen.getByTestId('testing-business-note')).toHaveTextContent('no money can move here');
    expect(screen.queryByTestId('return-to-marketplace')).toBeNull();
  });
  it('is not shown in a real business, to its staff or its owner', () => {
    show({ ...STAFF, bizProfile: REAL }, <AdminContextBanner />);
    expect(screen.queryByTestId('admin-context-banner')).toBeNull();
  });
});

describe('pages in a testing business', () => {
  it('opens an owner-only page to an admin at work, and still refuses one who looks in', () => {
    show(ACTING, <AdminContractGate route="/settings"><p>Settings page</p></AdminContractGate>);
    expect(screen.getByText('Settings page')).toBeTruthy();
    cleanup();
    show(LOOKING, <AdminContractGate route="/settings"><p>Settings page</p></AdminContractGate>);
    expect(screen.queryByText('Settings page')).toBeNull();
  });
  it('says it is not verified, and never asks for documents', () => {
    show(ACTING, <KYB />);
    expect(screen.getByTestId('kyb-testing')).toHaveTextContent('A testing business is not verified.');
    expect(mockKyb.status).not.toHaveBeenCalled();
  });
  it('wears the tag in place of a verification state, in the menu and in the marketplace list', () => {
    show(ACTING, <BusinessCard navProps={{ bizProfile: TESTING, businessType: 'RESTAURANT', isAdmin: false }} brandName="Azaman" brandShort="AZ" />);
    expect(screen.getByText('Testing')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /verif/i })).toBeNull();
    cleanup();
    show({ ...LOOKING, adminBusinesses: [TESTING, REAL] }, <AdminMarketplace />);
    expect(screen.getAllByText('Testing')).toHaveLength(1);
    expect(screen.getByText('Verified')).toBeTruthy();
  });
  it('asks only a real business to verify itself', () => {
    expect([TESTING, REAL, { kybStatus: 'PENDING' }].map(needsVerification)).toEqual([false, false, true]);
    expect([TESTING, REAL, null, { isTesting: 'yes' }].map(isTestingBusiness)).toEqual([true, false, false, false]);
  });
});
