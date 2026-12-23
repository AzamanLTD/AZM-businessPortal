// Shared set-up for the "a figure the server did not send is a dash, never 0" tests.
//
// A page is mounted for real against the stand-in servers in e2e/standin (which answer in
// the real routes' shapes). `blank` then rewrites chosen answers so one figure is missing
// (undefined), and the test reads what the page drew.
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { CediRateProvider } from '@/lib/CediRate';
import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { setAccessToken } from '@/lib/apiCore';
import { homeStandIn } from '../../e2e/standin/home.js';
import { serve } from '../../e2e/standin/serve.js';

/**
 * Rewrites the answer of the stand-in route that matches `verb path`.
 * `edit` gets a copy of the answered body and returns the body to send.
 */
export function blank(routes, verb, path, edit) {
  let hit = 0;
  const out = routes.map((route) => {
    if (route.verb !== verb || !route.pattern.test(route.full ? path : path.split('?')[0])) return route;
    hit += 1;
    return {
      ...route,
      answer: (...args) => {
        const answered = route.answer(...args);
        return { ...answered, body: edit(JSON.parse(JSON.stringify(answered.body))) };
      },
    };
  });
  if (!hit) throw new Error(`no stand-in route answers ${verb} ${path}`);
  return out;
}

/**
 * @param {React.ComponentType<any>} Page
 * @param {object} options
 * @param {(q: URLSearchParams, home: any) => any[]} options.areas  the stand-in routes of the page's own area, built from the query and the home stand-in's person
 * @param {(routes: any[]) => any[]} [options.shape]  rewrites the answers (see `blank`)
 */
export function mountBlank(Page, { areas, shape = (r) => r, search = '', props = {}, route = '/' }) {
  invalidatePermissionCache();
  setAccessToken(null);
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  serve(shape([...areas(q, home.who), ...home.routes]), { failing: home.failing });
  const auth = {
    user: { ...home.user, username: 'abby' },
    bizProfile: { ...home.bizProfile, bizId: 'BIZ-1' },
    isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
    selectedBusinessId: null, adminBusinesses: [], selectBusiness: () => {},
    refreshProfile: () => {}, isAuthenticated: true, authed: true, loading: false, logout: () => {},
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <CediRateProvider rate={12.5}>
            <MemoryRouter initialEntries={[route]}><Routes><Route path="*" element={<Page {...props} />} /></Routes></MemoryRouter>
          </CediRateProvider>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

/** The stat card (`.i-stat`) whose label is `label`. */
export const tileOf = (screen, label) => screen.getAllByText(label).map((el) => el.closest('.i-stat')).find(Boolean);
