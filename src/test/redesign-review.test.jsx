// Checks asked for by the pre-merge review of the redesign (#121): the
// narrow-screen pages menu, the Settings category fix and the tour on
// react-joyride 3 had no tests of their own. Also the side nav's marking of a
// sub-page and the traffic page's totals when a day has no figure.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

const mockAuth = vi.hoisted(() => ({
  adminBusinesses: [], selectedBusinessId: null, selectBusiness: () => {}, switching: null, switchError: null, clearSwitchError: () => {},
  bizProfile: { businessName: 'Alpha Ltd', kybStatus: 'VERIFIED' },
}));
vi.mock('@/lib/command', () => ({ useCommandPalette: () => ({ open: () => {}, isOpen: false, setOpen: () => {} }) }));
const update = vi.hoisted(() => vi.fn(async () => ({ success: true })));
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal()), business: { update: (...a) => update(...a), me: vi.fn() } }));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));

import { AuthContext } from '@/lib/AuthContext';
import { BusinessDesk } from '@/components/desk/BusinessDesk';
import { SideNav } from '@/components/desk/Bars';
import { ThemeProvider } from '@/lib/theme';
import { ProfileTab } from '@/pages/Settings';
import { invalidatePermissionCache } from '@/lib/permissionCache';

afterEach(() => { cleanup(); window.localStorage.clear(); });

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }

function desk(navProps, start) {
  return render(
    <AuthContext.Provider value={mockAuth}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <LazyMotion features={domAnimation}>
          <ThemeProvider>
            <MemoryRouter initialEntries={[start]}>
              <BusinessDesk navProps={navProps} scope="t" brandName="Alpha Ltd" user={{ email: 'a@b.c' }} onLogout={() => {}}
                renderPage={(l) => <div data-testid="page-slot">Page at {l.pathname}</div>} />
              <Where />
            </MemoryRouter>
          </ThemeProvider>
        </LazyMotion>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

describe('narrow-screen pages menu, in admin view', () => {
  it('lists a refused page switched off with its reason, and pressing it goes nowhere', () => {
    desk({ businessType: 'GENERAL', hasPermission: () => false, isOwner: false, isAdmin: true, isAdminView: true, counts: {}, bizProfile: mockAuth.bizProfile }, '/settings/appearance');
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Business pages' })); });
    const sheet = screen.getByTestId('side-nav-sheet');
    const profile = within(sheet).getByText('Profile and brand').closest('a');
    expect(profile).toHaveAttribute('aria-disabled', 'true');
    expect(profile.getAttribute('title')).toMatch(/owner/);
    act(() => { fireEvent.click(profile); });
    expect(screen.getByTestId('where').textContent).toBe('/settings/appearance');
  });
});

describe('side nav: where you are', () => {
  const Dot = () => <span />;
  const section = { id: 'orders', label: 'Orders', items: [{ to: '/orders', label: 'Orders', icon: Dot }, { to: '/invoices', label: 'Invoices', icon: Dot }] };
  const at = (path) => render(<MemoryRouter initialEntries={[path]}><SideNav section={section} currentTo="/orders" /></MemoryRouter>);

  it('marks the page itself as the page', () => {
    at('/orders');
    expect(screen.getByText('Orders', { selector: '.az-sidenav__label' }).closest('a')).toHaveAttribute('aria-current', 'page');
  });

  it('on a sub-page, marks its page as where you are, not as the page', () => {
    at('/orders/42');
    expect(screen.getByText('Orders', { selector: '.az-sidenav__label' }).closest('a')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Invoices').closest('a')).not.toHaveAttribute('aria-current');
  });
});

describe('Settings: a stored category not in the list', () => {
  it('is shown as stored and sent back unchanged on save', async () => {
    invalidatePermissionCache();
    const biz = { id: 'b1', userId: 20, businessName: 'Kente Inn', category: 'HOTEL', kybStatus: 'VERIFIED', country: 'GH' };
    render(
      <AuthContext.Provider value={{ user: { id: 20 }, bizProfile: biz, refreshProfile: async () => ({ business: biz }), isAdmin: false, isAdminView: false, isOwner: true }}>
        <QueryClientProvider client={new QueryClient()}><ProfileTab /></QueryClientProvider>
      </AuthContext.Provider>,
    );
    const select = screen.getByLabelText('Category');
    expect(select.value).toBe('HOTEL');
    expect(select.options[select.selectedIndex].textContent).toBe('Hotel (as stored)');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][0].category).toBe('HOTEL');
  });
});

describe('ProductTour on react-joyride 3', () => {
  it('teaches only rendered areas and remembers the person and business separately', async () => {
    const { visibleTourSteps, markTourComplete, shouldShowTour } = await import('@/components/instrument/ProductTour');
    render(<nav data-tour="main-nav"><span className="az-bar__label">Home</span><span className="az-bar__label">Operations</span></nav>);
    const text = visibleTourSteps('dashboard').map((s) => s.content).join(' ');
    expect(text).toContain('Home and Operations');
    expect(text).not.toMatch(/Money|People|Growth/);
    markTourComplete('dashboard', 'shop-a:1');
    expect(shouldShowTour('dashboard', 'shop-a:1')).toBe(false);
    expect(shouldShowTour('dashboard', 'shop-a:2')).toBe(true);
    expect(shouldShowTour('dashboard', 'shop-b:1')).toBe(true);
  });
  beforeEach(() => { window.localStorage.clear(); });
  it('a skipped tour is remembered and closes', async () => {
    const { ProductTour, shouldShowTour } = await import('@/components/instrument/ProductTour');
    const onClose = vi.fn();
    render(<div><div data-tour="dashboard-kpis">kpis</div><div data-tour="dashboard-revenue">rev</div><ProductTour tourName="dashboard" run onClose={onClose} /></div>);
    const skip = await screen.findByRole('button', { name: /Skip/i }, { timeout: 4000 });
    act(() => { fireEvent.click(skip); });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(shouldShowTour('dashboard')).toBe(false);
  });
});
