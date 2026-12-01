import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

// The stack of sheets, with real pages inside it: what a page keeps while it
// is folded, what it stops doing, and where its links go.

const kitchenOrders = vi.fn();
const getOpenTabs = vi.fn();
vi.mock('@/lib/marketplaceApi', () => ({
  restaurantOpsApi: { kitchenOrders: (...a) => kitchenOrders(...a) },
  marketplaceApi: { getOpenTabs: (...a) => getOpenTabs(...a) },
  hotelOpsApi: {}, retailApi: {}, transit: {},
}));

import { Workspace } from './Workspace';
import { restingClient } from './PaneScope';

const asked = vi.fn();

/** A page with something typed into it, something it keeps asking the server, and a link. */
function Page({ path }) {
  const navigate = useNavigate();
  const here = useLocation();
  useQuery({ queryKey: ['page', path], queryFn: () => { asked(path); return Promise.resolve(path); }, refetchInterval: 25 });
  return (
    <div data-testid={`page-${path}`}>
      <span data-testid={`at-${path}`}>{here.pathname}</span>
      <input aria-label={`note on ${path}`} defaultValue="" />
      <button type="button" onClick={() => navigate(`${path}/9`)}>deeper in {path}</button>
      <button type="button" onClick={() => navigate('/reviews')}>from {path} to reviews</button>
    </div>
  );
}

const pageOf = (pathname) => `/${pathname.split('/')[1] || ''}`;
const renderPage = (location) => (pageOf(location.pathname) === '/pos'
  ? <Navigate to="/" replace />
  : <Page path={pageOf(location.pathname)} />);

let go;
function Driver() {
  go = useNavigate();
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function mount({ start = '/', may = () => false, only } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LazyMotion features={domAnimation}>
        <MemoryRouter initialEntries={[start]}>
          <Workspace scope="test" renderPage={renderPage} may={may} only={only} />
          <Driver />
        </MemoryRouter>
      </LazyMotion>
    </QueryClientProvider>,
  );
}

const pause = (ms) => act(() => new Promise((resolve) => { setTimeout(resolve, ms); }));
const where = () => screen.getByTestId('where').textContent;
const active = (key) => screen.getByTestId(`pane-${key}`).getAttribute('data-active');

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

describe('a folded page', () => {
  it('keeps what was typed on it', async () => {
    mount();
    act(() => go('/orders'));
    fireEvent.change(screen.getByLabelText('note on /orders'), { target: { value: 'two jollof, no pepper' } });

    fireEvent.click(screen.getByTestId('spine-/'));
    expect(where()).toBe('/');
    await waitFor(() => expect(active('/orders')).toBe('false'));
    // Still on the desk, out of reach, with its words.
    expect(screen.getByTestId('pane-/orders').querySelector('.az-pane__body')).toHaveAttribute('inert');
    expect(screen.getByLabelText('note on /orders')).toHaveValue('two jollof, no pepper');

    fireEvent.click(screen.getByTestId('spine-/orders'));
    expect(where()).toBe('/orders');
    expect(screen.getByLabelText('note on /orders')).toHaveValue('two jollof, no pepper');
  });

  it('stops asking the server, and catches up when it is opened', async () => {
    // Waited for by what happens, not by the clock: a busy machine slows the
    // page's polling, it does not change what the page does.
    const count = (p) => asked.mock.calls.filter(([q]) => q === p).length;
    mount({ start: '/orders' });
    await waitFor(() => expect(count('/orders')).toBeGreaterThan(2), { timeout: 4000 });

    act(() => go('/messages'));
    await pause(80); // let anything already in flight land
    const whenFolded = count('/orders');
    // The page in use carries on polling meanwhile...
    const messagesBefore = count('/messages');
    await waitFor(() => expect(count('/messages')).toBeGreaterThan(messagesBefore + 2), { timeout: 4000 });
    // ...and the folded one asked for nothing in all that time.
    expect(count('/orders')).toBe(whenFolded);

    fireEvent.click(screen.getByTestId('spine-/orders'));
    await waitFor(() => expect(count('/orders')).toBeGreaterThan(whenFolded), { timeout: 4000 });
  });

  it('may move within itself, and never takes the screen', async () => {
    mount();
    act(() => go('/orders'));
    act(() => go('/messages'));
    expect(where()).toBe('/messages');

    // The folded Orders page follows one of its own links.
    fireEvent.click(screen.getByText('deeper in /orders'));
    expect(where()).toBe('/messages');
    expect(screen.getByTestId('at-/orders')).toHaveTextContent('/orders/9');

    // ...and asks to go to another page altogether: nothing happens on screen.
    fireEvent.click(screen.getByText('from /orders to reviews'));
    expect(where()).toBe('/messages');
    expect(screen.queryByTestId('pane-/reviews')).toBeNull();

    // Opened, it is where it took itself.
    fireEvent.click(screen.getByTestId('spine-/orders'));
    expect(where()).toBe('/orders/9');
  });
});

describe('the sheet in use', () => {
  it('a link to another page lays that page beside it', () => {
    mount();
    act(() => go('/orders'));
    fireEvent.click(screen.getByText('from /orders to reviews'));
    expect(where()).toBe('/reviews');
    expect(active('/reviews')).not.toBe(null);
    expect(screen.getByTestId('pane-/orders')).toBeTruthy();
    expect(screen.getByTestId('pane-/')).toBeTruthy();
  });

  it('a link inside the page moves the same sheet', () => {
    mount();
    act(() => go('/orders'));
    fireEvent.click(screen.getByText('deeper in /orders'));
    expect(where()).toBe('/orders/9');
    expect(document.querySelectorAll('.az-pane')).toHaveLength(2);
  });

  it('a page that sends its visitor straight on leaves no sheet behind', async () => {
    mount();
    act(() => go('/pos'));
    await waitFor(() => expect(where()).toBe('/'));
    expect(screen.queryByTestId('pane-/pos')).toBeNull();
    expect(active('/')).toBe('true');
  });

  it('an address the portal has no page for goes home', async () => {
    mount({ start: '/nowhere' });
    await waitFor(() => expect(where()).toBe('/'));
  });

  it('with only some pages allowed, any other address goes to the allowed home', async () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter initialEntries={['/orders']}>
            <Workspace scope="admin" home="/admin-marketplace" only={['/admin-marketplace']} renderPage={renderPage} may={() => false} />
            <Driver />
          </MemoryRouter>
        </LazyMotion>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(where()).toBe('/admin-marketplace'));
    expect(screen.queryByTestId('pane-/orders')).toBeNull();
  });
});

describe('what a spine says', () => {
  it('asks nothing for someone without the right', async () => {
    mount({ start: '/restaurant-kitchen', may: () => false });
    act(() => go('/'));
    await pause(40);
    expect(kitchenOrders).not.toHaveBeenCalled();
    expect(screen.queryByTestId('spine-figure-/restaurant-kitchen')).toBeNull();
  });

  it('shows the figure when it loads', async () => {
    const sentAt = new Date(Date.now() - 5 * 60_000).toISOString();
    kitchenOrders.mockResolvedValue({ success: true, board: { allOrders: [
      { id: 'k1', status: 'NEW', sentAt, items: [] }, { id: 'k2', status: 'PREPARING', sentAt, items: [] },
    ] } });
    mount({ start: '/restaurant-kitchen', may: () => true });
    act(() => go('/'));
    await waitFor(() => expect(screen.getByTestId('spine-figure-/restaurant-kitchen')).toHaveTextContent('2'));
    expect(screen.getByTestId('spine-/restaurant-kitchen').getAttribute('aria-label')).toMatch(/2 tickets cooking/);
  });

  it('a figure that did not load says so, and is never shown as 0', async () => {
    kitchenOrders.mockRejectedValue(new Error('500'));
    mount({ start: '/restaurant-kitchen', may: () => true });
    act(() => go('/'));
    await waitFor(() => expect(screen.getByTestId('spine-figure-/restaurant-kitchen')).toHaveAttribute('data-state', 'failed'), { timeout: 4000 });
    expect(screen.getByTestId('spine-figure-/restaurant-kitchen')).not.toHaveTextContent('0');
    expect(screen.getByTestId('spine-/restaurant-kitchen').getAttribute('aria-label')).toMatch(/Could not be loaded/);
  });

  it('a figure refused because the business is not verified says so, and points to verification', async () => {
    kitchenOrders.mockRejectedValue(Object.assign(new Error('KYB verification required before posting on the marketplace.'), { statusCode: 403, code: 'KYB_REQUIRED' }));
    mount({ start: '/restaurant-kitchen', may: () => true });
    act(() => go('/'));
    await waitFor(() => expect(screen.getByTestId('spine-figure-/restaurant-kitchen')).toHaveAttribute('data-state', 'refused'), { timeout: 4000 });
    expect(screen.getByTestId('spine-figure-/restaurant-kitchen')).not.toHaveTextContent('0');
    const said = screen.getByTestId('spine-/restaurant-kitchen').getAttribute('aria-label');
    expect(said).toMatch(/once the business is verified/);
    expect(said).not.toMatch(/Could not be loaded|needs restaurant/);
  });

  it('a figure refused for a right names the right, not "could not be loaded"', async () => {
    kitchenOrders.mockRejectedValue(Object.assign(new Error('Required: restaurant.kitchen.view'), { statusCode: 403 }));
    mount({ start: '/restaurant-kitchen', may: () => true });
    act(() => go('/'));
    await waitFor(() => expect(screen.getByTestId('spine-figure-/restaurant-kitchen')).toHaveAttribute('data-state', 'refused'), { timeout: 4000 });
    expect(screen.getByTestId('spine-/restaurant-kitchen').getAttribute('aria-label')).toMatch(/Not open to you: it needs restaurant\.kitchen\.view/);
  });
});

describe('a query client at rest', () => {
  it('reads the same cache but fetches nothing', async () => {
    const client = new QueryClient();
    client.setQueryData(['k'], 'kept');
    const resting = restingClient(client);
    expect(resting.getQueryData(['k'])).toBe('kept');
    const options = resting.defaultQueryOptions({ queryKey: ['k'], refetchInterval: 10 });
    expect(options.enabled).toBe(false);
    expect(options.refetchInterval).toBe(false);
    expect(options.refetchOnWindowFocus).toBe(false);
    // The real client is untouched.
    expect(client.defaultQueryOptions({ queryKey: ['k'], refetchInterval: 10 }).refetchInterval).toBe(10);
  });
});
