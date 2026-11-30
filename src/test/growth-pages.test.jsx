// The growth and settings pages (Analytics, Campaigns, Showcase, Web ordering,
// Traffic, Settings and its tabs, Locations, Business groups, Messaging,
// Verification), each mounted for real with only `fetch` replaced by the
// stand-in servers in e2e/standin, which answer in the real routes' shapes and
// with the real routes' refusals.
//
// Per page: real data renders (a name, an amount in the right currency); a feed
// that fails shows a failure and never a zero; someone without the right is
// not asked for what they cannot read.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { setAccessToken } from '@/lib/apiCore';
import { ghs, usdc, num, plainError } from '@/lib/growthShared';
import { homeStandIn } from '../../e2e/standin/home';
import { growthStandIn } from '../../e2e/standin/growth';
import { serve } from '../../e2e/standin/serve';

import Analytics from '@/pages/Analytics';
import Marketing from '@/pages/Marketing';
import Showcase from '@/pages/Showcase';
import WebOrdering from '@/pages/marketing/WebOrdering';
import StorefrontAnalytics from '@/pages/StorefrontAnalytics';
import Settings from '@/pages/Settings';
import Locations from '@/pages/Locations';
import BusinessGroups from '@/pages/BusinessGroups';
import MessagingChannels from '@/pages/settings/MessagingChannels';
import KYB from '@/pages/KYB';
import DangerZone from '@/pages/settings/DangerZone';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));

let sent = [];
const lines = () => window.__harnessRequests || [];
/** Whether anything at this path (any verb, the query ignored) was asked. */
const asked = (path) => lines().some((l) => l.split(' ')[2]?.split('?')[0] === path);

function mount(Page, { as = 'owner', rights, fail, empty = false, extra = '', props = {} } = {}) {
  invalidatePermissionCache();
  const q = new URLSearchParams(extra);
  if (as !== 'owner') q.set('as', as);
  if (rights !== undefined) q.set('rights', rights);
  if (fail) q.set('fail', fail);
  if (empty) q.set('empty', '1');
  const home = homeStandIn(q);
  // The other areas' stand-ins are left out: this tests these pages against the
  // answers of their own routes (in the desk harness counter.js answers
  // GET /api/business/locations first, in a shape the server does not send).
  serve([...home.routes, ...growthStandIn(q, home.who).routes], { failing: home.failing });
  sent = [];
  const served = window.fetch;
  window.fetch = (input, init = {}) => {
    sent.push({ method: (init.method || 'GET').toUpperCase(), url: typeof input === 'string' ? input : input.url, headers: init.headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
    return served(input, init);
  };
  const auth = {
    user: { ...home.user, username: home.isOwner ? 'abby' : 'kofi' },
    bizProfile: { ...home.bizProfile, bizId: 'BIZ-1' },
    isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
    selectedBusinessId: home.isAdmin ? home.bizProfile.id : null, adminBusinesses: [], selectBusiness: () => {},
    refreshProfile: vi.fn(), isAuthenticated: true, authed: true, loading: false, logout: () => {},
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><Routes><Route path="*" element={<Page {...props} />} /></Routes></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const tile = (label) => screen.getAllByText(label).map((el) => el.closest('.i-stat')).find(Boolean);

beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(() => { cleanup(); });

describe('what the pages share', () => {
  it('writes money in the currency it came in, a missing figure as a dash', () => {
    expect(usdc(12.5)).toBe('$12.50');
    expect(ghs('1250')).toBe('GH₵ 1,250.00');
    expect(usdc(null)).toBe('—');
    expect(num('')).toBeNull();
  });
  it('never shows a database engine message to a person', () => {
    expect(plainError({ message: '\nInvalid `prisma.x.count()` invocation:' }, 'Not sent.')).toBe('Not sent.');
    expect(plainError({ message: 'Message required' }, 'x')).toBe('Message required');
  });
});

describe('Analytics', () => {
  it('shows the order figures in dollars and the quiet customers from the server, without a crash', async () => {
    mount(Analytics);
    await waitFor(() => expect(screen.getAllByTestId('churn-row').length).toBe(4));
    expect(screen.getAllByText(/high risk/).length).toBe(3);
    expect(within(tile('Revenue, 30 days')).getByText(/^\$[\d,]+\.\d\d$/)).toBeTruthy();
    expect(screen.getByText('Running low')).toBeTruthy();
    expect(screen.getByText('Goat meat')).toBeTruthy();
  });
  it('a failed order feed is a failure, never $0.00', async () => {
    mount(Analytics, { fail: 'orders' });
    await waitFor(() => expect(within(tile('Revenue, 30 days')).getByText('Could not be loaded just now.')).toBeTruthy());
    expect(screen.queryByText('$0.00')).toBeNull();
  });
  it('staff without an orders right are not asked for the order history; the figures come from the server totals', async () => {
    mount(Analytics, { as: 'staff', rights: 'analytics.view' });
    await waitFor(() => expect(screen.getByTestId('analytics-limited-notice')).toBeTruthy());
    await waitFor(() => expect(asked('/api/business-os/analytics/customer')).toBe(true));
    expect(asked('/api/business/orders')).toBe(false);
    expect(screen.getByTestId('analytics-unavailable-revenue')).toBeTruthy();
  });
  it('staff without analytics.view are not asked for the insights', async () => {
    mount(Analytics, { as: 'staff', rights: 'orders.view' });
    await waitFor(() => expect(asked('/api/business/orders')).toBe(true));
    expect(asked('/api/business-os/analytics/predictive')).toBe(false);
    expect(screen.getByTestId('forecast-no-right')).toBeTruthy();
  });
});

describe('Campaigns', () => {
  it('lists the promotions from { data } in their own words and amounts', async () => {
    mount(Marketing);
    await waitFor(() => expect(screen.getByTestId('promotions-table')).toBeTruthy());
    expect(screen.getByText('WEEKEND15')).toBeTruthy();
    expect(screen.getByText('15% off')).toBeTruthy();
    expect(screen.getByText('$5.00 off')).toBeTruthy();
    expect(within(tile('Followers')).getByText('214')).toBeTruthy();
  });
  it('a failed promotions feed is a failure, not "no promotions"', async () => {
    mount(Marketing, { fail: 'promotions' });
    await waitFor(() => expect(screen.getByTestId('promotions-failed')).toBeTruthy());
    expect(screen.queryByText('No promotions yet')).toBeNull();
  });
  it('sends a new promotion with full dates and the server\'s words for it', async () => {
    mount(Marketing);
    await waitFor(() => expect(screen.getByTestId('promotions-table')).toBeTruthy());
    fireEvent.click(screen.getByTestId('new-promotion'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Harmattan special' } });
    fireEvent.change(screen.getByLabelText('Percent off'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2026-12-31' } });
    fireEvent.click(screen.getByText('Create promotion'));
    await waitFor(() => expect(sent.some((s) => s.method === 'POST' && s.url.endsWith('/marketing/promotions'))).toBe(true));
    const body = sent.find((s) => s.method === 'POST' && s.url.endsWith('/marketing/promotions')).body;
    expect(body).toMatchObject({ name: 'Harmattan special', discountType: 'PERCENT', discountValue: 12, scope: 'ORDER' });
    expect(body.startDate).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(lines()).toContain(`200 POST /api/business-os/marketing/promotions`);
  });
  it('the ads come from /api/ad-posts, and past broadcasts say they are not available', async () => {
    mount(Marketing);
    await waitFor(() => expect(screen.getByTestId('promotions-table')).toBeTruthy());
    fireEvent.click(screen.getByRole('tab', { name: 'Ads' }));
    await waitFor(() => expect(screen.getByText('Jollof and chicken, GH₵ 60 until 3pm')).toBeTruthy());
    expect(asked('/api/business/ads')).toBe(false);
    fireEvent.click(screen.getByRole('tab', { name: 'Broadcasts' }));
    await waitFor(() => expect(screen.getByTestId('broadcasts-failed').textContent).toMatch(/not available yet/));
    expect(screen.queryByText(/Weekend Special Announcement/)).toBeNull();
  });
  it('staff without a marketing right are not asked for anything', async () => {
    mount(Marketing, { as: 'staff', rights: 'orders.view' });
    await waitFor(() => expect(screen.getByTestId('campaigns-no-right')).toBeTruthy());
    expect(asked('/api/business-os/marketing/promotions')).toBe(false);
    expect(asked('/api/business-os/marketing/followers')).toBe(false);
  });
});

describe('Showcase', () => {
  it('lists the saved slides and shows the first in the preview', async () => {
    mount(Showcase);
    await waitFor(() => expect(screen.getByText('Slide 8')).toBeTruthy());
    expect(screen.getAllByAltText('The dining room').length).toBeGreaterThan(0);
    expect(screen.getByText('Publish Version')).toBeTruthy();
  });
  it('a failed showcase is a failure, not an empty slideshow', async () => {
    mount(Showcase, { fail: 'showcase' });
    await waitFor(() => expect(screen.getByTestId('showcase-failed')).toBeTruthy());
    expect(screen.queryByText('Your slideshow is empty')).toBeNull();
  });
  it('marketing.view alone reads the slides with no way to change them or open the versions', async () => {
    mount(Showcase, { as: 'staff', rights: 'marketing.view' });
    await waitFor(() => expect(screen.getByText('Slide 1')).toBeTruthy());
    expect(screen.queryByText('Publish Version')).toBeNull();
    expect(screen.queryByText('Version History')).toBeNull();
  });
});

describe('Web ordering', () => {
  it('makes a QR code for each table the server lists', async () => {
    mount(WebOrdering);
    fireEvent.click(screen.getByRole('tab', { name: 'QR codes' }));
    await waitFor(() => expect(screen.getByText('VIP Room')).toBeTruthy());
    expect(screen.getByText('Table 1')).toBeTruthy();
    expect(screen.queryByText('Table Table 1')).toBeNull();
  });
  it('a hotel gets one per room, read from { rooms }', async () => {
    mount(WebOrdering, { extra: 'type=HOTEL' });
    fireEvent.click(screen.getByRole('tab', { name: 'QR codes' }));
    await waitFor(() => expect(screen.getByText('Room 101')).toBeTruthy());
  });
  it('staff without the tables right are not asked for them, and are told why', async () => {
    mount(WebOrdering, { as: 'staff', rights: 'marketing.view' });
    fireEvent.click(screen.getByRole('tab', { name: 'QR codes' }));
    await waitFor(() => expect(screen.getByTestId('qr-no-right')).toBeTruthy());
    expect(asked('/api/business-os/restaurant/tables')).toBe(false);
  });
});

describe('Traffic', () => {
  it('says it is not available yet while the server cannot find the business (it answers 400 to everyone)', async () => {
    mount(StorefrontAnalytics);
    await waitFor(() => expect(screen.getByTestId('traffic-failed').textContent).toMatch(/not available yet/));
    expect(screen.queryByText('No traffic yet')).toBeNull();
  });
  it('shows the figures the server would send, with orders from orderStats', async () => {
    mount(StorefrontAnalytics, { extra: 'ideal=1' });
    await waitFor(() => expect(tile('Orders placed')).toBeTruthy());
    await waitFor(() => expect(within(tile('Orders placed')).getByText('42')).toBeTruthy());
  });
  it('staff without storefront.manage are not asked', async () => {
    mount(StorefrontAnalytics, { as: 'staff', rights: 'marketing.view' });
    await waitFor(() => expect(screen.getByTestId('traffic-no-right')).toBeTruthy());
    expect(asked('/api/storefront/me/analytics')).toBe(false);
  });
});

describe('Settings', () => {
  it('draws its tabs and the profile, and sends no businessMeta', async () => {
    mount(Settings);
    expect(screen.getByRole('tab', { name: /Team access/ })).toBeTruthy();
    expect(screen.getByDisplayValue('Chef Abby Kitchen')).toBeTruthy();
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(sent.some((s) => s.method === 'PATCH' && s.url.endsWith('/api/business/profile'))).toBe(true));
    expect(sent.find((s) => s.method === 'PATCH').body.businessMeta).toBeUndefined();
  });
  it('the team tab reads names from each row\'s user', async () => {
    mount(Settings);
    fireEvent.click(screen.getByRole('tab', { name: /Team access/ }));
    await waitFor(() => expect(screen.getByText('ama.owusu')).toBeTruthy());
    expect(screen.getAllByText('No longer on the team').length).toBeGreaterThan(0);
  });
  it('staff without employees.view are not asked for the team; a failed activity log is a failure', async () => {
    mount(Settings, { as: 'staff', rights: 'audit.view', fail: 'audit' });
    fireEvent.click(screen.getByRole('tab', { name: /Team access/ }));
    await waitFor(() => expect(screen.getByTestId('team-no-right')).toBeTruthy());
    expect(asked('/api/business-os/employees')).toBe(false);
    fireEvent.click(screen.getByRole('tab', { name: /Activity log/ }));
    await waitFor(() => expect(screen.getByTestId('activity-failed')).toBeTruthy());
    expect(screen.queryByText('No activity found')).toBeNull();
  });
  it('the export is fetched with the session token, not "Bearer null"', async () => {
    setAccessToken('session-token');
    URL.createObjectURL = vi.fn(() => 'blob:export');
    URL.revokeObjectURL = vi.fn();
    mount(DangerZone);
    fireEvent.click(screen.getByText('Export data'));
    await waitFor(() => expect(sent.some((s) => s.url.endsWith('/api/business-os/export'))).toBe(true));
    expect(sent.find((s) => s.url.endsWith('/api/business-os/export')).headers.Authorization).toBe('Bearer session-token');
    setAccessToken(null);
  });
});

describe('Locations', () => {
  it('lists the branches with their labels and tables', async () => {
    mount(Locations);
    await waitFor(() => expect(screen.getByText('Osu Branch')).toBeTruthy());
    expect(screen.getByText('11 tables')).toBeTruthy();
    expect(screen.getByText('Deactivated')).toBeTruthy();
  });
  it('a failed list is a failure, not "no locations"', async () => {
    mount(Locations, { fail: 'locations' });
    await waitFor(() => expect(screen.getByTestId('locations-failed')).toBeTruthy());
    expect(screen.queryByText('No locations yet')).toBeNull();
  });
  it('staff without a location right are not asked', async () => {
    mount(Locations, { as: 'staff', rights: 'orders.view' });
    await waitFor(() => expect(screen.getByTestId('locations-no-right')).toBeTruthy());
    expect(asked('/api/business/locations')).toBe(false);
  });
});

describe('Business groups', () => {
  it('shows the owner\'s businesses and their volume in dollars', async () => {
    mount(BusinessGroups);
    await waitFor(() => expect(screen.getByText("Abby's Guest House")).toBeTruthy());
    expect(within(tile('Volume')).getByText('$68,781')).toBeTruthy();
  });
  it('a failure is a failure, and staff are told the figures are for businesses they own', async () => {
    mount(BusinessGroups, { fail: 'groups' });
    await waitFor(() => expect(screen.getByTestId('groups-failed')).toBeTruthy());
    cleanup();
    mount(BusinessGroups, { as: 'staff' });
    await waitFor(() => expect(screen.getByText('You do not own a business yet')).toBeTruthy());
  });
});

describe('Messaging', () => {
  it('shows the connection and connects SMS with a real POST and body', async () => {
    mount(MessagingChannels);
    await waitFor(() => expect(screen.getAllByText('Connected').length).toBe(1));
    expect(within(tile('WhatsApp')).getByText('GH₵ 13.30')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Sender name'), { target: { value: 'ChefAbby' } });
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'k-123' } });
    fireEvent.click(screen.getAllByText('Connect')[0]);
    await waitFor(() => expect(sent.some((s) => s.method === 'POST' && s.url.endsWith('/messaging-config/sms'))).toBe(true));
    expect(sent.find((s) => s.url.endsWith('/messaging-config/sms')).body).toMatchObject({ action: 'connect', senderId: 'ChefAbby', apiKey: 'k-123' });
    expect(lines().some((l) => l.startsWith('404 GET /api/business-os/messaging-config/'))).toBe(false);
  });
  it('a failed cost feed is a failure, not GH₵ 0.00', async () => {
    mount(MessagingChannels, { fail: 'msg-stats' });
    await waitFor(() => expect(screen.getByTestId('messaging-stats-failed')).toBeTruthy());
    expect(screen.queryByText('GH₵ 0.00')).toBeNull();
  });
});

describe('Verification', () => {
  it('shows the status and a rejection reason from the server', async () => {
    mount(KYB, { extra: 'kyb=REJECTED' });
    await waitFor(() => expect(screen.getByText('Rejected')).toBeTruthy());
    fireEvent.click(screen.getByText("Director's ID, front"));
    expect(screen.getByText(/cut off at the edge/)).toBeTruthy();
  });
  it('staff are not asked for it (the server answers only the owner)', async () => {
    mount(KYB, { as: 'staff' });
    expect(screen.getByTestId('kyb-owner-only')).toBeTruthy();
    expect(asked('/api/business/kyb/status')).toBe(false);
  });
});
