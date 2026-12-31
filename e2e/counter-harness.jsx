// e2e/counter-harness.jsx
// =============================================================================
// The restaurant counter, for looking at.
//
// Mounts the REAL counter page against a stand-in server that keeps tabs in
// memory and answers AS THE SERVER DOES: the real routes' shapes, prices,
// tax and refusals, each named beside it. When a route changes, change it
// here. Test infrastructure only: nothing here is imported by the app.
//
//   /e2e/counter-harness.html                 the owner
//   /e2e/counter-harness.html?as=staff        a waiter: tabs, menu, kitchen; cannot take payment or see tax
//   /e2e/counter-harness.html?as=staff&rights=restaurant.dinein.manage
//                                             staff with the rights you list
//   /e2e/counter-harness.html?tax=none        the business charges no tax (default: 2.5% levy)
//   /e2e/counter-harness.html?fail=tabs,menu  those feeds answer 500
//   /e2e/counter-harness.html?empty=1         no open tabs
//   /e2e/counter-harness.html?theme=dark
// =============================================================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domMax } from 'motion/react';

import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import { counterStandIn } from './standin/counter';
import { serve } from './standin/serve';
import { ToastHost } from '../src/components/instrument';
import Counter from '../src/pages/DineInV2.jsx';
import POS from '../src/pages/POS.jsx';

const q = new URLSearchParams(window.location.search);
document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');

const { user, bizProfile, isOwner, failing, tabs, routes } = counterStandIn(q);
const outletTill = q.has('outletTill');
if (outletTill) {
  // The cashier has no shop-wide rights. This till has just one assigned branch.
  Object.assign(bizProfile, { category: 'RETAIL', business_type: 'RETAIL', businessName: 'Travel goods' });
  const branch = { id: 'loc-2', label: 'East Legon branch' };
  const get = (pattern, data) => ({
    verb: 'GET', pattern, answer: () => ({ status: 200, body: { success: true, ...data } }),
  });
  routes.unshift(
    get(/employees[/]me$/, { employee: { canUseTill: true, effectivePermissions: [] } }),
    get(/pos[/]settlement$/, {
      available: true, currency: 'GHS', methods: ['CASH'], taxRules: [], branches: [branch], branchRequired: true,
    }),
    get(/pos[/]products$/, { products: [
      { id: 'r1', name: 'Weekend bag', priceGhs: '135.00', stockQty: 2, soldOut: false, branch },
      { id: 'p4', name: 'Canvas tote', priceGhs: '55.00', stockQty: 5, soldOut: false, branch: null },
    ], hasMore: false }),
  );
}
serve(routes, { failing, delay: 120 });
window.__harnessTabs = tabs;

const auth = { user, bizProfile, isAdmin: false, isAdminView: false, isOwner, authed: true, loading: false };

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <LazyMotion features={domMax} strict>
        <MemoryRouter>
          {outletTill ? <POS /> : <Counter />}
          <ToastHost />
        </MemoryRouter>
      </LazyMotion>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
