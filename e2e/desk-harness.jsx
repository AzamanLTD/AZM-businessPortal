// e2e/desk-harness.jsx
// =============================================================================
// The whole signed-in portal, for looking at: the desk, its rail, the stack of
// sheets and every page, against the stand-in servers in ./standin (which
// answer as the real server does). A page no stand-in covers gets 404s, as it
// would from a server without that route, and shows its own failure state.
// Test infrastructure only: nothing here is imported by the app.
//
//   /e2e/desk-harness.html                    a restaurant owner
//   /e2e/desk-harness.html?type=HOTEL         another kind of business
//   /e2e/desk-harness.html?as=staff           staff (see ./standin/home.js for rights)
//   /e2e/desk-harness.html?as=admin           an Azaman admin looking in
//   /e2e/desk-harness.html?look=atlantic      start from a ready-made look
//   /e2e/desk-harness.html?theme=dark
//   /e2e/desk-harness.html?tier=full|lite|still
//   /e2e/desk-harness.html?fresh=1            forget the look and the open sheets first
//   /e2e/desk-harness.html?presence=on        Azaman Presence switched on (it ships off)
//
// The address of the page in use is after the '#', so Back and Forward work.
// =============================================================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { forgetRefusedRead } from '@/lib/liveRead';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domMax } from 'motion/react';

import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import { ThemeProvider } from '../src/lib/theme';
import { CediRateProvider } from '../src/lib/CediRate';
import { presetLook } from '../src/lib/look/looks';
import { Layout, ToastHost } from '../src/components/instrument';
import { renderBusinessPage } from '../src/App.jsx';
import { homeStandIn } from './standin/home';
import { counterStandIn } from './standin/counter';
import { restaurantStandIn } from './standin/restaurant';
import { hotelStandIn } from './standin/hotel';
import { transitStandIn } from './standin/transit';
import { commerceStandIn } from './standin/commerce';
import { peopleStandIn } from './standin/people';
import { growthStandIn } from './standin/growth';
import { presenceStandIn } from './standin/presence';
import { fuelStandIn } from './standin/fuel';
import { storefrontStandIn } from './standin/storefront';
import { paymentsStandIn } from './standin/payments';
import { serve } from './standin/serve';

const q = new URLSearchParams(window.location.search);
const home = homeStandIn(q);
// Given home.js's `who`, the counter answers as the same person and business, lists home.js's
// products and tax presets, and leaves GET /employees/me to home.js: one place says who this is.
const counter = counterStandIn(q, home.who);

// The unread count: controllers/bizNotificationController.js getUnreadCount.
// The owner's only; anyone else is refused.
const unread = {
  verb: 'GET', pattern: /\/api\/business\/notifications\/unread-count$/, feed: 'unread',
  answer: () => (home.isOwner
    ? { status: 200, body: { success: true, count: 3 } }
    : { status: 403, body: { success: false, message: 'You do not own a business profile.' } }),
};
// The business's look: routes/businessOSRoutes.js PUT/DELETE /api/business-os/portal-look
// — requirePermission('settings.manage'); an admin looking in is refused.
// Kept for this browser so a reload finds it, as GET /api/business/me would.
const LOOK_KEY = 'standin:portalLook';
const lookRoute = (verb) => ({
  verb, pattern: /^\/api\/business-os\/portal-look$/, feed: 'look',
  answer: (match, body) => {
    if (home.isAdmin) return { status: 403, body: { success: false, code: 'PORTAL_LOOK_ADMIN_SCOPE', message: "A business's look is its own to choose." } };
    if (!home.who.holds('settings.manage')) return { status: 403, body: { success: false, message: 'You do not have permission for this.' } };
    if (verb === 'DELETE') { window.localStorage.removeItem(LOOK_KEY); return { status: 200, body: { success: true, look: null } }; }
    window.localStorage.setItem(LOOK_KEY, JSON.stringify(body.look));
    return { status: 200, body: { success: true, look: body.look } };
  },
});
// Every page's stand-in. First match wins. The hotel's front desk, housekeeping
// board and check-in count (`shadowed`) are answered by hotel.js alone; the
// hotel's reservations and rooms come before commerce's and growth's. The
// products, tax presets, orders and invoices are built once by home.js and
// shared (`home.who`), so every stand-in answers from the same rows.
const hotel = hotelStandIn(q, home.who);
const transit = transitStandIn(q, home.who);
const ride = home.who.type === 'TRANSIT';
const areas = [
  ...hotel.shadowed, ...counter.routes, ...(ride ? [transit.tripList] : []), ...home.routes,
  // The active employee list must come from the same workplace as the trips.
  ...(ride ? transit.routes : []),
  ...hotel.routes,
  ...restaurantStandIn(q, home.who).routes,
  ...(ride ? [] : transit.routes),
  ...commerceStandIn(q, home.who).routes,
  ...peopleStandIn(q, home.who).routes,
  ...growthStandIn(q, home.who).routes,
  ...presenceStandIn(q, home.who).routes,
  ...fuelStandIn(q).routes,
  ...storefrontStandIn(q, home.who).routes,
  ...paymentsStandIn(q, home.who).routes,
];
serve([unread, lookRoute('PUT'), lookRoute('DELETE'), ...areas], { failing: home.failing, delay: 90 });

if (q.has('fresh')) {
  window.localStorage.removeItem(LOOK_KEY);
  window.localStorage.removeItem('az-comfort');
  Object.keys(window.sessionStorage).filter((k) => k.startsWith('az-desk:')).forEach((k) => window.sessionStorage.removeItem(k));
}
if (q.get('look') && presetLook(q.get('look'))) {
  window.localStorage.setItem(LOOK_KEY, JSON.stringify(presetLook(q.get('look'))));
}
// GET /api/business/me sends businessMeta whole; the look is under portalLook.
const savedLook = JSON.parse(window.localStorage.getItem(LOOK_KEY) || 'null');
home.bizProfile.businessMeta = savedLook ? { portalLook: savedLook } : null;
const bizKey = home.bizProfile.id;
if (q.get('tier')) window.localStorage.setItem('azaman_visual_tier_override', q.get('tier'));
if (q.get('theme')) {
  const comfort = JSON.parse(window.localStorage.getItem('az-comfort') || '{}');
  window.localStorage.setItem('az-comfort', JSON.stringify({ ...comfort, mode: q.get('theme') }));
}

const auth = {
  refreshProfile: async () => {},
  user: { ...home.user, username: home.isOwner ? 'abby' : 'kofi', fullName: home.isOwner ? 'Abena Mensah' : 'Kofi Boateng', email: home.isOwner ? 'abena@chefabby.example' : 'kofi@chefabby.example' },
  bizProfile: home.bizProfile,
  isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
  selectedBusinessId: home.isAdmin ? bizKey : null,
  adminBusinesses: home.isAdmin ? [{ id: bizKey, businessName: home.bizProfile.businessName, category: home.bizProfile.businessType, kybStatus: 'VERIFIED' }] : [],
  selectBusiness: () => {}, switching: null, switchError: null, clearSwitchError: () => {},
  isAuthenticated: true, authed: true, loading: false, token: 'harness',
  logout: () => window.alert('Signed out (harness).'),
};

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ queryCache: new QueryCache({ onError: forgetRefusedRead }), defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}>
    <CediRateProvider>
    <AuthContext.Provider value={auth}>
      <LazyMotion features={domMax} strict>
        <ThemeProvider>
          <HashRouter>
            <Layout renderPage={renderBusinessPage} />
          </HashRouter>
          <ToastHost />
        </ThemeProvider>
      </LazyMotion>
    </AuthContext.Provider>
    </CediRateProvider>
  </QueryClientProvider>,
);
