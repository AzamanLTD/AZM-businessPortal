// e2e/home-harness.jsx
// =============================================================================
// The home page, for looking at.
//
// Mounts the REAL Dashboard with a signed-in business and a stand-in server,
// so the page can be opened in a browser without a backend. Test
// infrastructure only: nothing here is imported by the app.
//
// The stand-in answers AS THE SERVER DOES, not as the page would like. Every
// answer below is the real route's shape, and every refusal the real route's
// rule, each named beside it. (An earlier version answered in the shapes the
// page read, and so hid that the page was reading fields the server never
// sends.) When a route changes, change it here.
//
//   /e2e/home-harness.html                  a restaurant owner
//   /e2e/home-harness.html?type=HOTEL       another kind of business (HOTEL, TRANSIT, RETAIL, SERVICES)
//   /e2e/home-harness.html?as=staff         kitchen staff: orders, kitchen, reservations
//   /e2e/home-harness.html?as=staff&rights=finance.view,analytics.view
//                                           staff with the rights you list
//   /e2e/home-harness.html?as=admin         an Azaman admin looking in
//   /e2e/home-harness.html?fail=money,alerts,orders,invoices
//                                           those feeds answer 500
//   /e2e/home-harness.html?empty=1          a business with nothing yet
//   /e2e/home-harness.html?theme=dark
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
import { homeStandIn } from './standin/home';
import { hotelStandIn } from './standin/hotel';
import { serve } from './standin/serve';
import Dashboard from '../src/pages/Dashboard.jsx';

const q = new URLSearchParams(window.location.search);
// The app's theme is a class on <html> (see src/lib/theme.jsx).
document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');

const home = homeStandIn(q);
const { user, bizProfile, isOwner, isAdmin, failing } = home;
// The front desk and housekeeping figures on the home page are hotel.js's
// answers (home.js no longer keeps its own copies), in the desk harness's order.
const hotel = hotelStandIn(q, home.who);
serve([...hotel.shadowed, ...home.routes, ...hotel.routes], { failing });

const auth = {
  user, bizProfile, isAdmin, isAdminView: isAdmin, isOwner,
  isAuthenticated: true, authed: true, loading: false, token: 'harness',
};

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <LazyMotion features={domMax} strict>
        <MemoryRouter>
          <div style={{ maxWidth: 1180, margin: '0 auto', padding: '20px 20px 60px' }}>
            <Dashboard />
          </div>
        </MemoryRouter>
      </LazyMotion>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
