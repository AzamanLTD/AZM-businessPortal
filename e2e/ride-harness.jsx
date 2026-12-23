// e2e/ride-harness.jsx
// =============================================================================
// The Trips page with the route board, for looking at: the REAL TransitTrips
// page with a signed-in transit owner and a stand-in server that answers the
// trip list as the real route does (GET /api/marketplace/business/trips:
// { success, trips }). Test infrastructure only: nothing here is imported by
// the app. Start the dev server with VITE_RIDE_3D=true.
//
//   /e2e/ride-harness.html                 a day of trips: waiting, boarding, delayed, on the road, arrived
//   /e2e/ride-harness.html?scene=empty     no trips
//   /e2e/ride-harness.html?scene=failed    the trip list fails
//   /e2e/ride-harness.html?view=3d         the saved choice is 3D
//   /e2e/ride-harness.html?theme=dark
//   /e2e/ride-harness.html?tier=full|lite|still
// =============================================================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import { serve } from './standin/serve';
import TransitTrips from '../src/pages/TransitTrips.jsx';

const q = new URLSearchParams(window.location.search);
document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');
if (q.get('tier')) window.localStorage.setItem('azaman_visual_tier_override', q.get('tier'));
const OWNER_ID = 20;
if (q.get('view')) window.localStorage.setItem(`azaman.ride-view.${OWNER_ID}`, q.get('view'));

const at = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
const bus = (plate, capacity, make = 'Yutong', model = 'ZK6122') => ({ make, model, licensePlate: plate, capacity });
const trip = (id, o) => ({ routeName: `${o.origin} - ${o.destination}`, fareGhs: '120.00', ...o, id });
const TRIPS = [
  trip('t1', { origin: 'Accra', destination: 'Kumasi', departureAt: at(6, 30), status: 'DEPARTED', vehicle: bus('GR-4410-24', 45), _count: { bookings: 40, seats: 41 } }),
  trip('t2', { origin: 'Accra', destination: 'Kumasi', departureAt: at(14, 0), status: 'BOARDING', vehicle: bus('GR-2231-23', 45), _count: { bookings: 30, seats: 33 } }),
  trip('t3', { origin: 'Accra', destination: 'Kumasi', departureAt: at(17, 30), status: 'SCHEDULED', vehicle: bus('GT-9902-22', 45), _count: { bookings: 4, seats: 4 } }),
  trip('t4', { origin: 'Accra', destination: 'Cape Coast', departureAt: at(7, 0), status: 'ARRIVED', vehicle: bus('GR-1180-24', 30, 'Toyota', 'Coaster'), _count: { bookings: 27, seats: 28 } }),
  trip('t5', { origin: 'Accra', destination: 'Cape Coast', departureAt: at(15, 0), status: 'DELAYED', vehicle: bus('GN-3305-23', 30, 'Toyota', 'Coaster'), _count: { bookings: 12, seats: 12 } }),
  trip('t6', { origin: 'Accra', destination: 'Tamale', departureAt: at(21, 0), status: 'SCHEDULED', vehicle: { make: 'MAN', model: 'Lion', licensePlate: 'AS-7714-24' }, _count: { bookings: 0 } }),
  trip('t7', { origin: 'Accra', destination: 'Tamale', departureAt: at(22, 0), status: 'REROUTED_BY_OPS', vehicle: bus('AS-0042-24', 50), _count: { bookings: 3, seats: 3 } }),
  trip('t8', { origin: 'Accra', destination: 'Tema', departureAt: at(5, 0), status: 'COMPLETED', vehicle: bus('GR-5511-22', 30), _count: { bookings: 30, seats: 30 } }),
];
const scene = q.get('scene') || 'mixed';
serve([{
  verb: 'GET', pattern: /\/api\/marketplace\/business\/trips/,
  answer: () => (scene === 'failed'
    ? { status: 500, body: { success: false, message: 'Internal error' } }
    : { status: 200, body: { success: true, trips: scene === 'empty' ? [] : TRIPS } }),
}]);

const auth = {
  user: { id: OWNER_ID, role: 'USER' },
  bizProfile: { id: 'biz-1', bizId: 'BIZ-1', userId: OWNER_ID, businessName: 'Kasapreko Coaches', category: 'TRANSIT', business_type: 'TRANSIT', businessType: 'TRANSIT', kybStatus: 'VERIFIED' },
  isAdmin: false, isAdminView: false, isOwner: true,
  isAuthenticated: true, authed: true, loading: false, token: 'harness',
};

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <MemoryRouter>
        <div style={{ maxWidth: 1180, margin: '0 auto', padding: '20px 20px 60px' }}>
          <TransitTrips />
        </div>
      </MemoryRouter>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
