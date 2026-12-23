// e2e/today-harness.jsx
// =============================================================================
// The today page, for looking at: the REAL TodayHome with a signed-in business
// and the home stand-in server (e2e/standin/home.js), so it opens in a browser
// without a backend. Test infrastructure only: nothing here is imported by the
// app. Same switches as home-harness.html:
//
//   /e2e/today-harness.html                  a restaurant owner
//   /e2e/today-harness.html?type=HOTEL       HOTEL, TRANSIT, RETAIL, FUEL, SERVICES
//   /e2e/today-harness.html?as=staff&rights=orders.view
//   /e2e/today-harness.html?as=admin
//   /e2e/today-harness.html?fail=orders,alerts
//   /e2e/today-harness.html?empty=1          a business with nothing yet
//   /e2e/today-harness.html?theme=dark
//   /e2e/today-harness.html?tier=full|lite|still
// =============================================================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import { CediRateProvider } from '../src/lib/CediRate';
import { homeStandIn } from './standin/home';
import { hotelStandIn } from './standin/hotel';
import { serve } from './standin/serve';
import TodayHome from '../src/pages/TodayHome.jsx';

const q = new URLSearchParams(window.location.search);
document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');
if (q.get('tier')) window.localStorage.setItem('azaman_visual_tier_override', q.get('tier'));

const home = homeStandIn(q);
const { user, bizProfile, isOwner, isAdmin, failing } = home;
const hotel = hotelStandIn(q, home.who);
serve([...hotel.shadowed, ...home.routes, ...hotel.routes], { failing });

const auth = {
  user, bizProfile, isAdmin, isAdminView: isAdmin, isOwner,
  isAuthenticated: true, authed: true, loading: false, token: 'harness',
};

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <CediRateProvider rate={12.5}>
        <MemoryRouter>
          <div style={{ maxWidth: 1180, margin: '0 auto', padding: '20px 20px 60px' }}>
            <TodayHome />
          </div>
        </MemoryRouter>
      </CediRateProvider>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
