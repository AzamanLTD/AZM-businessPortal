// What the commerce page tests mount a page in.
//
// The page is the real page, signed in as the person the query describes,
// with the real portal API client underneath and only `fetch` replaced: by the
// stand-in servers in e2e/standin (the same ones the desk harness uses), which
// answer in the real routes' shapes and with the real routes' refusals.
//
//   mountPage(Reservations, { as: 'staff', rights: 'orders.view', fail: 'reservation-list', empty: true })
//
// `as` is owner | staff | admin; `rights` is staff's comma list; `fail` turns
// the named feeds into 500s (the stand-ins name them); `empty` is a brand-new
// business; `type` is the business kind; `route` is the address the page is
// opened at (OrderDetail wants /orders/:id).
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../../e2e/standin/home';
import { counterStandIn } from '../../../e2e/standin/counter';
import { commerceStandIn } from '../../../e2e/standin/commerce';
import { serve } from '../../../e2e/standin/serve';
import { CediRateProvider } from '@/lib/CediRate';
import { presenceStandIn } from '../../../e2e/standin/presence';

/** Every request the page made, as "<status> <VERB> <path>" (see e2e/standin/serve.js). */
export const requests = () => window.__harnessRequests || [];
/** The paths asked, whatever the verb or answer. */
export const asked = (fragment) => requests().some((line) => line.includes(fragment));
/** The paths asked with this verb. */
export const askedWith = (verb, fragment) => requests().some((line) => line.split(' ')[1] === verb && line.includes(fragment));

export function mountPage(Page, {
  as = 'owner', rights, fail, empty = false, type, route = '/', path = route, extra = '',
} = {}) {
  invalidatePermissionCache();
  try { window.localStorage.removeItem('admin_selected_biz'); } catch { /* none */ }
  const q = new URLSearchParams(extra);
  if (as !== 'owner') q.set('as', as);
  if (rights !== undefined) q.set('rights', rights);
  if (fail) q.set('fail', fail);
  if (empty) q.set('empty', '1');
  if (type) q.set('type', type);

  const home = homeStandIn(q);
  // With `who`, the counter leaves /employees/me to home.js, so staff get the rights asked for.
  const counter = counterStandIn(q, home.who);
  const mine = commerceStandIn(q, home.who);
  // The same order the desk harness serves them in: counter, home, then the commerce pages'.
  // The products page carries the Here now panel: Presence answers as the server does (switched off unless ?presence=on).
  serve([...counter.routes, ...home.routes, ...mine.routes, ...presenceStandIn(q, home.who).routes], { failing: home.failing });

  const auth = {
    user: { ...home.user, username: home.isOwner ? 'abby' : 'kofi' },
    bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
    selectedBusinessId: home.isAdmin ? home.bizProfile.id : null,
    adminBusinesses: [], selectBusiness: () => {}, switching: null, switchError: null, clearSwitchError: () => {},
    isAuthenticated: true, authed: true, loading: false, token: 'harness',
    logout: () => {},
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter initialEntries={[route]}>
            <CediRateProvider rate={10}><Routes><Route path={path} element={<Page />} /></Routes></CediRateProvider>
          </MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { ...view, client, home, auth };
}

/** jsdom has no ResizeObserver and no matchMedia, and some pages draw charts. */
export function stubBrowser() {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
  if (!window.matchMedia) {
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  }
}
