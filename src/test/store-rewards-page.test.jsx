// The Rewards page (store rewards, the merchant program builder), mounted for
// real with only `fetch` replaced by the stand-in server in
// e2e/standin/storeRewards.js, which answers in the shapes and with the
// refusals of AZM-backend PR #491. Per area: the server's own figures and
// limits are shown (never a default of the page's own), a refusal is said in
// the server's words, nothing is shown as done before the server answers, and
// a person without a right is not asked for what they cannot read.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { storeRewardsStandIn } from '../../e2e/standin/storeRewards';
import { serve } from '../../e2e/standin/serve';

import Rewards from '@/pages/marketing/Rewards';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));

const lines = () => window.__harnessRequests || [];
const asked = (fragment) => lines().some((l) => l.includes(fragment));
const sentOf = (verb, fragment) => lines().filter((l) => l.split(' ')[1] === verb && l.includes(fragment));
let bodies = [];

function mount({ as = 'owner', rights, extra = '' } = {}) {
  invalidatePermissionCache();
  const q = new URLSearchParams(extra);
  if (as !== 'owner') q.set('as', as);
  if (rights !== undefined) q.set('rights', rights);
  const home = homeStandIn(q);
  const rw = storeRewardsStandIn(q, home.who);
  serve([...home.routes, ...rw.routes], { failing: home.failing });
  bodies = [];
  const served = window.fetch;
  window.fetch = (input, init = {}) => {
    bodies.push({ method: (init.method || 'GET').toUpperCase(), url: typeof input === 'string' ? input : input.url, headers: init.headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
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
          <MemoryRouter><Routes><Route path="*" element={<Rewards />} /></Routes></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const tab = (name) => fireEvent.click(screen.getByRole('tab', { name }));
const field = (label) => screen.getByLabelText(label);
const type = (label, value) => fireEvent.change(field(label), { target: { value } });
const loaded = () => waitFor(() => expect(screen.getByTestId('program-state')).toBeTruthy());

beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(() => { cleanup(); });

describe('the program', () => {
  it('shows the server\'s program, its rules in plain sentences and the limits it sent', async () => {
    mount();
    await loaded();
    expect(screen.getByTestId('program-state')).toHaveTextContent('off');
    const rules = within(screen.getByTestId('rules-list')).getAllByTestId('rule-row');
    expect(rules).toHaveLength(2);
    expect(rules[0]).toHaveTextContent('A customer who places 3 paid orders gets Free coffee. Earned again each time.');
    expect(rules[1]).toHaveTextContent('orders 4 weeks in a row gets Lunch 20% off');
    expect(rules[1]).toHaveTextContent('survives 1 missed week');
    const limits = screen.getByTestId('limits');
    expect(limits).toHaveTextContent('A percent discount can be at most30%');
    expect(limits).toHaveTextContent('1 to 14 days');
  });

  it('reads the allowed range from the server and shows a different one when the admin changed it', async () => {
    mount({ extra: 'rw=narrow' });
    await loaded();
    const limits = screen.getByTestId('limits');
    expect(limits).toHaveTextContent('A percent discount can be at most10%');
    expect(limits).toHaveTextContent('2 to 5 days');
    expect(limits).not.toHaveTextContent('30%');
    expect(screen.getByText(/Limits Azaman has set\./)).toBeTruthy();
  });

  it('is off until the server says on, and says on only after it answered', async () => {
    mount();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    expect(screen.getByTestId('program-state')).toHaveTextContent('off');
    await waitFor(() => expect(screen.getByTestId('program-state')).toHaveTextContent('on'));
    expect(bodies.find((b) => b.method === 'PUT').body).toEqual({ enabled: true });
    expect(screen.getByRole('button', { name: 'Switch off' })).toBeTruthy();
  });

  it('says why the server refused to switch it on: the business is not verified', async () => {
    mount({ extra: 'rw=kyb' });
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    await waitFor(() => expect(screen.getByTestId('state-problem')).toBeTruthy());
    expect(screen.getByTestId('state-problem')).toHaveTextContent('The business must be verified before it can switch rewards on.');
    expect(screen.getByTestId('state-problem')).toHaveTextContent('Verification');
    expect(screen.getByTestId('program-state')).toHaveTextContent('off');
  });

  it('says why when Azaman has the kill switch on, and shows the notice up front', async () => {
    mount({ extra: 'rw=kill' });
    await loaded();
    expect(screen.getByTestId('kill-switch')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    await waitFor(() => expect(screen.getByTestId('state-problem')).toHaveTextContent('Store rewards are switched off by Azaman for now.'));
    expect(screen.getByTestId('program-state')).toHaveTextContent('off');
  });

  it('a business with no program is told so and creates it, switched off', async () => {
    mount({ extra: 'rw=none' });
    await waitFor(() => expect(screen.getByText('No rewards program yet')).toBeTruthy());
    expect(screen.queryByTestId('program-state')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create the program' }));
    await loaded();
    expect(screen.getByTestId('program-state')).toHaveTextContent('off');
  });

  it('answers 503 with "not available yet", not an empty program, on every tab that reads the server', async () => {
    mount({ extra: 'rw=missing' });
    await waitFor(() => expect(screen.getByTestId('rewards-not-yet')).toBeTruthy());
    expect(screen.queryByText('No rewards program yet')).toBeNull();
    tab('Vouchers');
    await waitFor(() => expect(screen.getByTestId('rewards-not-yet')).toBeTruthy());
    tab('Customers');
    await waitFor(() => expect(screen.getByTestId('rewards-not-yet')).toBeTruthy());
  });

  it('a failed read is a failure with a way to try again, never an empty program', async () => {
    mount({ extra: 'fail=sr-program' });
    await waitFor(() => expect(screen.getByTestId('program-problem')).toBeTruthy());
    expect(screen.queryByText('No rewards program yet')).toBeNull();
  });
});

describe('the reward catalogue', () => {
  it('lists the active rewards, in cedi, and hides archived ones', async () => {
    mount();
    await loaded();
    tab('Rewards');
    const rows = await screen.findAllByTestId('reward-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Percent off: 20% off');
    expect(rows[1]).toHaveTextContent('Free Iced coffee');
    expect(screen.queryByText('Old offer')).toBeNull();
  });

  it('refuses a discount past the server\'s limit without asking the server, naming the limit', async () => {
    mount({ extra: 'rw=narrow' });
    await loaded();
    tab('Rewards');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a reward' }));
    type('Name', 'Big sale');
    type('Percent off', '25');
    type('The most this can cost you, GH₵', '20.00');
    type('Valid for, days', '3');
    fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));
    expect(screen.getByTestId('rewards-form-problem')).toHaveTextContent('A discount cannot be more than 10%.');
    expect(bodies.some((b) => b.method === 'POST' && b.url.endsWith('/rewards'))).toBe(false);
    expect(screen.getByText('Allowed: 2 to 5 days')).toBeTruthy();
  });

  it('refuses a validity outside the server\'s range', async () => {
    mount({ extra: 'rw=narrow' });
    await loaded();
    tab('Rewards');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a reward' }));
    type('Name', 'Quick');
    type('Percent off', '5');
    type('The most this can cost you, GH₵', '5.00');
    type('Valid for, days', '9');
    fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));
    expect(screen.getByTestId('rewards-form-problem')).toHaveTextContent('A reward must stay valid for 2 to 5 days.');
  });

  it('adds a bundle with exact cedi strings and shows it once the server has it', async () => {
    mount();
    await loaded();
    tab('Rewards');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a reward' }));
    fireEvent.change(screen.getByLabelText('Kind of reward'), { target: { value: 'BUNDLE' } });
    type('Name', 'Date night');
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'Jollof and chicken' } });
    fireEvent.change(screen.getByLabelText('Quantity of item 1'), { target: { value: '2' } });
    type('Bundle price, GH₵', '60');
    type('The most this can cost you, GH₵', '25');
    type('Valid for, days', '7');
    fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));
    await waitFor(() => expect(screen.getAllByTestId('reward-row')).toHaveLength(3));
    const post = bodies.find((b) => b.method === 'POST' && b.url.endsWith('/rewards'));
    expect(post.body).toMatchObject({ type: 'BUNDLE', title: 'Date night', bundleItems: [{ name: 'Jollof and chicken', qty: 2 }], bundlePriceCedi: '60.00', faceValueCedi: '25.00', validDays: 7 });
    expect(screen.getByText(/2 x Jollof and chicken for GH₵ 60.00/)).toBeTruthy();
  });

  it('removing a reward says what else goes, and the list follows the server', async () => {
    mount();
    await loaded();
    tab('Rewards');
    await screen.findAllByTestId('reward-row');
    expect(screen.getByText(/also removes the rules that give it/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove it and its rules' }));
    await waitFor(() => expect(screen.getAllByTestId('reward-row')).toHaveLength(1));
  });
});

describe('the rules', () => {
  it('refuses a target outside the server\'s range with the range shown', async () => {
    mount();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }));
    expect(screen.getByText('Allowed: 2 to 100')).toBeTruthy();
    type('Paid orders', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(screen.getByTestId('rewards-form-problem')).toHaveTextContent('The target must be from 2 to 100.');
    expect(bodies.some((b) => b.method === 'POST' && b.url.endsWith('/rules'))).toBe(false);
  });

  it('adds a streak rule by days and shows it as a sentence', async () => {
    mount();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }));
    fireEvent.change(screen.getByLabelText('A customer earns it by'), { target: { value: 'ORDER_STREAK' } });
    fireEvent.change(screen.getByLabelText('A streak counts in'), { target: { value: 'DAY' } });
    type('Orders in a row (days)', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(screen.getAllByTestId('rule-row')).toHaveLength(3));
    expect(bodies.find((b) => b.method === 'POST' && b.url.endsWith('/rules')).body).toMatchObject({ kind: 'ORDER_STREAK', threshold: 5, streakUnit: 'DAY', graceUnits: 0 });
    expect(screen.getByText(/orders 5 days in a row/)).toBeTruthy();
  });

  it('a spend rule is sent as an exact cedi string', async () => {
    mount();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }));
    fireEvent.change(screen.getByLabelText('A customer earns it by'), { target: { value: 'SPEND_CEDI' } });
    type('Orders paid, GH₵', '150');
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(screen.getAllByTestId('rule-row')).toHaveLength(3));
    expect(bodies.find((b) => b.method === 'POST' && b.url.endsWith('/rules')).body.thresholdCedi).toBe('150.00');
    expect(screen.getByText(/has paid GH₵ 150.00 in orders/)).toBeTruthy();
  });
});

describe('the till', () => {
  it('shows nothing as used until the server answers, then the server\'s result', async () => {
    mount();
    await loaded();
    tab('Till');
    type('Customer\'s code', 'k7m2 qx9p');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    expect(screen.queryByTestId('till-result')).toBeNull();
    expect(screen.getByRole('button', { name: 'Waiting for the server' })).toBeDisabled();
    await waitFor(() => expect(screen.getByTestId('till-result')).toBeTruthy());
    const post = bodies.find((b) => b.method === 'POST' && b.url.endsWith('/redeem'));
    expect(post.body).toEqual({ code: 'K7M2QX9P' });
    expect(new Headers(post.headers).get('Idempotency-Key')).toBeTruthy();
    expect(screen.getByTestId('till-result')).toHaveTextContent('Free coffee');
    expect(screen.getByTestId('till-result')).toHaveTextContent('ama.owusu');
  });

  it('without an order the discount is a dash, never 0, and says why', async () => {
    mount();
    await loaded();
    tab('Till');
    type('Customer\'s code', 'K7M2QX9P');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(screen.getByTestId('till-discount')).toHaveTextContent(/^—$/));
    expect(screen.getByTestId('till-result')).toHaveTextContent('did not work out a discount');
  });

  it('with an order id shows the server\'s discount in cedi', async () => {
    mount();
    await loaded();
    tab('Till');
    type('Customer\'s code', 'K7M2QX9P');
    type('Order (optional)', 'ord-1');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(screen.getByTestId('till-discount')).toHaveTextContent('GH₵ 12.00'));
    expect(bodies.find((b) => b.method === 'POST' && b.url.endsWith('/redeem')).body).toEqual({ code: 'K7M2QX9P', orderId: 'ord-1' });
  });

  it('shows the server\'s refusal for a wrong code and for a code already used, and no result', async () => {
    mount();
    await loaded();
    tab('Till');
    type('Customer\'s code', 'ZZZZZZZZ');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(screen.getByTestId('till-problem')).toHaveTextContent('That code is not valid.'));
    expect(screen.queryByTestId('till-result')).toBeNull();
    type('Customer\'s code', 'K7M2QX9P');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(screen.getByTestId('till-result')).toBeTruthy());
    type('Customer\'s code', 'K7M2QX9P');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(screen.getByTestId('till-problem')).toHaveTextContent('This voucher has already been used.'));
    expect(screen.queryByTestId('till-result')).toBeNull();
  });

  it('a 503 at the till is "not available yet" and nothing is shown as used', async () => {
    mount({ extra: 'rw=missing' });
    await waitFor(() => expect(screen.getByTestId('rewards-not-yet')).toBeTruthy());
    tab('Till');
    type('Customer\'s code', 'K7M2QX9P');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(screen.getByTestId('till-problem')).toHaveTextContent('not available yet'));
    expect(screen.queryByTestId('till-result')).toBeNull();
  });

  it('a till worker holding only orders.manage gets the till alone and the program is never asked for', async () => {
    mount({ as: 'staff', rights: 'orders.manage' });
    await screen.findByRole('button', { name: 'Redeem' });
    expect(screen.queryByRole('tab')).toBeNull();
    expect(asked('/program')).toBe(false);
    type('Customer\'s code', 'K7M2QX9P');
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(screen.getByTestId('till-result')).toBeTruthy());
  });
});

describe('the vouchers', () => {
  it('lists them by customer username with the server\'s status, and cancels one only after a reason and the server\'s yes', async () => {
    mount();
    await loaded();
    tab('Vouchers');
    const rows = await screen.findAllByTestId('grant-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('ama.owusu');
    expect(rows[0]).toHaveTextContent('Available');
    expect(rows[1]).toHaveTextContent('discount GH₵ 12.00');
    // Only a voucher that can still be cancelled has the button.
    expect(screen.getAllByRole('button', { name: 'Cancel voucher' })).toHaveLength(2);
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Cancel voucher' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the voucher' }));
    expect(screen.getByTestId('revoke-problem')).toHaveTextContent('Give a reason');
    fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Given by mistake' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the voucher' }));
    await waitFor(() => expect(screen.getAllByTestId('grant-row')[0]).toHaveTextContent('Cancelled'));
    expect(bodies.find((b) => b.url.endsWith('/revoke')).body).toEqual({ reason: 'Given by mistake' });
  });

  it('asks the server for one status when filtered', async () => {
    mount();
    await loaded();
    tab('Vouchers');
    await screen.findAllByTestId('grant-row');
    fireEvent.change(screen.getByLabelText('Show vouchers that are'), { target: { value: 'REDEEMED' } });
    await waitFor(() => expect(screen.getAllByTestId('grant-row')).toHaveLength(1));
    expect(asked('status=REDEEMED')).toBe(true);
  });

  it('staff who may only read see the vouchers with no way to cancel one', async () => {
    mount({ as: 'staff', rights: 'marketing.view' });
    await loaded();
    expect(screen.queryByRole('button', { name: 'Switch on' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Till' })).toBeNull();
    tab('Vouchers');
    await screen.findAllByTestId('grant-row');
    expect(screen.queryByRole('button', { name: 'Cancel voucher' })).toBeNull();
  });
});

describe('the customers', () => {
  it('is a plain list of usernames: no ranking, no order counts, no spend', async () => {
    mount();
    await loaded();
    tab('Customers');
    const rows = await screen.findAllByTestId('customer-row');
    expect(rows.map((r) => r.querySelector('.rw-row__title').textContent)).toEqual(['ama.owusu', 'kofi.b', 'efua_m']);
    const text = screen.getByTestId('customers-list').textContent;
    expect(text).not.toMatch(/orders placed|order count|spent|\btop\b|rank|#1/i);
    expect(rows[0]).toHaveTextContent('1 voucher held');
    expect(rows[2]).toHaveTextContent('No voucher held');
  });

  it('sorts as the owner chooses, by name', async () => {
    mount();
    await loaded();
    tab('Customers');
    await screen.findAllByTestId('customer-row');
    fireEvent.click(screen.getByRole('tab', { name: 'By name' }));
    await waitFor(() => expect(screen.getAllByTestId('customer-row').map((r) => r.querySelector('.rw-row__title').textContent)).toEqual(['ama.owusu', 'efua_m', 'kofi.b']));
    expect(asked('sort=name')).toBe(true);
  });
});

describe('rights and admin view', () => {
  it('a person with no right is told so and the server is never asked', async () => {
    mount({ as: 'staff', rights: 'orders.view' });
    await waitFor(() => expect(screen.getByTestId('rewards-no-right')).toBeTruthy());
    expect(screen.getByTestId('rewards-no-right')).toHaveTextContent('marketing.promotions.manage');
    expect(asked('/api/store-rewards')).toBe(false);
  });

  it('read-only staff are told what changing needs', async () => {
    mount({ as: 'staff', rights: 'marketing.view' });
    await loaded();
    expect(screen.getByText(/Changing the program needs marketing.promotions.manage/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a rule' })).toBeNull();
  });

  it('an admin looking in gets the owner-only refusal and nothing is asked', async () => {
    mount({ as: 'admin' });
    await waitFor(() => expect(screen.getByTestId('rewards-owner-only')).toBeTruthy());
    expect(asked('/api/store-rewards')).toBe(false);
  });
});

describe('cedi only', () => {
  it('shows no dollar sign and no USDC anywhere on any tab', async () => {
    mount();
    await loaded();
    for (const name of ['Program', 'Rewards', 'Till', 'Vouchers', 'Customers']) {
      tab(name);
      await waitFor(() => expect(screen.getByRole('tab', { name, selected: true })).toBeTruthy());
      await new Promise((r) => setTimeout(r, 30));
      expect(document.body.textContent).not.toMatch(/USDC|\$/);
    }
  });
});
