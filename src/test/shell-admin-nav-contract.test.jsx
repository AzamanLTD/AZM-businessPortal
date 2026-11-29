import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

// ── The desk: the frame every signed-in page lies in ────────────────────────
// Mounts the REAL desk (rail, drawer, stack, tools) in ordinary business view
// and in admin view, and holds the admin-view menu contract: a page the server
// would refuse an admin stays in the menu, switched off, with the reason, in
// every place the menu is drawn (the drawer and the phone menu), and pressing
// it goes nowhere.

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

function navProps({ isAdminView }) {
  return {
    businessType: 'GENERAL',
    hasPermission: () => true,
    isOwner: !isAdminView,           // admin view: scoped business is someone else's
    isAdmin: isAdminView,
    isAdminView,
    counts: {},
    bizProfile: { businessName: 'Alpha Ltd', kybStatus: 'VERIFIED' },
  };
}

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderDesk(props) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LazyMotion features={domAnimation}>
        <ThemeProvider>
          <MemoryRouter initialEntries={['/']}>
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

const area = (name) => screen.getByRole('button', { name });
const drawer = () => document.querySelector('.az-drawer');
const linkIn = (root, path) => root.querySelector(`a[href="${path}"]`);

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('The desk renders without runtime exceptions', () => {
  it('mounts in ordinary business view: the home sheet is on the desk and the menu is enabled', () => {
    renderDesk(navProps({ isAdminView: false }));
    expect(screen.getByTestId('page-slot')).toHaveTextContent('Page at /');
    expect(screen.getByTestId('pane-/')).toHaveAttribute('data-active', 'true');

    fireEvent.click(area('Today'));
    const home = linkIn(drawer(), '/');
    expect(home).toBeTruthy();
    expect(home.className).not.toMatch(/is-disabled/);
    expect(home.getAttribute('title')).toBe(null);
    const notifications = linkIn(drawer(), '/notifications');
    expect(notifications.className).not.toMatch(/is-disabled/);
  });

  it('mounts in admin business view without a runtime exception', () => {
    renderDesk(navProps({ isAdminView: true }));
    expect(screen.getByTestId('page-slot')).toBeTruthy();
    fireEvent.click(area('Today'));
    expect(linkIn(drawer(), '/')).toBeTruthy();
  });
});

describe('Admin-view menu contract, wherever the menu is drawn', () => {
  it('drawer: owner-only pages are switched off with the reason, supported pages are not', () => {
    renderDesk(navProps({ isAdminView: true }));
    fireEvent.click(area('Today'));
    // /messages is 'supported' → enabled.
    const messages = linkIn(drawer(), '/messages');
    expect(messages.className).not.toMatch(/is-disabled/);
    expect(messages.getAttribute('title')).toBe(null);
    // /notifications is owner-only → visible but disabled with explanation.
    const notifications = linkIn(drawer(), '/notifications');
    expect(notifications.className).toMatch(/is-disabled/);
    expect(notifications.getAttribute('aria-disabled')).toBe('true');
    expect(notifications.getAttribute('title')).toMatch(/only authorizes the business owner/);
  });

  it('drawer: a switched-off page never navigates, and lays no sheet on the desk', () => {
    renderDesk(navProps({ isAdminView: true }));
    fireEvent.click(area('Today'));
    fireEvent.click(linkIn(drawer(), '/notifications'));
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(screen.queryByTestId('pane-/notifications')).toBeNull();
    // The drawer is still there to explain itself.
    expect(drawer()).toBeTruthy();
  });

  it('pinned menu: the same treatment when the menu stays open', () => {
    window.localStorage.setItem('az-comfort', JSON.stringify({ menu: 'pinned' }));
    renderDesk(navProps({ isAdminView: true }));
    // Pinned, the menu is there without being asked for, showing the area in use.
    expect(drawer()).toHaveAttribute('data-pinned');
    const notifications = linkIn(drawer(), '/notifications');
    expect(notifications.className).toMatch(/is-disabled/);
    expect(notifications.getAttribute('title')).toMatch(/only authorizes the business owner/);
    expect(linkIn(drawer(), '/messages').className).not.toMatch(/is-disabled/);
    // Another area's pages replace it in place.
    fireEvent.click(area('Money'));
    expect(linkIn(drawer(), '/finance')).toBeTruthy();
  });

  it('phone menu: the same treatment as the drawer', () => {
    renderDesk(navProps({ isAdminView: true }));
    fireEvent.click(screen.getByLabelText('Menu'));
    const menu = document.querySelector('.az-phone-menu');
    expect(menu).toBeTruthy();
    const notifications = linkIn(menu, '/notifications');
    expect(notifications.className).toMatch(/is-disabled/);
    expect(notifications.getAttribute('title')).toMatch(/only authorizes the business owner/);
    expect(linkIn(menu, '/messages').className).not.toMatch(/is-disabled/);
    expect(within(menu).getByText('Alpha Ltd')).toBeTruthy();
  });
});

describe('Choosing a page lays it on the desk', () => {
  it('opens beside the home sheet, which folds to a spine and stays', () => {
    renderDesk(navProps({ isAdminView: false }));
    fireEvent.click(area('Today'));
    fireEvent.click(linkIn(drawer(), '/messages'));

    expect(screen.getByTestId('where')).toHaveTextContent('/messages');
    expect(screen.getByTestId('pane-/')).toHaveAttribute('data-active', 'false');
    expect(screen.getByTestId('spine-/')).toBeTruthy();
    // Both pages are still drawn: the folded one keeps what was on it.
    expect(screen.getAllByTestId('page-slot')).toHaveLength(2);

    // Pressing the spine brings the home sheet back; the other folds.
    fireEvent.click(screen.getByTestId('spine-/'));
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(screen.getByTestId('pane-/')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('pane-/messages')).toBeTruthy();
  });

  it('closing the sheet in use shows its neighbour; home has no close', () => {
    renderDesk(navProps({ isAdminView: false }));
    fireEvent.click(area('Today'));
    fireEvent.click(linkIn(drawer(), '/messages'));
    const messages = screen.getByTestId('pane-/messages');
    fireEvent.click(within(messages).getAllByLabelText('Close Messages')[0]);
    expect(screen.queryByTestId('pane-/messages')).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(within(screen.getByTestId('pane-/')).queryByLabelText('Close Home')).toBeNull();
  });
});
