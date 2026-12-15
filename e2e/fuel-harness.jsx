// e2e/fuel-harness.jsx
// =============================================================================
// The Forecourt card, for looking at: the REAL ForecourtCard given a feed in
// the shape the Fuel design note defines (AZM-Planning design-notes/
// 2026-12-13_fuel-vertical.md, parts 5 and 7). The server serves no pump or
// tank read yet, so this is made-up station data, not a server answer; the
// card with no feed (scene=none) is what the page shows today. Test
// infrastructure only: nothing here is imported by the app. Start the dev
// server with VITE_FUEL_3D=true.
//
//   /e2e/fuel-harness.html                  a station with two islands and three tanks
//   /e2e/fuel-harness.html?scene=none       the feed the page has today: not reported yet
//   /e2e/fuel-harness.html?scene=empty      a station with nothing set up
//   /e2e/fuel-harness.html?scene=failed     the read failed
//   /e2e/fuel-harness.html?view=3d          the saved choice is 3D
//   /e2e/fuel-harness.html?theme=dark
//   /e2e/fuel-harness.html?tier=full|lite|still
// =============================================================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import ForecourtCard from '../src/components/fuel3d/ForecourtCard.jsx';
import { pumpsFrom, tanksFrom } from '../src/components/fuel3d/fuelModel';

const q = new URLSearchParams(window.location.search);
document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');
if (q.get('tier')) window.localStorage.setItem('azaman_visual_tier_override', q.get('tier'));
const OWNER_ID = 20;
if (q.get('view')) window.localStorage.setItem(`azaman.fuel-view.${OWNER_ID}`, q.get('view'));

const now = Date.now();
const ago = (mins) => new Date(now - mins * 60000).toISOString();
const PUMPS = { pumps: [
  { pumpId: 'p1', number: 1, islandId: 'i1', state: 'DISPENSING', attendant: { name: 'Kofi Mensah' } },
  { pumpId: 'p2', number: 2, islandId: 'i1', state: 'IDLE', attendant: { name: 'Kofi Mensah' } },
  { pumpId: 'p3', number: 3, islandId: 'i1', state: 'WAITING', attendant: { name: 'Ama Boateng' } },
  { pumpId: 'p4', number: 4, islandId: 'i2', state: 'OFFLINE' },
  { pumpId: 'p5', number: 5, islandId: 'i2' },
  { pumpId: 'p6', number: 6, islandId: 'i2', state: 'ISSUE', attendant: { name: 'Yaw Owusu' } },
] };
const TANKS = { tanks: [
  { tankId: 't1', label: 'Tank 1', grade: 'Diesel', capacityL: 20000, lastDipL: 13500, lastDipAt: ago(14), estimatedNowL: null, reorderLevelL: 4000 },
  { tankId: 't2', label: 'Tank 2', grade: 'Petrol 95', capacityL: 20000, lastDipL: 5200, lastDipAt: ago(190), estimatedNowL: 3100, reorderLevelL: 4000 },
  { tankId: 't3', label: 'Tank 3', grade: 'Petrol 91', capacityL: 15000 },
] };

const scene = q.get('scene') || 'ready';
const feed = {
  ready: { status: 'ready', pumps: pumpsFrom(PUMPS), tanks: tanksFrom(TANKS, now), now },
  empty: { status: 'ready', pumps: pumpsFrom({ pumps: [] }), tanks: tanksFrom({ tanks: [] }, now) },
  failed: { status: 'failed', retry: () => window.location.reload() },
  none: undefined,
}[scene];

const auth = {
  user: { id: OWNER_ID, role: 'USER' },
  bizProfile: { id: 'biz-1', bizId: 'BIZ-1', userId: OWNER_ID, businessName: 'Osu Fuel Stop', category: 'FUEL', business_type: 'FUEL', businessType: 'FUEL', kybStatus: 'VERIFIED' },
  isAdmin: false, isAdminView: false, isOwner: true,
  isAuthenticated: true, authed: true, loading: false, token: 'harness',
};

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <MemoryRouter>
        <div style={{ maxWidth: 900, margin: '0 auto', padding: '20px 20px 60px' }}>
          <ForecourtCard feed={feed} />
        </div>
      </MemoryRouter>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
