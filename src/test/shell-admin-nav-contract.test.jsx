import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

// ── The frame every signed-in page lies in ──────────────────────────────────
// Mounts the REAL frame (bottom bar, top bar, side bar, the stack, the
// account menu) in ordinary business view and in admin view, and holds:
//   - each bar holds one level: categories at the bottom, a category's
//     sections along the top, a section's pages at the side;
//   - every entry is a link, and the one in use says so (aria-current);
//   - the admin-view contract: a page the server would refuse an admin stays
//     in its bar, switched off, with the reason, and pressing it goes nowhere;
//   - pages laid on the desk fold to spines and come back.

const mockAuth = {
  adminBusinesses: [],
  selectedBusinessId: null,
  selectBusiness: vi.fn(),
  bizProfile: { businessName: 'Alpha Ltd', kybStatus: 'VERIFIED' },
  switching: null,
  switchError: null,
  clearSwitchError: vi.fn(),
};

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => mockAuth }));
vi.mock('@/lib/command', () => ({ useCommandPalette: () => ({ open: vi.fn(), isOpen: false, setOpen: vi.fn() }) }));

import { BusinessDesk } from '@/components/desk/BusinessDesk';
import { ThemeProvider } from '@/lib/theme';

function navProps({ isAdminView = false, businessType = 'GENERAL', rights = null } = {}) {
  return {
    businessType,
    hasPermission: (perm) => (rights ? [].concat(perm).some((p) => rights.includes(p)) : true),
    isOwner: !isAdminView && !rights,   // admin view: the business is someone else's
    isAdmin: isAdminView,
    isAdminView,
    counts: {},
    bizProfile: { businessName: 'Alpha Ltd', kybStatus: 'VERIFIED' },
  };
}

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderDesk(props, start = '/') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LazyMotion features={domAnimation}>
        <ThemeProvider>
          <MemoryRouter initialEntries={[start]}>
            <BusinessDesk
              navProps={props}
              scope="test"
              brandName="Alpha Ltd"
              user={{ email: 'admin@azaman.com' }}
              onLogout={vi.fn()}
              renderPage={(location) => <div data-testid="page-slot">Page at {location.pathname}</div>}
            />
            <Where />
          </MemoryRouter>
        </ThemeProvider>
      </LazyMotion>
    </QueryClientProvider>,
  );
}

const bottom = () => screen.getByTestId('bottom-bar');
const top = () => screen.getByTestId('top-nav');
const side = () => screen.queryByTestId('side-nav');
const linkIn = (root, path) => root.querySelector(`a[href="${path}"]`);
const where = () => screen.getByTestId('where').textContent;
const press = (el) => act(() => { fireEvent.click(el); });

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('Three bars, one level each', () => {
  it('the bottom bar holds the categories; Settings is not one of them', () => {
    renderDesk(navProps());
    const names = within(bottom()).getAllByRole('link').map((a) => a.textContent);
    expect(names).toEqual(['Home', 'Operations', 'Money', 'People', 'Growth']);
    expect(within(bottom()).queryByText('Settings')).toBeNull();
    // The category in use says so.
    expect(within(bottom()).getByRole('link', { name: /Home/ })).toHaveAttribute('aria-current', 'true');
    expect(within(bottom()).getByRole('link', { name: /Money/ })).not.toHaveAttribute('aria-current');
  });

  it('the top bar holds the sections of the category in use, the one on screen marked as the page', () => {
    renderDesk(navProps());
    expect(screen.getByTestId('pane-/')).toHaveAttribute('data-active', 'true');
    expect(within(top()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Today', 'Messages', 'Team chat', 'Notifications']);
    expect(linkIn(top(), '/')).toHaveAttribute('aria-current', 'page');
    expect(linkIn(top(), '/notifications').className).not.toMatch(/is-disabled/);
    // Today is one page: no side bar.
    expect(side()).toBeNull();
  });

  it('the side bar holds the pages of a section that has more than one', () => {
    renderDesk(navProps(), '/storefront/analytics');
    expect(within(top()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Storefront', 'Marketing', 'Reviews', 'Showcase', 'Analytics']);
    expect(linkIn(top(), '/storefront')).toHaveAttribute('aria-current', 'true');
    const nav = side();
    expect(nav).toBeTruthy();
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Editor', 'Experience studio', 'Traffic']);
    expect(linkIn(nav, '/storefront/analytics')).toHaveAttribute('aria-current', 'page');
    expect(linkIn(nav, '/storefront')).not.toHaveAttribute('aria-current');
  });

  it('each kind of business has its own operations', () => {
    const sections = (type) => {
      const view = renderDesk(navProps({ businessType: type }), '/orders');
      const out = within(top()).getAllByRole('link').map((a) => a.textContent);
      view.unmount();
      return out;
    };
    expect(sections('RESTAURANT')).toEqual(['Till', 'Orders', 'Floor', 'Kitchen', 'Stock']);
    // A hotel and a ride business sell rooms and seats, not shelves: no Products section (capabilities.js).
    expect(sections('HOTEL')).toEqual(['Front desk', 'Reservations', 'Rooms', 'Orders']);
    expect(sections('TRANSIT')).toEqual(['Trips', 'Fleet', 'Cargo', 'Orders']);
    expect(sections('RETAIL')).toEqual(['Till', 'Orders', 'Products']);
    // A station sells at the till; a hotel's dining room is a second business of kind Eat, not a hotel section.
    expect(sections('FUEL')).toEqual(['Till', 'Orders']);
  });

  it('settings open from the account menu, with their own sections, and no category lit', () => {
    renderDesk(navProps());
    press(screen.getByRole('button', { name: 'Your account' }));
    press(screen.getByRole('link', { name: /Business settings/ }));
    expect(where()).toBe('/settings');
    expect(within(top()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Business', 'Platform']);
    expect(within(bottom()).getAllByRole('link').filter((a) => a.hasAttribute('aria-current'))).toHaveLength(0);
    expect(linkIn(side(), '/settings')).toHaveAttribute('aria-current', 'page');
  });

  it('a category goes back to where it was left; the one in use goes to its first section', () => {
    renderDesk(navProps(), '/finance/payouts');
    expect(linkIn(bottom(), '/finance')).toBeTruthy(); // in Money: its first section
    press(linkIn(bottom(), '/'));
    expect(where()).toBe('/');
    // Money remembers Payouts.
    const money = within(bottom()).getByRole('link', { name: /Money/ });
    expect(money).toHaveAttribute('href', '/finance/payouts');
    press(money);
    expect(where()).toBe('/finance/payouts');
  });

  it('a category with nothing this person may open is not in the bar', () => {
    renderDesk(navProps({ rights: ['orders.view'] }));
    const names = within(bottom()).getAllByRole('link').map((a) => a.textContent);
    // Orders (Operations) and Disputes (Money) are open to an order right; People and Growth are not.
    expect(names).toEqual(['Home', 'Operations', 'Money']);
  });

  it('with only one category there is no bottom bar at all', () => {
    renderDesk(navProps({ rights: [] }));
    expect(screen.queryByTestId('bottom-bar')).toBeNull();
    expect(screen.getByTestId('pane-/')).toBeTruthy();
  });
});

describe('Admin-view contract, in every bar', () => {
  it('top bar: owner-only sections are switched off with the reason, supported ones are not', () => {
    renderDesk(navProps({ isAdminView: true }));
    const messages = linkIn(top(), '/messages');
    expect(messages.className).not.toMatch(/is-disabled/);
    expect(messages.getAttribute('title')).toBe(null);
    const notifications = within(top()).getByText('Notifications').closest('a');
    expect(notifications).toHaveAttribute('aria-disabled', 'true');
    expect(notifications).toHaveTextContent('Notifications');
    expect(notifications.className).toMatch(/is-disabled/);
    expect(notifications.getAttribute('title')).toMatch(/only authorizes the business owner/);
  });

  it('top bar: a switched-off section never navigates, and lays no sheet on the desk', () => {
    renderDesk(navProps({ isAdminView: true }));
    press(within(top()).getByText('Notifications').closest('a'));
    expect(where()).toBe('/');
    expect(screen.queryByTestId('pane-/notifications')).toBeNull();
  });

  it('side bar: a refused page stays listed, switched off, with the reason', () => {
    renderDesk(navProps({ isAdminView: true }), '/settings/appearance');
    const nav = side();
    const profile = within(nav).getByText('Profile and brand').closest('a');
    expect(profile).toHaveAttribute('aria-disabled', 'true');
    expect(profile.getAttribute('title')).toMatch(/only authorizes the business owner/);
    press(profile);
    expect(where()).toBe('/settings/appearance');
    expect(linkIn(nav, '/settings/appearance')).toHaveAttribute('aria-current', 'page');
  });

  it('a section that opens with a refused page opens at its first page the admin may see', () => {
    renderDesk(navProps({ isAdminView: true }));
    press(screen.getByRole('button', { name: 'Your account' }));
    // /settings is the owner's; the account menu offers the first settings page an admin may open.
    expect(screen.getByRole('link', { name: /Business settings/ })).toHaveAttribute('href', '/settings/appearance');
  });
});

describe('Choosing a page lays it on the desk', () => {
  it('opens beside the home sheet, which folds to a spine and stays', () => {
    renderDesk(navProps());
    press(linkIn(top(), '/messages'));

    expect(where()).toBe('/messages');
    expect(screen.getByTestId('pane-/')).toHaveAttribute('data-active', 'false');
    expect(screen.getByTestId('spine-/')).toBeTruthy();
    // Both pages are still drawn: the folded one keeps what was on it.
    expect(screen.getAllByTestId('page-slot')).toHaveLength(2);
    expect(linkIn(top(), '/messages')).toHaveAttribute('aria-current', 'page');

    // Pressing the spine brings the home sheet back; the other folds.
    press(screen.getByTestId('spine-/'));
    expect(where()).toBe('/');
    expect(screen.getByTestId('pane-/')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('pane-/messages')).toBeTruthy();
  });

  it('closing the sheet in use shows its neighbour; home has no close', () => {
    renderDesk(navProps());
    press(linkIn(top(), '/messages'));
    const messages = screen.getByTestId('pane-/messages');
    press(within(messages).getAllByLabelText('Close Messages')[0]);
    expect(screen.queryByTestId('pane-/messages')).toBeNull();
    expect(where()).toBe('/');
    expect(within(screen.getByTestId('pane-/')).queryByLabelText('Close Home')).toBeNull();
  });
});
