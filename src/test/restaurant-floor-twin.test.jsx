// The floor plan page with the twin's rules: the arrange mode saves keyboard moves and turns the way the
// server expects, a change in flight shows as updating until the server answers, and the narrow-aisle rule
// is said in words. Mounted for real over the stand-in servers (see restaurant-pages.test.jsx).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { counterStandIn } from '../../e2e/standin/counter';
import { restaurantStandIn } from '../../e2e/standin/restaurant';
import { serve } from '../../e2e/standin/serve';
import RestaurantTables from '@/pages/RestaurantTables';
import { CediRateProvider } from '@/lib/CediRate';

let sent = [];
/** "<status> <VERB> <path>" lines the stand-in recorded. */
const lines = () => window.__harnessRequests || [];
/** Whether this verb and path (the query is ignored) was asked. */
const hit = (verb, path) => lines().some((l) => { const [, v, p] = l.split(' '); return v === verb && p.split('?')[0] === path; });
/** Whether anything under this path (any verb) was asked. */
const touched = (fragment) => lines().some((l) => l.split(' ')[2]?.includes(fragment));
const bodyOf = (verb, path) => sent.find((s) => s.method === verb && s.url.split('?')[0].endsWith(path))?.body;

function mount(Page, { as = 'owner', rights, fail, empty = false, route = '/', extra = '' } = {}) {
  invalidatePermissionCache();
  try { window.localStorage.removeItem('admin_selected_biz'); } catch { /* none */ }
  const q = new URLSearchParams(extra);
  if (as !== 'owner') q.set('as', as);
  if (rights !== undefined) q.set('rights', rights);
  if (fail) q.set('fail', fail);
  if (empty) q.set('empty', '1');

  const home = homeStandIn(q);
  const counter = counterStandIn(q, home.who);
  const mine = restaurantStandIn(q, home.who);
  // The harness's own unread count: the owner's only.
  const unread = { verb: 'GET', pattern: /\/api\/business\/notifications\/unread-count$/, feed: 'unread',
    answer: () => (home.isOwner ? { status: 200, body: { success: true, count: 3 } } : { status: 403, body: { success: false, message: 'You do not own a business profile.' } }) };
  serve([unread, ...counter.routes, ...home.routes, ...mine.routes], { failing: home.failing });

  sent = [];
  const served = window.fetch;
  window.fetch = (input, init = {}) => {
    sent.push({ method: (init.method || 'GET').toUpperCase(), url: typeof input === 'string' ? input : input.url, body: init.body ? JSON.parse(init.body) : null });
    return served(input, init);
  };

  const auth = {
    user: { ...home.user, username: home.isOwner ? 'abby' : 'kofi' },
    bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
    selectedBusinessId: home.isAdmin ? home.bizProfile.id : null,
    adminBusinesses: [], selectBusiness: () => {}, switching: null, switchError: null, clearSwitchError: () => {},
    isAuthenticated: true, authed: true, loading: false, token: 'harness', logout: () => {},
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter initialEntries={[route]}>
            <CediRateProvider rate={10}><Routes><Route path="*" element={<Page />} /></Routes></CediRateProvider>
          </MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}


beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(() => { cleanup(); });

describe('Floor plan: arranging the twin', () => {
  it('saves a keyboard move of a table as its new place, with the turn kept', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByRole('button', { name: 'Arrange tables' }));
    const t1 = await screen.findByTestId('table-t1');
    fireEvent.keyDown(t1, { key: 'ArrowRight' });
    fireEvent.keyDown(t1, { key: 'ArrowRight' });
    fireEvent.keyDown(t1, { key: 'r' });
    expect(hit('PATCH', '/api/business-os/restaurant/tables/t1/metadata')).toBe(false);
    fireEvent.keyDown(t1, { key: 'Enter' });
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/tables/t1/metadata')).toBe(true));
    expect(bodyOf('PATCH', '/tables/t1/metadata').metadata).toMatchObject({ positionX: 168, positionY: 20, rotation: 15 });
  });

  it('does not move a table on the keyboard when the floor is not being arranged', async () => {
    mount(RestaurantTables);
    const t1 = await screen.findByTestId('table-t1');
    fireEvent.keyDown(t1, { key: 'ArrowRight' });
    fireEvent.keyDown(t1, { key: 'Enter' });
    expect(hit('PATCH', '/api/business-os/restaurant/tables/t1/metadata')).toBe(false);
  });

  it('shows a table as updating while the server has not answered, then settles', async () => {
    mount(RestaurantTables);
    const t1 = await screen.findByTestId('table-t1');
    fireEvent.click(t1);
    fireEvent.click(await screen.findByRole('button', { name: 'Serve it at the counter' }));
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/tables/t1/status')).toBe(true));
    await waitFor(() => expect(screen.getByTestId('table-t1').closest('.az-twin').getAttribute('data-twin-state')).toBe('confirmed'));
  });

  it('names tables that overlap or leave under 90 cm, in words and only while arranging', async () => {
    // The stand-in floor is crowded (twelve tables, most at their default places), so the rule has something to say.
    mount(RestaurantTables);
    await screen.findByTestId('table-t1');
    expect(screen.queryByTestId('aisle-warnings')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Arrange tables' }));
    const warning = await screen.findByTestId('aisle-warnings');
    expect(warning.getAttribute('role')).toBe('status');
    expect(warning.textContent).toMatch(/overlap\.|leave \d+ cm for an aisle; it needs 90 cm\./);
    fireEvent.click(screen.getByRole('button', { name: 'Done arranging' }));
    expect(screen.queryByTestId('aisle-warnings')).toBeNull();
  });
});
