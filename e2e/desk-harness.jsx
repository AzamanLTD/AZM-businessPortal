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
//   /e2e/desk-harness.html?fresh=1            forget the look and the open sheets first
//
// The address of the page in use is after the '#', so Back and Forward work.
// =============================================================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import { ThemeProvider } from '../src/lib/theme';
import { presetLook } from '../src/lib/look/looks';
import { Layout, ToastHost } from '../src/components/instrument';
import { renderBusinessPage } from '../src/App.jsx';
import { homeStandIn } from './standin/home';
import { counterStandIn } from './standin/counter';
import { serve } from './standin/serve';

const q = new URLSearchParams(window.location.search);
const home = homeStandIn(q);
const counter = counterStandIn(q);

// The unread count: controllers/bizNotificationController.js getUnreadCount.
// The owner's only; anyone else is refused.
const unread = {
  verb: 'GET', pattern: /\/api\/business\/notifications\/unread-count$/, feed: 'unread',
  answer: () => (home.isOwner
    ? { status: 200, body: { success: true, count: 3 } }
    : { status: 403, body: { success: false, message: 'You do not own a business profile.' } }),
};
serve([unread, ...counter.routes, ...home.routes], { failing: home.failing, delay: 90 });

const bizKey = home.bizProfile.id;
if (q.has('fresh')) {
  window.localStorage.removeItem(`az-look:${bizKey}`);
  window.localStorage.removeItem('az-comfort');
  Object.keys(window.sessionStorage).filter((k) => k.startsWith('az-desk:')).forEach((k) => window.sessionStorage.removeItem(k));
}
if (q.get('look') && presetLook(q.get('look'))) {
  window.localStorage.setItem(`az-look:${bizKey}`, JSON.stringify(presetLook(q.get('look'))));
}
if (q.get('theme')) {
  const comfort = JSON.parse(window.localStorage.getItem('az-comfort') || '{}');
  window.localStorage.setItem('az-comfort', JSON.stringify({ ...comfort, mode: q.get('theme') }));
}

const auth = {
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
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}>
    <AuthContext.Provider value={auth}>
      <LazyMotion features={domAnimation} strict>
        <ThemeProvider>
          <HashRouter>
            <Layout renderPage={renderBusinessPage} />
          </HashRouter>
          <ToastHost />
        </ThemeProvider>
      </LazyMotion>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
