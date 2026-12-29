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

import { CediRateProvider } from '@/lib/CediRate';
import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { setAccessToken } from '@/lib/apiCore';
import * as shared from '@/lib/growthShared';

const { ghs, num, plainError } = shared;
import { homeStandIn } from '../../e2e/standin/home';
import { growthStandIn } from '../../e2e/standin/growth';
import { serve } from '../../e2e/standin/serve';

import Analytics, { workOut } from '@/pages/Analytics';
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
import { pressInMenu } from './rowMenu';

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
  const tree = (value) => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={value}>
        <LazyMotion features={domAnimation}>
          <CediRateProvider rate={12.5}>
            <MemoryRouter><Routes><Route path="*" element={<Page {...props} />} /></Routes></MemoryRouter>
          </CediRateProvider>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree(auth));
  let current = auth;
  // Hands the page a new auth value, as AuthProvider does after a re-read.
  view.rerenderAuth = (change) => { current = change(current); view.rerender(tree(current)); };
  return view;
}

const tile = (label) => screen.getAllByText(label).map((el) => el.closest('.i-stat')).find(Boolean);

beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(() => { cleanup(); });

describe('what the pages share', () => {
  it('writes money in cedis only, a missing figure as a dash', () => {
    expect(ghs('1250')).toBe('GH₵ 1,250.00');
    expect(ghs(null)).toBe('—');
    expect(shared.usdc).toBeUndefined(); // no dollar formatter left to reach for
    expect(num('')).toBeNull();
  });
  it('never shows a database engine message to a person', () => {
    expect(plainError({ message: '\nInvalid `prisma.x.count()` invocation:' }, 'Not sent.')).toBe('Not sent.');
    expect(plainError({ message: 'Message required' }, 'x')).toBe('Message required');
  });
});

describe('Analytics', () => {
  it('shows the order figures in cedis and the quiet customers from the server, without a crash', async () => {
    mount(Analytics);
    await waitFor(() => expect(screen.getAllByTestId('churn-row').length).toBe(4));
    expect(screen.getAllByText(/High risk/).length).toBe(3);
    expect(within(tile('Revenue, 30 days')).getByText(/^(≈ )?GH₵ [\d,]+\.\d\d$/)).toBeTruthy();
    expect(tile('Revenue, 30 days').textContent).not.toMatch(/USDC|\$/);
    expect(screen.getByText('Running low')).toBeTruthy();
    expect(screen.getByText('Goat meat')).toBeTruthy();
  });
  it('a failed order feed is a failure, never 0', async () => {
    mount(Analytics, { fail: 'orders' });
    await waitFor(() => expect(within(tile('Revenue, 30 days')).getByText('Could not be loaded just now.')).toBeTruthy());
    expect(screen.queryByText('GH₵ 0.00')).toBeNull();
  });
  it('staff without an orders right are not asked for the order history; the figures come from the server totals', async () => {
    mount(Analytics, { as: 'staff', rights: 'analytics.view' });
    await waitFor(() => expect(screen.getByTestId('analytics-limited-notice')).toBeTruthy());
    await waitFor(() => expect(asked('/api/business-os/analytics/customer')).toBe(true));
    expect(asked('/api/business/orders')).toBe(false);
    expect(screen.getByTestId('analytics-unavailable-revenue')).toBeTruthy();
  });
  it('staff without an orders right are shown no revenue made from totals that count cancelled and refunded orders', async () => {
    mount(Analytics, { as: 'staff', rights: 'analytics.view' });
    await waitFor(() => expect(screen.getByTestId('analytics-revenue').getAttribute('data-state')).toBe('ready'));
    expect(within(screen.getByTestId('analytics-revenue')).getByText('Not available')).toBeTruthy();
    expect(within(screen.getByTestId('analytics-revenue')).queryByText(/^\$|GH₵/)).toBeNull();
  });
  it('against a server that counts paid orders per currency, staff without an orders right see its revenue', async () => {
    mount(Analytics, { as: 'staff', rights: 'analytics.view', extra: 'fixed=analytics-paid' });
    await waitFor(() => expect(screen.getByTestId('analytics-revenue').getAttribute('data-state')).toBe('ready'));
    expect(within(screen.getByTestId('analytics-revenue')).getByText(/^≈ GH₵ [\d,]+\.\d\d$/)).toBeTruthy();
    expect(within(screen.getByTestId('analytics-revenue')).queryByText('Not available')).toBeNull();
    expect(within(tile('Orders, 30 days')).getByText('Paid, delivered or completed')).toBeTruthy();
    // Paid totals are never described as counting every status, or cancelled and refunded orders.
    expect(screen.queryByText(/Every status|cancelled and refunded/)).toBeNull();
    expect(asked('/api/business/orders')).toBe(false);
  });
  it('averages each currency over its own completed orders, and counts no cancelled or refunded order as revenue', () => {
    const now = new Date().toISOString();
    const out = workOut({ orders: [
      { status: 'COMPLETED', currency: 'USDC', amountUsdc: 10, createdAt: now },
      { status: 'COMPLETED', currency: null, amountUsdc: 20, createdAt: now },
      { status: 'COMPLETED', currency: 'GHS', amountUsdc: null, amountGhs: 100, createdAt: now },
      { status: 'CANCELLED', currency: 'USDC', amountUsdc: 500, createdAt: now },
      { status: 'REFUNDED', currency: 'USDC', amountUsdc: 700, createdAt: now },
    ] });
    expect(out.usdc30).toBe(30);
    expect(out.ghs30).toBe(100);
    const month = out.compare.thisMonth;
    expect(month).toMatchObject({ n: 3, usdcN: 2, ghsN: 1, usdc: 30, ghs: 100 });
    // The USDC average is over the two USDC orders: $15, not $10.
    expect(month.usdc / month.usdcN).toBe(15);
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
    // A flat discount is kept in USDC; it is shown in cedis at the rate (12.5).
    expect(screen.getByText('≈ GH₵ 62.50 off')).toBeTruthy();
    expect(within(tile('Followers')).getByText('214')).toBeTruthy();
  });
  it('offers only what works on a cedi order, and says which older offers do not', async () => {
    mount(Marketing);
    const table = await screen.findByTestId('promotions-table');
    // FIRSTBITE is a fixed amount off, LUNCH10 has a minimum spend: the server leaves both off cedi orders.
    expect(within(table).getAllByText('Not used at checkout')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('new-promotion'));
    const form = within(await screen.findByRole('dialog'));
    const options = (label) => within(form.getByLabelText(label)).getAllByRole('option').map((o) => o.textContent);
    expect(options('Kind of offer')).toEqual(['Percent off', 'Cedis off', 'Buy some, get some free']);
    expect(options('Applies to')).toEqual(['The whole order', "A customer's first order"]);
    expect(screen.getByRole('dialog').textContent).not.toMatch(/USDC|\$/);
  });
  it('editing an older fixed offer keeps the offer and sends only the rest', async () => {
    mount(Marketing);
    await pressInMenu('FIRSTBITE', 'Edit');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('promo-left-off').textContent).toMatch(/≈ GH₵ 62\.50 off.*no customer gets it/);
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Welcome' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent.some((r) => r.method === 'PATCH')).toBe(true));
    const { body } = sent.find((r) => r.method === 'PATCH');
    expect(body.name).toBe('Welcome');
    for (const field of ['discountType', 'discountValue', 'scope', 'minSpendUsdc']) expect(body).not.toHaveProperty(field);
  });
  it('sets an automatic percentage for a minimum number of items in a retail cart', async () => {
    mount(Marketing, { extra: 'type=RETAIL' });
    await screen.findByTestId('promotions-table');
    fireEvent.click(screen.getByTestId('new-promotion'));
    const form = within(await screen.findByRole('dialog'));
    fireEvent.click(form.getByRole('switch', { name: 'Quantity discount' }));
    expect(form.queryByLabelText('Code')).toBeNull();
    const type = (label, value) => fireEvent.change(form.getByLabelText(label), { target: { value } });
    type('Name', 'Stock up');
    type('Minimum items', '3');
    type('Percent off', '10');
    type('Starts', '2026-12-01');
    type('Ends', '2027-12-31');
    fireEvent.click(form.getByText('Create promotion'));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST')?.body).toMatchObject({
      code: null, scope: 'MIN_QUANTITY', buyQuantity: 3, getQuantity: null,
      discountType: 'PERCENT', discountValue: 10, minSpendGhs: null,
    }));
    expect(await screen.findByText('Carts with 3 or more items')).toBeTruthy();
  });
  it('makes an offer in cedis, with a smallest order, and lists it in those words', async () => {
    mount(Marketing);
    await screen.findByTestId('promotions-table');
    fireEvent.click(screen.getByTestId('new-promotion'));
    const form = within(await screen.findByRole('dialog'));
    const type = (label, value) => fireEvent.change(form.getByLabelText(label), { target: { value } });
    type('Name', 'Twenty off');
    type('Kind of offer', 'FLAT');
    type('Starts', '2026-12-01');
    type('Ends', '2027-12-31');
    type('Cedis off', '20.555');
    fireEvent.click(form.getByText('Create promotion'));
    expect(sent.some((r) => r.method === 'POST')).toBe(false);
    type('Cedis off', '20.50');
    type('Only for orders of at least', '100');
    fireEvent.click(form.getByText('Create promotion'));
    await waitFor(() => expect(sent.some((r) => r.method === 'POST')).toBe(true));
    const { body } = sent.find((r) => r.method === 'POST');
    // Exact cedis as text; no USDC figure of the portal's own.
    expect(body).toMatchObject({ discountType: 'FLAT', amountOffGhs: '20.50', minSpendGhs: '100', scope: 'ORDER' });
    expect(body).not.toHaveProperty('discountValue');
    const row = (await screen.findByText('Twenty off')).closest('tr');
    expect(within(row).getByText('GH₵ 20.50 off')).toBeTruthy();
    expect(within(row).getByText('Orders of GH₵ 100.00 or more')).toBeTruthy();
    expect(within(row).getByText('Live')).toBeTruthy();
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
  it('previews the actual story picture and caption and posts the same picture', async () => {
    const view = mount(Marketing);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ads' }));
    const logoUrl = 'https://pictures.example/mark.png';
    view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile, logoUrl } }));
    expect(screen.getByAltText('Story picture').getAttribute('src')).toBe(logoUrl);
    const title = screen.getByLabelText('Title');
    fireEvent.change(title, { target: { value: '  Lunch set ' } });
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'Rice and fish' } });
    fireEvent.change(screen.getByLabelText('Button label'), { target: { value: 'See menu' } });
    expect(screen.getByText('Lunch set \u2014 Rice and fish | See menu')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Post the ad' }));
    await waitFor(() => expect(title.value).toBe(''));
    expect(sent.find((r) => r.method === 'POST' && r.url.endsWith('/ad-posts')).body).toMatchObject({
      title: 'Lunch set', bodyText: 'Rice and fish', mediaUrl: logoUrl, ctaLabel: 'See menu',
    });
  });

  it('keeps the ad draft when a successful response cannot confirm a linked story', async () => {
    const view = mount(Marketing);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ads' }));
    view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile, logoUrl: 'https://images.example/logo.png' } }));
    const serveRequest = window.fetch;
    window.fetch = async (url, init) => {
      const response = await serveRequest(url, init);
      if (init?.method === 'POST' && String(url).endsWith('/ad-posts')) {
        return Response.json({ ...await response.json(), storyId: null }, { status: 201 });
      }
      return response;
    };
    const title = screen.getByLabelText('Title');
    fireEvent.change(title, { target: { value: 'New menu' } });
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'See the specials' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post the ad' }));
    expect(await screen.findByText(/Posting could not be confirmed/)).toBeTruthy();
    expect(title.value).toBe('New menu');
  });

  it('needs a picture and clears the draft when the merchant changes', async () => {
    const view = mount(Marketing);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ads' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Private draft' } });
    for (const logoUrl of [null, 'http://example.com/a.jpg', 'https://name@example.com/a.jpg']) {
      view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile, logoUrl } }));
      expect(screen.getByRole('button', { name: 'Post the ad' }).disabled).toBe(true);
      expect(screen.queryByAltText('Story picture')).toBeNull();
    }
    view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile, id: 'another-store' } }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Ads' }));
    expect(screen.getByLabelText('Title').value).toBe('');
  });

  it('the ads come from /api/ad-posts, and the news that went out is listed', async () => {
    mount(Marketing);
    await waitFor(() => expect(screen.getByTestId('promotions-table')).toBeTruthy());
    fireEvent.click(screen.getByRole('tab', { name: 'Ads' }));
    await waitFor(() => expect(screen.getByText('Jollof and chicken, GH₵ 60 until 3pm')).toBeTruthy());
    expect(asked('/api/business/ads')).toBe(false);
    fireEvent.click(screen.getByRole('tab', { name: 'News' }));
    expect(await screen.findByText('Weekend feast')).toBeTruthy();
    expect(screen.getByText(/2 of 3 left this week/)).toBeTruthy();
    expect(screen.queryByText(/Weekend Special Announcement/)).toBeNull();
  });
  it('news is seen first, then sent once to those who want it', async () => {
    mount(Marketing);
    fireEvent.click(await screen.findByRole('tab', { name: 'News' }));
    await screen.findByText('Weekend feast');
    const posts = () => sent.filter((s) => s.method === 'POST' && s.url.includes('/marketing/broadcast'));
    const before = posts().length;
    fireEvent.change(screen.getByLabelText('What is new?'), { target: { value: ' Open until ten ' } });
    fireEvent.click(screen.getByRole('button', { name: 'See it and send' }));
    expect((await screen.findByTestId('news-preview')).textContent).toBe('News from Chef Abby KitchenOpen until ten');
    expect(screen.getByText(/It goes to 201 people now/)).toBeTruthy();
    expect(posts().length).toBe(before);
    fireEvent.click(screen.getByRole('button', { name: 'Send it now' }));
    await waitFor(() => expect(posts().length).toBe(before + 1));
    expect(posts().at(-1).body).toEqual({ message: 'Open until ten' });
    expect(await screen.findByText(/1 of 3 left this week/)).toBeTruthy();
  });
  it('only the owner is offered "Remove" on an ad (the server removes ads for the owner only)', async () => {
    mount(Marketing);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ads' }));
    await waitFor(() => expect(screen.getByText('Jollof and chicken, GH₵ 60 until 3pm')).toBeTruthy());
    expect(screen.getAllByRole('button', { name: 'Remove' }).length).toBeGreaterThan(0);
    cleanup();
    mount(Marketing, { as: 'staff', rights: 'marketing.view,marketing.publish' });
    fireEvent.click(await screen.findByRole('tab', { name: 'Ads' }));
    await waitFor(() => expect(screen.getByText('Jollof and chicken, GH₵ 60 until 3pm')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });
  it('opens Ads for a publisher without requesting private lists', async () => {
    mount(Marketing, { as: 'staff', rights: 'marketing.publish' });
    expect(await screen.findByRole('button', { name: 'Post the ad' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Promotions' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Brand colour' })).toBeNull();
    expect(screen.queryByTestId('followers-stat')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'News' })).toBeNull();
    expect(screen.queryByTestId('new-promotion')).toBeNull();
    expect(asked('/api/business-os/marketing/promotions')).toBe(false);
    expect(asked('/api/business-os/marketing/followers')).toBe(false);
    expect(asked('/api/business-os/marketing/broadcast/history')).toBe(false);
  });
  it('lands somebody who may only send news on it', async () => {
    mount(Marketing, { as: 'staff', rights: 'followers.broadcast' });
    expect(await screen.findByText('News to your followers')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Promotions' })).toBeNull();
    expect(screen.queryByTestId('new-promotion')).toBeNull();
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
    expect(screen.getByText('Publish a version')).toBeTruthy();
  });
  it('a failed showcase is a failure, not an empty slideshow', async () => {
    mount(Showcase, { fail: 'showcase' });
    await waitFor(() => expect(screen.getByTestId('showcase-failed')).toBeTruthy());
    expect(screen.queryByText('Your slideshow is empty')).toBeNull();
  });
  it('marketing.view alone reads the slides with no way to change them or open the versions', async () => {
    mount(Showcase, { as: 'staff', rights: 'marketing.view' });
    await waitFor(() => expect(screen.getByText('Slide 1')).toBeTruthy());
    expect(screen.queryByText('Publish a version')).toBeNull();
    expect(screen.queryByText('See version history')).toBeNull();
  });
});

describe('Web ordering', () => {
  it('shares the store on our own domain', async () => {
    mount(WebOrdering);
    await waitFor(() => expect(screen.getByText(/^https:\/\/azaman\.tech\/business\/BIZ-[A-Za-z0-9_-]+$/)).toBeTruthy());
  });
  it('a restaurant prints its store code here and is sent to Table codes for the tables', async () => {
    mount(WebOrdering);
    fireEvent.click(screen.getByRole('tab', { name: 'QR codes' }));
    await waitFor(() => expect(screen.getByText('Your store')).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Print the table codes' }).getAttribute('href')).toBe('/restaurant-table-codes');
    expect(asked('/api/business-os/restaurant/tables')).toBe(false);
  });
  it('a hotel gets one per room, read from { rooms }', async () => {
    mount(WebOrdering, { extra: 'type=HOTEL' });
    fireEvent.click(screen.getByRole('tab', { name: 'QR codes' }));
    await waitFor(() => expect(screen.getByText('Room 101')).toBeTruthy());
  });
  it('staff without the rooms right are not asked for them, and are told why', async () => {
    mount(WebOrdering, { as: 'staff', rights: 'marketing.view', extra: 'type=HOTEL' });
    fireEvent.click(screen.getByRole('tab', { name: 'QR codes' }));
    await waitFor(() => expect(screen.getByTestId('qr-no-right')).toBeTruthy());
    expect(asked('/api/business-os/hotel/rooms')).toBe(false);
  });
});

describe('Traffic', () => {
  it('clears the old report on a workplace switch and reads the new business', async () => {
    const view = mount(StorefrontAnalytics, { extra: 'ideal=1' });
    await waitFor(() => expect(within(tile('Orders placed')).getByText('42')).toBeTruthy());
    const reads = () => sent.filter(r => r.url.includes('/storefront/me/analytics'));
    let first;
    view.rerenderAuth(a => {
      first = a.bizProfile.id;
      return { ...a, bizProfile: { ...a.bizProfile, id: 'another-shop' } };
    });
    expect(screen.queryByText('42')).toBeNull();
    await waitFor(() => expect(reads().map(r => new Headers(r.headers).get('x-azaman-business')))
      .toEqual([first, 'another-shop']));
  });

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
  it('keeps what the person typed when the profile is re-read, and refills only for another business', () => {
    const view = mount(Settings);
    fireEvent.change(screen.getByDisplayValue('Chef Abby Kitchen'), { target: { value: 'Chef Abby Grill' } });
    // A re-read with nothing new, then one where something else changed.
    view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile } }));
    expect(screen.getByDisplayValue('Chef Abby Grill')).toBeTruthy();
    view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile, description: 'Changed on another device' } }));
    expect(screen.getByDisplayValue('Chef Abby Grill')).toBeTruthy();
    // Another business: the form is that business's.
    view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile, id: 'another-biz', businessName: 'Other Shop' } }));
    expect(screen.getByDisplayValue('Other Shop')).toBeTruthy();
  });
  it('an untouched form follows the re-read profile', () => {
    const view = mount(Settings);
    view.rerenderAuth((a) => ({ ...a, bizProfile: { ...a.bizProfile, businessName: 'Renamed Elsewhere' } }));
    expect(screen.getByDisplayValue('Renamed Elsewhere')).toBeTruthy();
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
  it('the public page preview links the website only when it is an http(s) address', async () => {
    mount(Settings, { extra: 'website=unsafe' });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(screen.getByText(/Home-style Ghanaian cooking/)).toBeTruthy());
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.queryByText('javascript:alert(document.cookie)')).toBeNull();
    cleanup();
    mount(Settings);
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(document.querySelector('a[href="https://chefabby.example/"]')).toBeTruthy());
  });
  describe('the public page preview shows the business socially, never its trade volume', () => {
    const social = (label) => within(screen.getByTestId(`social-${label}`));
    const open = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
      await waitFor(() => expect(screen.getByTestId('profile-social')).toBeTruthy());
    };
    it('shows rating, followers, Seal, member since and completed orders from the server, and no volume', async () => {
      mount(Settings);
      await open();
      expect(social('Rating').getByText('4.6')).toBeTruthy();
      expect(social('Rating').getByText('58 reviews')).toBeTruthy();
      await waitFor(() => expect(social('Followers').getByText('214')).toBeTruthy());
      expect(social('Followers').getByText('27 new this month')).toBeTruthy();
      expect(social('Seal').getByText('Verified')).toBeTruthy();
      expect(social('Member since').getByText(/^[A-Z][a-z]{2} \d{4}$/)).toBeTruthy();
      expect(social('Completed orders').getByText('371')).toBeTruthy();
      const text = screen.getByTestId('profile-social').textContent;
      expect(text).not.toMatch(/Volume|38,?210|USDC|GH₵|\$/);
      expect(screen.queryByText('Volume')).toBeNull();
    });
    it('the open-or-closed tile comes from the public hours, and is Open or Closed, not a dash', async () => {
      mount(Settings);
      await open();
      await waitFor(() => expect(['Open', 'Closed']).toContain(social('Right now').getByText(/^(Open|Closed)$/).textContent));
      expect(asked('/api/business/BIZ-1/locations')).toBe(true);
    });
    it('a business with no reviews and no followers shows dashes, not zeros', async () => {
      mount(Settings, { empty: true });
      await open();
      expect(social('Rating').getByText('—')).toBeTruthy();
      expect(social('Rating').getByText('No reviews yet')).toBeTruthy();
      await waitFor(() => expect(asked('/api/business-os/marketing/followers')).toBe(true));
      expect(social('Right now').getByText('—')).toBeTruthy();
      expect(screen.getByTestId('profile-social').textContent).not.toMatch(/4\.6|0\.0/);
    });
    it('staff who may not read followers are not asked, and see a dash', async () => {
      mount(Settings, { as: 'staff', rights: 'audit.view' });
      await open();
      expect(social('Followers').getByText('—')).toBeTruthy();
      expect(asked('/api/business-os/marketing/followers')).toBe(false);
    });
    it('a failed follower count is a dash, never 0', async () => {
      mount(Settings, { fail: 'followers' });
      await open();
      await waitFor(() => expect(asked('/api/business-os/marketing/followers')).toBe(true));
      expect(social('Followers').getByText('—')).toBeTruthy();
      expect(social('Followers').queryByText('0')).toBeNull();
    });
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
  it('shows a station pin and special hours without asking for restaurant tables', async () => {
    mount(Locations, { extra: 'type=FUEL' });
    const pin = await screen.findByRole('link', { name: /Check Osu Branch in Google Maps/ });
    expect(pin).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=5.556,-0.1769');
    expect(screen.getByText('Fuel stations')).toBeTruthy();
    expect(screen.queryByText('Tables and holidays')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', {name:'Holiday hours'})[0]);
    await screen.findByText('Holiday and special hours');
    expect(screen.queryByText('Add a table')).toBeNull();
    expect(lines().some((l) => l.includes('/tables'))).toBe(false);
  });
  it('lists the branches with their labels and tables', async () => {
    mount(Locations);
    await waitFor(() => expect(screen.getByText('Osu Branch')).toBeTruthy());
    expect(screen.getByText('11 tables')).toBeTruthy();
    expect(screen.getByText('Deactivated')).toBeTruthy();
  });
  const fillBasics = async () => {
    await waitFor(() => expect(screen.getByText('Osu Branch')).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button', { name: /Add location/ })[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Branch name'), { target: { value: 'Online Store' } });
    fireEvent.change(within(dialog).getByLabelText('Address'), { target: { value: 'Delivers across Accra' } });
    return dialog;
  };
  const posted = () => sent.filter((s) => s.method === 'POST' && s.url.endsWith('/api/business/locations'));
  it('adds an online-only location with no coordinates, sending none (not 0), and says it is not on the map', async () => {
    mount(Locations);
    const dialog = await fillBasics();
    expect(within(dialog).getByLabelText('Latitude (optional)')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add location' }));
    await waitFor(() => expect(posted().length).toBe(1));
    expect('latitude' in posted()[0].body).toBe(false);
    expect('longitude' in posted()[0].body).toBe(false);
    expect(posted()[0].body.operatingHours).toBeNull(); // nobody said any hours
    await waitFor(() => expect(screen.getByText('Not on the map')).toBeTruthy());
    expect(screen.getAllByText('Not on the map').length).toBe(1); // the branches with a point carry no tag
    // Opening it to edit shows empty coordinate fields, never 0, ready to be filled.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    let card = screen.getByText('Online Store');
    while (card.parentElement && within(card).queryAllByRole('button', { name: /Edit/ }).length === 0) card = card.parentElement;
    fireEvent.click(within(card).getByRole('button', { name: /Edit/ }));
    const edit = await screen.findByRole('dialog');
    const lat = within(edit).getByLabelText('Latitude (optional)');
    expect(lat.value).toBe('');
    expect(lat.disabled).toBe(false);
    expect(within(edit).getByLabelText('Longitude (optional)').value).toBe('');
  });
  const openToEdit = async (name) => {
    await waitFor(() => expect(screen.getByText(name)).toBeTruthy());
    let card = screen.getByText(name);
    while (card.parentElement && within(card).queryAllByRole('button', { name: /Edit/ }).length === 0) card = card.parentElement;
    fireEvent.click(within(card).getByRole('button', { name: /Edit/ }));
    return screen.findByRole('dialog');
  };
  const patched = () => sent.filter((s) => s.method === 'PATCH' && s.url.includes('/api/business/locations/'));
  const save = (dialog) => fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
  it('correcting a phone number sends neither hours nor a point nobody touched', async () => {
    mount(Locations);
    const dialog = await openToEdit('Airport City kiosk'); // it has no hours yet
    expect(within(dialog).getByLabelText('Monday hours').value).toBe('unsaid');
    fireEvent.change(within(dialog).getByLabelText('Phone (optional)'), { target: { value: '+233302555011' } });
    save(dialog);
    await waitFor(() => expect(patched().length).toBe(1));
    expect(patched()[0].body.phoneNumber).toBe('+233302555011');
    for (const key of ['operatingHours', 'latitude', 'longitude']) expect(key in patched()[0].body).toBe(false);
  });
  it('moves the pin of a branch with one paste, and takes it away when both are empty', async () => {
    mount(Locations);
    let dialog = await openToEdit('Osu Branch');
    fireEvent.change(within(dialog).getByLabelText('Latitude (optional)'), { target: { value: '5.5571, -0.1802' } });
    expect(within(dialog).getByLabelText('Longitude (optional)').value).toBe('-0.1802');
    save(dialog);
    await waitFor(() => expect(patched().length).toBe(1));
    expect(patched()[0].body).toMatchObject({ latitude: 5.5571, longitude: -0.1802 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    dialog = await openToEdit('Kumasi, Adum');
    for (const box of ['Latitude (optional)', 'Longitude (optional)']) fireEvent.change(within(dialog).getByLabelText(box), { target: { value: '' } });
    save(dialog);
    await waitFor(() => expect(patched().length).toBe(2));
    expect(patched()[1].body).toMatchObject({ latitude: null, longitude: null });
  });
  it('takes the whole day, the same for every day', async () => {
    mount(Locations);
    const dialog = await openToEdit('Airport City kiosk');
    fireEvent.change(within(dialog).getByLabelText('Monday hours'), { target: { value: 'all' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Same as Monday, every day' }));
    save(dialog);
    await waitFor(() => expect(patched().length).toBe(1));
    expect(patched()[0].body.operatingHours).toEqual(Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, '00:00-24:00'])));
    await waitFor(() => expect(screen.getByText('Open 24 hours, every day')).toBeTruthy());
  });
  it('opens a deactivated branch again', async () => {
    mount(Locations);
    fireEvent.click(await screen.findByRole('button', { name: 'Open it again' }));
    await waitFor(() => expect(patched().length).toBe(1));
    expect(patched()[0].body).toEqual({ isActive: true });
    await waitFor(() => expect(screen.queryByText('Deactivated')).toBeNull());
  });
  it('refuses one coordinate without the other and sends nothing', async () => {
    const { toast } = await import('@/lib/toast');
    toast.stop.mockClear();
    mount(Locations);
    const dialog = await fillBasics();
    fireEvent.change(within(dialog).getByLabelText('Latitude (optional)'), { target: { value: '5.6037' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add location' }));
    expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/both the latitude and the longitude/));
    expect(posted().length).toBe(0);
  });
  it('still refuses a latitude out of range', async () => {
    const { toast } = await import('@/lib/toast');
    toast.stop.mockClear();
    mount(Locations);
    const dialog = await fillBasics();
    fireEvent.change(within(dialog).getByLabelText('Latitude (optional)'), { target: { value: '95' } });
    fireEvent.change(within(dialog).getByLabelText('Longitude (optional)'), { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add location' }));
    expect(toast.stop).toHaveBeenCalledWith('The latitude must be between -90 and 90.');
    expect(posted().length).toBe(0);
  });
  it('sends a valid pair as numbers', async () => {
    mount(Locations);
    const dialog = await fillBasics();
    fireEvent.change(within(dialog).getByLabelText('Latitude (optional)'), { target: { value: '5.6037' } });
    fireEvent.change(within(dialog).getByLabelText('Longitude (optional)'), { target: { value: '-0.1870' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add location' }));
    await waitFor(() => expect(posted().length).toBe(1));
    expect(posted()[0].body.latitude).toBe(5.6037);
    expect(posted()[0].body.longitude).toBe(-0.187);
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
  it('shows the owner\'s businesses and their volume in cedis, converted and marked ≈', async () => {
    mount(BusinessGroups);
    await waitFor(() => expect(screen.getByText("Abby's Guest House")).toBeTruthy());
    // 68,780.50 kept in USDC, at 12.5
    expect(within(tile('Volume')).getByText('≈ GH₵ 859,756.25')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/USDC|\$\s?\d/);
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
  it('a failed connection read is shown as not known, never "Not connected", and Connect waits for it', async () => {
    mount(MessagingChannels, { fail: 'msg-config' });
    await waitFor(() => expect(screen.getByTestId('messaging-config-failed')).toBeTruthy());
    expect(screen.queryByText('Not connected')).toBeNull();
    expect(screen.getAllByText('Not known').length).toBe(2);
    fireEvent.change(screen.getByLabelText('Sender name'), { target: { value: 'ChefAbby' } });
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'k-123' } });
    for (const button of screen.getAllByRole('button', { name: 'Connect' })) expect(button.disabled).toBe(true);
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
    await waitFor(() => expect(within(screen.getByTestId('kyb-status')).getByText('Rejected')).toBeTruthy());
    fireEvent.click(screen.getByText("Director's ID, front"));
    expect(screen.getByText(/cut off at the edge/)).toBeTruthy();
  });
  it('a picture goes up through our own server, and what it answers is what is sent for review', async () => {
    mount(KYB, { extra: 'kyb=REJECTED' });
    await waitFor(() => expect(screen.getByTestId('kyb-status')).toBeTruthy());
    const served = window.fetch;
    const uploads = [];
    window.fetch = (input, init = {}) => {
      const url = String(input);
      if (!url.includes('/api/business/upload/image')) return served(input, init);
      uploads.push({ url, file: init.body.get('file') });
      return Promise.resolve(new Response(JSON.stringify({ success: true, url: 'paper:abc' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    };
    fireEvent.click(screen.getByText("Director's ID, front"));
    expect(screen.queryByLabelText('Document address')).toBeNull();
    const id = new File(['x'], 'id.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText("Picture of Director's ID, front"), { target: { files: [id] } });
    await waitFor(() => expect(screen.getByText('Picture ready. It is not sent yet.')).toBeTruthy());
    expect(uploads).toHaveLength(1);
    expect(uploads[0].url).toMatch(/\/api\/business\/upload\/image\?folder=kyb$/);
    expect(uploads[0].file.name).toBe('id.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'Send this document again' }));
    await waitFor(() => expect(sent.find((r) => r.url.includes('/api/business/kyb/submit'))?.body)
      .toEqual({ documents: [{ documentType: 'DIRECTOR_ID_FRONT', documentUrl: 'paper:abc' }] }));
  });
  it('staff are not asked for it (the server answers only the owner)', async () => {
    mount(KYB, { as: 'staff' });
    expect(screen.getByTestId('kyb-owner-only')).toBeTruthy();
    expect(asked('/api/business/kyb/status')).toBe(false);
  });
});
