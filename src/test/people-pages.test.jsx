// The people-and-money pages (Money with its tabs, Employees, Scheduling,
// Payroll, Time off) against the stand-in server in e2e/standin/people.js,
// which answers in the real routes' shapes and with their refusals (each named
// beside it there), behind e2e/standin/home.js for the caller's own rights.
//
// What these pages used to do: read `res.data` where the server sends the body
// itself (every list empty, every figure $0), read fields the server does not
// send (fullName, maxWithdrawal, READY), show a failed request as 0 or "No ...",
// and ask for feeds the person's rights do not allow. Nothing here mocks the
// portal's own API client: each request goes all the way down to fetch.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { ghs, read, usdc } from '@/lib/peopleKit';
import { homeStandIn } from '../../e2e/standin/home.js';
import { peopleStandIn } from '../../e2e/standin/people.js';
import { serve } from '../../e2e/standin/serve.js';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { default: Finance } = await import('@/pages/FinanceV2');
const { default: Employees } = await import('@/pages/employees/Employees');
const { default: Scheduling } = await import('@/pages/employees/Scheduling');
const { default: Payroll, payFigure } = await import('@/pages/employees/Payroll');
const { default: TimeOff } = await import('@/pages/employees/TimeOff');

let sent;

/** The stand-ins for one person: `as=staff&rights=a,b`, `as=admin`, `fail=feed`, `empty`. */
function startServer(search = '') {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const people = peopleStandIn(q, home.who);
  serve([...home.routes, ...people.routes], { failing: home.failing });
  const inner = window.fetch;
  sent = [];
  const spy = vi.fn(async (input, init = {}) => {
    sent.push({
      method: (init.method || 'GET').toUpperCase(),
      path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''),
      body: init.body instanceof FormData ? init.body : init.body ? JSON.parse(init.body) : undefined,
    });
    return inner(input, init);
  });
  vi.stubGlobal('fetch', spy);
  window.fetch = spy;
  return home;
}

const asked = (method, pattern) => sent.filter((r) => r.method === method && pattern.test(r.path));

/** The cedis per USDC the pages convert with in these tests (null: no rate). */
const RATE = 12.5;

function mount(ui, home, route = '/', { rate = RATE } = {}) {
  const auth = {
    user: { id: home.user.id, role: home.user.role }, bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <CediRateProvider rate={rate}>
            <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
          </CediRateProvider>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

/** Let every answer arrive (the stand-in answers at once). */
const settle = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => { invalidatePermissionCache(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// ── The reading rules, with no screen ────────────────────────────────────────
describe('money and answers, read as the server sends them', () => {
  it('shows cedis as they are and a USDC figure as its cedi value, never dollars', () => {
    expect(usdc(1234.5, 10)).toBe('≈ GH₵ 12,345.00');
    expect(usdc('-12', 10)).toBe('≈ -GH₵ 120.00');
    expect(usdc(1234.5)).toBe('—'); // no rate: a dash
    expect(ghs('1250.00')).toBe('GH₵ 1,250.00');
    expect(ghs(95)).not.toContain('$');
  });

  it('an answer without the part a page reads is a failure, not nothing', () => {
    expect(() => read({ success: true, data: { employees: [] } }, 'employees', 'array')).toThrow();
    expect(read({ success: true, employees: [] }, 'employees', 'array')).toEqual([]);
    expect(() => read({ data: [] }, 'data', 'object')).toThrow();
  });
});

// ── Money ────────────────────────────────────────────────────────────────────
describe('Money', () => {
  it('overview: every figure in cedis, the cedi takings added to the converted rest, held money and payroll owed converted', async () => {
    mount(<Finance />, startServer(), '/finance');
    // Revenue: GH₵ 1,250.00 taken in cedis + 5,681.26 kept in USDC at 12.5 = ≈ GH₵ 72,265.75.
    expect((await screen.findAllByText('≈ GH₵ 72,265.75')).length).toBeGreaterThan(0);
    // GET /finance/escrow-held { data: { totalHeld: 64.5 } } and GET /finance/payroll-position { data: { totalLiability, ewaFloat } }
    const held = (await screen.findByText('Held in escrow')).closest('.i-stat');
    await waitFor(() => expect(within(held).getByText('≈ GH₵ 806.25')).toBeTruthy());
    const owed = await waitFor(() => {
      const card = screen.getByText('Payroll owed').closest('.i-stat');
      expect(card.textContent).toMatch(/≈ GH₵ [\d,]+\.\d\d/);
      return card;
    });
    expect(owed.textContent).toMatch(/Early wages drawn since the last payroll: ≈ GH₵ [\d,]+\.\d\d, already paid/);
    await settle();
    expect(document.body.textContent).not.toMatch(/USDC|\$\s?\d/);
    expect(screen.queryByText('Not available yet')).toBeNull();
    expect(asked('GET', /\/finance\/escrow-held$/)).toHaveLength(1);
    expect(asked('GET', /\/finance\/payroll-position$/)).toHaveLength(1);
  });

  it('a failed dashboard says so and draws no 0', async () => {
    mount(<Finance />, startServer('fail=money'), '/finance');
    await waitFor(() => expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(3));
    expect(screen.queryByText('GH₵ 0.00')).toBeNull();
  });

  it('with no rate, a figure that needs converting is a dash with "Rate unavailable", never 0 and never USDC', async () => {
    mount(<Finance />, startServer(), '/finance', { rate: null });
    expect(await screen.findByTestId('rate-unavailable')).toBeTruthy();
    const held = (await screen.findByText('Held in escrow')).closest('.i-stat');
    await waitFor(() => expect(within(held).getByText('—')).toBeTruthy());
    expect(await screen.findByTestId('flow-rate-unavailable')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/USDC|\$\s?\d/);
    expect(screen.queryByText('GH₵ 0.00')).toBeNull();
  });

  it('P&L: one table in cedis, cedi rows added to the converted rest', async () => {
    mount(<Finance />, startServer(), '/finance/pnl');
    const table = await screen.findByTestId('pnl-table');
    expect(within(table).getByText('Sales')).toBeTruthy(); // the server's SALES category, in words
    expect(within(table).getAllByText(/^(≈ )?-?GH₵ [\d,]+\.\d\d$/).length).toBeGreaterThan(2);
    expect(table.textContent).not.toMatch(/USDC|\$/);
    expect(screen.queryByTestId('pnl-cedis')).toBeNull();
    expect(asked('GET', /\/finance\/pl\?days=30$/).length).toBeGreaterThan(0);
  });

  it('expenses: the ledger comes from GET /ledger, cedi rows stay in cedis', async () => {
    mount(<Finance />, startServer(), '/finance/expenses');
    const table = await screen.findByTestId('ledger-table');
    expect(within(table).getAllByText(/^POS Sale/).length).toBeGreaterThan(0);
    expect(within(table).getAllByText(/^GH₵ /).length).toBeGreaterThan(0);      // dine-in cash, native cedis
    expect(within(table).getAllByText(/^≈ -?GH₵ /).length).toBeGreaterThan(0);  // older rows, converted
    expect(table.textContent).not.toMatch(/USDC|\$/);
    expect(asked('GET', /\/business-os\/ledger$/)).toHaveLength(1);
    expect(await screen.findAllByTestId('recurring-card')).toHaveLength(5);
  });

  it('an entry by hand is written in cedis: currency GHS and amountGhs, never a USDC amount', async () => {
    mount(<Finance />, startServer(), '/finance/expenses');
    fireEvent.click(await screen.findByRole('button', { name: 'Add an entry' }));
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Packaging' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Takeaway boxes' } });
    fireEvent.change(screen.getByLabelText('Amount (GH₵)'), { target: { value: '45.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add the entry' }));
    await waitFor(() => expect(asked('POST', /\/business-os\/ledger$/)).toHaveLength(1));
    const body = asked('POST', /\/business-os\/ledger$/)[0].body;
    expect(body).toMatchObject({ type: 'EXPENSE', currency: 'GHS', amountGhs: '45.50' });
    expect(body).not.toHaveProperty('amount');
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Entry added'));
  });

  it('an expense by hand can have its paper: added, then opened, never offered for what Azaman wrote', async () => {
    mount(<Finance />, startServer(), '/finance/expenses');
    fireEvent.click(await screen.findByRole('button', { name: 'Add an entry' }));
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Transport' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Taxi to the market' } });
    fireEvent.change(screen.getByLabelText('Amount (GH₵)'), { target: { value: '45.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add the entry' }));
    const row = (await screen.findByText('Taxi to the market')).closest('tr');
    fireEvent.click(await within(row).findByRole('button', { name: 'Add its paper' }));
    const file = new File([new Uint8Array(8)], 'receipt.png', { type: 'image/png' });
    fireEvent.change(await screen.findByLabelText('Choose a picture of the paper'), { target: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByText('Choose a JPEG or PNG picture up to 3 MB.')).toBeTruthy();
    expect(asked('POST', /\/photo$/)).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Choose a picture of the paper'), { target: { files: [file] } });
    const seen = await screen.findByAltText('The paper of this expense');
    expect(seen.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(asked('POST', /\/finance\/spending\/[^/]+\/photo$/)).toHaveLength(1);
    const sale = screen.getAllByText(/^POS Sale/)[0].closest('tr');
    expect(within(sale).queryByRole('button', { name: /paper/i })).toBeNull();
  });

  it('a failed ledger is a failure, not "No ledger entries"', async () => {
    mount(<Finance />, startServer('fail=finance-ledger'), '/finance/expenses');
    expect(await screen.findByText(/the ledger could not be loaded just now/i)).toBeTruthy();
    expect(screen.queryByText('No ledger entries')).toBeNull();
  });

  it('payouts: mobile money only; a wallet saved before is no longer supported, can be removed, and is never removed for them', async () => {
    mount(<Finance />, startServer(), '/finance/payouts');
    expect(await screen.findByText('Chef Abby MoMo (MTN)')).toBeTruthy();
    expect(screen.getAllByTestId('payout-row')).toHaveLength(5);
    // Binance Pay, TRC20 and ERC20: shown as no longer supported, each with Remove and no "Make default".
    expect(screen.getAllByText('No longer supported')).toHaveLength(3);
    const wallet = screen.getByText('USDT cold wallet (TRC20)').closest('[data-testid="payout-row"]');
    expect(within(wallet).getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(within(wallet).queryByRole('button', { name: 'Make default' })).toBeNull();
    expect(asked('DELETE', /payout-destinations/)).toHaveLength(0);
    // Adding one offers mobile money only: no type to choose, no wallet address.
    fireEvent.click(screen.getByRole('button', { name: 'Add a destination' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Mobile money number')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/Binance|USDT|TRC20|ERC20|BEP20|wallet|crypto/i);
  });

  it('payouts, while Azaman pays nobody out: says how the business is paid, asks for no new number, and an old one can still be removed', async () => {
    mount(<Finance />, startServer('money=closed'), '/finance/payouts');
    expect(await screen.findByText('Customers pay you directly for now')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Getting paid' }).getAttribute('href')).toBe('/settings?section=getting-paid');
    expect(await screen.findAllByTestId('payout-row')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Add a destination' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make default' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(5);
  });

  it('overview: held money is not spoken of when none is held', async () => {
    mount(<Finance />, startServer('empty=1'), '/finance');
    await waitFor(() => expect(asked('GET', /\/finance\/escrow-held$/)).toHaveLength(1));
    await settle();
    expect(screen.getByText('Payroll owed')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/held|escrow/i);
  });

  it('a repeat entry is typed and sent in cedis; without a rate it cannot be added', async () => {
    const view = mount(<Finance />, startServer(), '/finance/expenses');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a recurring expense' }));
    const form = within(screen.getByRole('dialog'));
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Kiosk rent at the lorry park' } });
    fireEvent.change(form.getByLabelText('Category'), { target: { value: 'Rent' } });
    fireEvent.change(form.getByLabelText('Amount (GH₵)'), { target: { value: '1250.50' } });
    fireEvent.click(form.getByRole('button', { name: 'Add the expense' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Recurring expense added'));
    const { body } = asked('POST', /finance\/recurring/)[0];
    expect(body.amountGhs).toBe('1250.50');
    expect(body).not.toHaveProperty('amount');
    const card = (await screen.findByText('Kiosk rent at the lorry park')).closest('[data-testid="recurring-card"]');
    expect(card.textContent).toContain('≈ GH₵ 1,250.50');
    view.unmount();

    mount(<Finance />, startServer(), '/finance/expenses', { rate: null });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a recurring expense' }));
    const closed = within(screen.getByRole('dialog'));
    expect(closed.getByLabelText('Amount (GH₵)').disabled).toBe(true);
    expect(closed.getByRole('button', { name: 'Add the expense' }).disabled).toBe(true);
  });

  it('staff without finance.view are told so and nothing about money is asked', async () => {
    mount(<Finance />, startServer('as=staff&rights=shifts.view'), '/finance');
    expect(await screen.findByText('Money is not open to you')).toBeTruthy();
    await settle();
    expect(asked('GET', /\/finance\/|\/ledger|payout-destinations/)).toHaveLength(0);
  });

  it('staff with an order right but not finance.view still get the Disputes tab, and nothing about the books', async () => {
    mount(<Finance />, startServer('as=staff&rights=orders.view'), '/finance/disputes');
    await waitFor(() => expect(asked('GET', /\/api\/business\/orders\?.*status=DISPUTED/)).toHaveLength(1));
    expect(screen.queryByText('Money is not open to you')).toBeNull();
    expect(asked('GET', /\/finance\/|\/ledger|payout-destinations/)).toHaveLength(0);
  });
});

// ── Employees ────────────────────────────────────────────────────────────────
describe('Employees', () => {
  it('offers the server cashier template and explains its starting rights', async () => {
    mount(<Employees />, startServer());
    await screen.findByTestId('employees-table');
    fireEvent.click(screen.getByRole('button', { name: 'Add employee' }));
    const role = within(await screen.findByRole('dialog')).getByLabelText('Role');
    expect(await within(role).findByRole('option', { name: 'Cashier' })).toBeTruthy();
    fireEvent.change(role, { target: { value: 'CASHIER' } });
    expect(screen.getByText(/Restaurant till rights include/)).toBeTruthy();
    expect(within(role).queryByRole('option', { name: 'Owner' })).toBeNull();
  });

  it.each([['RESTAURANT', ['Waiter', 'Chef'], ['Housekeeper', 'Concierge']], ['HOTEL', ['Waiter', 'Housekeeper', 'Concierge'], []], ['RETAIL', ['Driver', 'Cashier'], ['Waiter', 'Chef', 'Housekeeper', 'Receptionist']]])(
    'a %s is offered the work that exists there', async (type, there, not) => {
      mount(<Employees />, startServer(`type=${type}`));
      await screen.findByTestId('employees-table');
      fireEvent.click(screen.getByRole('button', { name: 'Add employee' }));
      const role = within(await screen.findByRole('dialog')).getByLabelText('Role');
      for (const name of [...there, 'Manager', 'Staff', 'Security']) expect(await within(role).findByRole('option', { name })).toBeTruthy();
      for (const name of not) expect(within(role).queryByRole('option', { name })).toBeNull();
    });

  it('explains the missing trip right without silently granting it', async () => {
    mount(<Employees />, startServer('type=TRANSIT'));
    await screen.findByTestId('employees-table');
    fireEvent.click(screen.getByLabelText('Actions for Akosua Asante'));
    fireEvent.click(await screen.findByText('Rights'));
    const trips = await screen.findByRole('switch', { name: 'View trips' });
    const manifests = screen.getByRole('switch', { name: 'View manifests' });
    if (trips.getAttribute('aria-checked') === 'true') fireEvent.click(trips);
    if (manifests.getAttribute('aria-checked') === 'false') fireEvent.click(manifests);
    expect(await screen.findByText(/To choose a trip/)).toBeTruthy();
    expect(trips.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(trips);
    expect(screen.queryByText(/To choose a trip/)).toBeNull();
    expect(asked('PATCH', /employees/)).toHaveLength(0);
  });
  it('lists the people by name, with their username and Azaman number under it and never an email, and their pay in cedis', async () => {
    mount(<Employees />, startServer());
    const table = await screen.findByTestId('employees-table');
    expect(within(table).getByText('Ama Owusu')).toBeTruthy();
    expect(within(table).getByText(/^@ama\.owusu · AZM-\d{9}$/)).toBeTruthy();
    expect(table.textContent).not.toContain('@chefabby.example');
    const row = within(table).getAllByTestId('employee-row').find((r) => r.textContent.includes('Ama Owusu'));
    expect(within(row).getByText('≈ GH₵ 10,625.00').nextSibling.textContent).toBe('a month');
    expect(within(table).getAllByTestId('employee-row')).toHaveLength(14);
  });

  const editPay = async (person) => {
    await screen.findByTestId('employees-table');
    fireEvent.click(screen.getByLabelText(`Actions for ${person}`));
    fireEvent.click(await screen.findByText('Edit'));
    return within(await screen.findByRole('dialog'));
  };

  it.each(['permissions', 'role'])('sends the reviewed employee version and refreshes after a stale %s edit', async kind => {
    const home = startServer('type=HOSPITALITY');
    const inner = window.fetch;
    const writes = [];
    let reads = 0;
    const rightsVersion = '0123456789abcdef';
    window.fetch = async (input, init = {}) => {
      const path = String(input);
      if (path.endsWith('/' + kind) && ['POST', 'PATCH'].includes(init.method)) {
        writes.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ code: 'RIGHTS_CHANGED', message: 'Rights changed. Review this person again.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } });
      }
      const response = await inner(input, init);
      if (path.endsWith('/employees')) {
        reads++;
        const data = await response.json();
        return Response.json({ ...data, employees: data.employees.map(employee => ({ ...employee, rightsVersion })) });
      }
      if (path.endsWith('/permission-templates')) {
        const data = await response.json();
        return Response.json({ ...data, permissionKeys: { ...data.permissionKeys,
          door: [{ key: 'hotel.events.admit', label: 'Admit event guests', module: 'Hotels' }] } });
      }
      return response;
    };
    mount(<Employees />, home);
    if (kind === 'permissions') {
      await screen.findByTestId('employees-table');
      fireEvent.click(screen.getByLabelText('Actions for Akosua Asante'));
      fireEvent.click(await screen.findByText('Rights'));
      fireEvent.click(await screen.findByRole('switch', { name: 'Admit event guests' }));
      expect(screen.getByText(/venue-wide grant/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Save rights' }));
    } else {
      const form = await editPay('Akosua Asante');
      const role = form.getByLabelText('Role');
      fireEvent.change(role, { target: { value: role.value === 'STAFF' ? 'MANAGER' : 'STAFF' } });
      fireEvent.click(form.getByRole('button', { name: 'Save' }));
    }
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].rightsVersion).toBe(rightsVersion);
    if (kind === 'permissions') expect(writes[0].permissions).toContain('hotel.events.admit');
    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast.go).not.toHaveBeenCalled();
    expect(toast.stop).toHaveBeenCalled();
  });

  it('pay is typed in cedis, sent in cedis, and only when it was changed', async () => {
    mount(<Employees />, startServer());
    const form = await editPay('Ama Owusu'); // 850 kept in USDC, at 12.5
    const pay = form.getByLabelText('Salary a month (GH₵)');
    expect(pay.value).toBe('10625.00');
    expect(screen.getByRole('dialog').textContent).not.toMatch(/USDC|\$/);
    fireEvent.change(form.getByLabelText('Job title'), { target: { value: 'Owner’s deputy' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(asked('PATCH', /employees/)).toHaveLength(1));
    expect(asked('PATCH', /employees/)[0].body).toEqual({ title: 'Owner’s deputy' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const again = await editPay('Ama Owusu');
    fireEvent.change(again.getByLabelText('Salary a month (GH₵)'), { target: { value: '12500' } });
    fireEvent.click(again.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(asked('PATCH', /employees/)).toHaveLength(2));
    expect(asked('PATCH', /employees/)[1].body).toEqual({ salaryGhs: '12500' });
    // Kept in cedis as typed: an exact figure, not one worked back from USDC.
    expect((await screen.findByText('GH₵ 12,500.00')).nextSibling.textContent).toBe('a month');
  });

  it('with no rate, pay from before cedis is not shown as a figure, and new pay can still be set', async () => {
    mount(<Employees />, startServer(), '/', { rate: null });
    const form = await editPay('Ama Owusu');
    const pay = form.getByLabelText('Salary a month (GH₵)');
    expect([pay.value, pay.disabled]).toEqual(['', false]);
    expect(document.body.textContent).not.toMatch(/GH₵ \d/);
    fireEvent.change(form.getByLabelText('Job title'), { target: { value: 'Deputy' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(asked('PATCH', /employees/)).toHaveLength(1));
    expect(asked('PATCH', /employees/)[0].body).toEqual({ title: 'Deputy' });
  });

  it('a server that did not take the cedis is never reported as having saved the pay', async () => {
    mount(<Employees />, startServer('cedis=ignored'));
    const form = await editPay('Ama Owusu');
    fireEvent.change(form.getByLabelText('Salary a month (GH₵)'), { target: { value: '12500' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('The pay was not saved', expect.anything()));
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('a failed list is a failure: no "No one works here yet", and no count of 0', async () => {
    mount(<Employees />, startServer('fail=employees'));
    expect(await screen.findByText(/the employee list could not be loaded just now/i)).toBeTruthy();
    expect(screen.queryByText('No one works here yet')).toBeNull();
    expect(within(screen.getByRole('tablist', { name: 'Which people' })).getAllByRole('tab').map((b) => b.textContent)).toEqual(['Everyone', 'Active', 'On leave', 'Suspended', 'Left']);
  });

  it('staff without employees.view are not asked for the list', async () => {
    mount(<Employees />, startServer('as=staff&rights=shifts.view'));
    expect(await screen.findByText('The employee list is not open to you')).toBeTruthy();
    await settle();
    expect(asked('GET', /\/business-os\/employees(\?|$)/)).toHaveLength(0);
  });

  it('changing a title sends the title only, so it does not need the pay right', async () => {
    // The waiter's own rights (config/permissionTemplates.js WAITER, presence.view included): the server lets
    // a manager edit only someone whose every right they hold.
    const rights = 'employees.view,employees.update,shifts.view,restaurant.menu.view,orders.view,orders.manage,restaurant.dinein.manage,restaurant.tables.manage,feedback.give,feedback.view,presence.view';
    mount(<Employees />, startServer(`as=staff&rights=${rights}`));
    await screen.findByTestId('employees-table');
    fireEvent.click(screen.getByLabelText('Actions for Akosua Asante'));
    fireEvent.click(await screen.findByText('Edit'));
    const title = await screen.findByLabelText('Job title');
    fireEvent.change(title, { target: { value: 'Floor lead' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(asked('PATCH', /\/business-os\/employees\/[^/]+$/)).toHaveLength(1));
    expect(asked('PATCH', /\/business-os\/employees\/[^/]+$/)[0].body).toEqual({ title: 'Floor lead' });
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Saved'));
  });

  it('offers no actions on someone holding a right the manager lacks, as the server refuses them', async () => {
    // The general manager holds the payroll and finance rights this manager does not (assertMayManage).
    const rights = 'employees.view,employees.update,employees.terminate,employees.permissions,shifts.view,restaurant.menu.view,orders.view,orders.manage,restaurant.dinein.manage,restaurant.tables.manage,feedback.give,feedback.view,presence.view';
    mount(<Employees />, startServer(`as=staff&rights=${rights}`));
    await screen.findByTestId('employees-table');
    expect(screen.queryByLabelText('Actions for Ama Owusu')).toBeNull();
    expect(screen.getByLabelText('Actions for Akosua Asante')).toBeTruthy();
  });

  it('a row sent without pay (no payroll right) is edited without sending pay, and pay is not shown as unset', async () => {
    // As the server answers once pay is kept to payroll staff: the form must
    // not fill in defaults and send them back as a change the server refuses.
    // The rights of the person edited (the server lets you edit only those whose rights you hold), without payroll.
    const rights = 'employees.view,employees.update,shifts.view,restaurant.menu.view,orders.view,orders.manage,restaurant.dinein.manage,restaurant.tables.manage,feedback.give,feedback.view,presence.view';
    mount(<Employees />, startServer(`as=staff&rights=${rights}&fixed=employee-pay`));
    const table = await screen.findByTestId('employees-table');
    expect(within(table).queryByText(/No rate set|No salary set/)).toBeNull();
    expect(within(table).getAllByText('Shown to payroll staff only').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByLabelText('Actions for Akosua Asante'));
    fireEvent.click(await screen.findByText('Edit'));
    expect(screen.queryByLabelText('Paid into')).toBeNull();
    expect(screen.getByText('Pay is shown to payroll staff only.')).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Department'), { target: { value: 'Front of house' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(asked('PATCH', /\/business-os\/employees\/[^/]+$/)).toHaveLength(1));
    expect(asked('PATCH', /\/business-os\/employees\/[^/]+$/)[0].body).toEqual({ department: 'Front of house' });
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Saved'));
  });

  it('adding someone without the payroll right offers no pay fields and sends no pay', async () => {
    mount(<Employees />, startServer('as=staff&rights=employees.view,employees.create'));
    await screen.findByTestId('employees-table');
    fireEvent.click(screen.getAllByText('Add employee')[0]);
    expect(await screen.findByTestId('add-pay-no-right')).toBeTruthy();
    expect(screen.queryByLabelText('Pay')).toBeNull();
    expect(screen.queryByLabelText(/Salary a month|Rate an hour/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Azaman username, number or email'), { target: { value: 'maame.serwaa' } });
    fireEvent.click(screen.getAllByText('Add employee').at(-1));
    await waitFor(() => expect(asked('POST', /\/business-os\/employees$/)).toHaveLength(1));
    const body = asked('POST', /\/business-os\/employees$/)[0].body;
    expect(body).not.toHaveProperty('payrollType');
    expect(body).not.toHaveProperty('salaryAmount');
    expect(body).not.toHaveProperty('hourlyRate');
    expect(body).not.toHaveProperty('salaryGhs');
    expect(body).not.toHaveProperty('hourlyRateGhs');
  });

  it('adding someone with the payroll right sends the cedis typed', async () => {
    mount(<Employees />, startServer());
    await screen.findByTestId('employees-table');
    fireEvent.click(screen.getAllByText('Add employee')[0]);
    fireEvent.change(await screen.findByLabelText('Azaman username, number or email'), { target: { value: 'maame.serwaa' } });
    fireEvent.change(screen.getByLabelText('Rate an hour (GH₵)'), { target: { value: '45.50' } });
    fireEvent.click(screen.getAllByText('Add employee').at(-1));
    await waitFor(() => expect(asked('POST', /\/business-os\/employees$/)).toHaveLength(1));
    expect(asked('POST', /\/business-os\/employees$/)[0].body).toMatchObject({ payrollType: 'HOURLY', hourlyRateGhs: '45.50' });
  });

  it('shows the pay agreed in cedis exactly, also on a day without a rate', async () => {
    mount(<Employees />, startServer('rate=none'), '/', { rate: null });
    await screen.findByTestId('employees-table');
    fireEvent.click(screen.getAllByText('Add employee')[0]);
    fireEvent.change(await screen.findByLabelText('Azaman username, number or email'), { target: { value: 'kobby.tetteh' } });
    fireEvent.change(screen.getByLabelText('Rate an hour (GH₵)'), { target: { value: '45.50' } });
    fireEvent.click(screen.getAllByText('Add employee').at(-1));
    expect((await screen.findByText('GH₵ 45.50')).nextSibling.textContent).toBe('an hour');
    expect(document.body.textContent).not.toMatch(/≈ GH₵ 45\.50/);
  });

  it('payroll shows cedi pay exact, a dash for a figure nobody knows, and an older row as about', () => {
    const pay = { currency: 'GHS', gross: '337.50', net: null, approximate: false };
    expect(payFigure(pay, 'gross', '27', 12.5)).toBe('GH₵ 337.50');
    expect(payFigure(pay, 'net', '27', 12.5)).toBe('—');
    expect(payFigure({ ...pay, approximate: true }, 'gross', '27', 12.5)).toBe('≈ GH₵ 337.50');
  });
});

// ── Scheduling ───────────────────────────────────────────────────────────────
describe('Scheduling', () => {
  it('shows the week and who is on duty, by name', async () => {
    mount(<Scheduling />, startServer(), '/scheduling');
    await waitFor(() => expect(screen.getAllByTestId('shift-tile').length).toBeGreaterThan(5));
    fireEvent.click(screen.getByRole('tab', { name: /On duty now/ }));
    const rows = await screen.findAllByTestId('duty-row');
    expect(rows).toHaveLength(4);
    expect(rows.some((r) => within(r).queryByText('Kofi Boateng'))).toBe(true);
  });

  it('a failed schedule is a failure, not an empty week', async () => {
    mount(<Scheduling />, startServer('fail=shifts'), '/scheduling');
    expect(await screen.findByText(/the schedule could not be loaded just now/i)).toBeTruthy();
    expect(screen.queryAllByTestId('shift-tile')).toHaveLength(0);
  });

  it('a rotation leaves out the days that cannot be, and names them', async () => {
    mount(<Scheduling />, startServer(), '/scheduling');
    fireEvent.click(await screen.findByRole('button', { name: 'Plan a rotation' }));
    const who = await screen.findByLabelText('Who works');
    await waitFor(() => expect(who.options.length).toBeGreaterThan(1));
    fireEvent.change(who, { target: { value: who.options[1].value } });
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) fireEvent.click(screen.getByRole('button', { name: day }));
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '00:30' } });
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '23:30' } });
    fireEvent.click(screen.getByRole('button', { name: /^Create \d+ shifts$/ }));

    expect(await screen.findByText(/days could not be planned:/)).toBeTruthy();
    const [{ body }] = asked('POST', /\/shifts\/rotation$/);
    expect(body.skipRefused).toBe(true);
    const named = screen.getAllByText(/another shift then/);
    expect(named.length).toBeGreaterThan(1);
    expect(screen.getByText(`${body.rotationPattern.length - named.length} shifts added`)).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show the schedule' }));
    await waitFor(() => expect(screen.getAllByTestId('shift-tile').length).toBeGreaterThan(5));
  });

  it('a usual shift fills both times in one tap', async () => {
    mount(<Scheduling />, startServer(), '/scheduling');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a shift' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Night' }));
    expect(screen.getByLabelText('Starts').value).toBe('22:00');
    expect(screen.getByLabelText('Ends').value).toBe('06:00');
    expect(screen.getByText(/ends the next day/)).toBeTruthy();
    expect(asked('POST', /shifts/)).toHaveLength(0);
  });

  it('staff with shifts.view only are not asked for the employee list', async () => {
    mount(<Scheduling />, startServer('as=staff&rights=shifts.view'), '/scheduling');
    await waitFor(() => expect(screen.getAllByTestId('shift-tile').length).toBeGreaterThan(0));
    await settle();
    expect(asked('GET', /\/business-os\/employees(\?|$)/)).toHaveLength(0);
  });
});

// ── Payroll ──────────────────────────────────────────────────────────────────
describe('Payroll', () => {
  it('shows this month’s records by name, in cedis', async () => {
    mount(<Payroll />, startServer(), '/payroll');
    const register = await screen.findByTestId('payroll-register');
    expect(within(register).getByText('Ama Owusu')).toBeTruthy();
    expect(within(register).getAllByText(/^≈ -?GH₵ [\d,]+\.\d\d$/).length).toBeGreaterThan(5);
    expect(register.textContent).not.toMatch(/\$|USDC/);
  });

  it('failed records are a failure, not "No payroll runs" and not $0', async () => {
    mount(<Payroll />, startServer('fail=payroll'), '/payroll');
    expect(await screen.findByText(/the payroll records could not be loaded just now/i)).toBeTruthy();
    expect(screen.queryByTestId('payroll-register')).toBeNull();
  });

  it('offers paying out only when the server says it runs it', async () => {
    const open = mount(<Payroll />, startServer(), '/payroll');
    expect((await screen.findAllByRole('button', { name: /^Disburse/ })).length).toBeGreaterThan(1);
    open.unmount();

    mount(<Payroll />, startServer('money=closed'), '/payroll');
    await screen.findByTestId('payroll-register');
    expect(await screen.findByText(/paying them from here is not open yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Disburse/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Early wages' }));
    fireEvent.click((await screen.findAllByRole('button', { name: /^Early wages for / }))[0]);
    expect(await screen.findByText('Early wage status')).toBeTruthy();
    expect(screen.queryByTestId('withdraw-amount-input')).toBeNull();
  });

  it('offers no paying out when the server does not say', async () => {
    mount(<Payroll />, startServer('fail=config'), '/payroll');
    await screen.findByTestId('payroll-register');
    await settle();
    expect(asked('GET', /money-actions/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Disburse/ })).toBeNull();
  });

  it('staff with payroll.view only are not asked for early wage access', async () => {
    mount(<Payroll />, startServer('as=staff&rights=payroll.view'), '/payroll');
    await screen.findByTestId('payroll-register');
    await settle();
    expect(asked('GET', /\/ewa\//)).toHaveLength(0);
    expect(screen.queryByRole('tab', { name: 'Early wages' })).toBeNull();
  });
});

// ── Time off ─────────────────────────────────────────────────────────────────
describe('Time off', () => {
  it('shows the waiting requests by name', async () => {
    mount(<TimeOff />, startServer(), '/time-off');
    const cards = await screen.findAllByTestId('request-card');
    expect(cards.length).toBe(5);
    expect(cards.some((c) => within(c).queryByText('Akosua Asante'))).toBe(true);
  });

  it('a failed list is a failure, not "Nothing waiting"', async () => {
    mount(<TimeOff />, startServer('fail=timeoff'), '/time-off');
    expect(await screen.findByText(/the leave requests could not be loaded just now/i)).toBeTruthy();
    expect(screen.queryByText('Nothing waiting')).toBeNull();
  });

  it('staff with shifts.view only are not asked for the employee list or the feedback', async () => {
    mount(<TimeOff />, startServer('as=staff&rights=shifts.view'), '/time-off');
    await screen.findAllByTestId('request-card');
    await settle();
    expect(asked('GET', /\/business-os\/employees(\?|$)/)).toHaveLength(0);
    expect(asked('GET', /\/business-os\/feedback/)).toHaveLength(0);
  });

  const fileLeave = async (buttonName) => {
    fireEvent.click(await screen.findByRole('button', { name: buttonName }));
    fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2026-12-11' } });
  };

  it('staff who may not decide time off file it for themselves only: no one to pick, no one named', async () => {
    // employees.view lets them see the team, but filing for a colleague needs shifts.approve_timeoff.
    mount(<TimeOff />, startServer('as=staff&rights=shifts.view,employees.view'), '/time-off');
    await screen.findAllByTestId('request-card');
    await fileLeave('Request time off');
    expect(screen.queryByLabelText('For')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Request sent'));
    const [filed] = asked('POST', /\/business-os\/time-off$/);
    expect(filed.body).not.toHaveProperty('employeeId');
    expect(asked('POST', /\/employees\/time-off$/)).toHaveLength(0);
  });

  it('someone who may decide time off picks whom it is for', async () => {
    mount(<TimeOff />, startServer('as=staff&rights=shifts.view,employees.view,shifts.approve_timeoff'), '/time-off');
    await screen.findAllByTestId('request-card');
    await fileLeave('New request');
    const who = screen.getByLabelText('For');
    await waitFor(() => expect(who.querySelectorAll('option').length).toBeGreaterThan(2));
    const ama = [...who.querySelectorAll('option')].find((o) => o.textContent === 'Ama Owusu');
    fireEvent.change(who, { target: { value: ama.value } });
    fireEvent.click(screen.getByRole('button', { name: 'Add request' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Request added'));
    expect(asked('POST', /\/business-os\/time-off$/)[0].body.employeeId).toBe(ama.value);
  });

  it('feedback is given without naming the giver: the server takes it from who is asking', async () => {
    mount(<TimeOff />, startServer('as=staff&rights=shifts.view,employees.view,feedback.view,feedback.give'), '/time-off');
    fireEvent.click(await screen.findByRole('tab', { name: /Feedback/ }));
    const row = await waitFor(() => screen.getAllByTestId('rating-row').find((r) => r.textContent.includes('Ama Owusu')));
    fireEvent.click(row);
    fireEvent.click(await screen.findByRole('button', { name: 'Give feedback' }));
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Calm on a busy night.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Feedback sent'));
    const [given] = asked('POST', /\/business-os\/feedback$/);
    expect(given.body).not.toHaveProperty('fromEmployeeId');
    expect(given.body).toMatchObject({ rating: 5, comment: 'Calm on a busy night.' });
  });

  const openReviews = async () => {
    mount(<TimeOff />, startServer('as=staff&rights=shifts.view,employees.view,feedback.view,feedback.give'), '/time-off');
    fireEvent.click(await screen.findByRole('tab', { name: /Feedback/ }));
    await screen.findAllByTestId('rating-row');
  };
  const choose = (name) => fireEvent.click(screen.getAllByTestId('rating-row').find((r) => r.textContent.includes(name)));
  const review = async (text) => (await screen.findByText(new RegExp(text))).closest('[data-testid="review"]');

  it('anonymous feedback asks the server to hide the name, says so once it is kept, and shows no name', async () => {
    await openReviews();
    choose('Ama Owusu');
    fireEvent.click(await screen.findByRole('button', { name: 'Give feedback' }));
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Shares tips fairly.' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Give this anonymously' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Feedback sent anonymously'));
    expect(asked('POST', /\/business-os\/feedback$/)[0].body).toMatchObject({ isAnonymous: true });
    expect(within(await review('Shares tips fairly')).getByText('Anonymous')).toBeTruthy();
  });

  it('a server that does not confirm the choice is never reported as anonymous', async () => {
    await openReviews();
    const inner = window.fetch;
    window.fetch = async (input, init = {}) => (init.method === 'POST'
      ? new Response(JSON.stringify({ success: true, feedback: { id: 'x' } }), { status: 201, headers: { 'content-type': 'application/json' } })
      : inner(input, init));
    vi.stubGlobal('fetch', window.fetch);
    choose('Ama Owusu');
    fireEvent.click(await screen.findByRole('button', { name: 'Give feedback' }));
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Shares tips fairly.' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Give this anonymously' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/did not confirm/)));
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('an older review whose choice was never recorded is not called anonymous and names no one', async () => {
    await openReviews();
    const rows = screen.getAllByTestId('rating-row');
    let older;
    for (const row of rows) {
      fireEvent.click(row);
      await waitFor(() => expect(screen.queryAllByTestId('review').length + screen.queryAllByText('No reviews yet', { selector: 'h3, .i-empty *' }).length).toBeGreaterThan(0));
      older = screen.queryByText(/Carried the Saturday lunch rush/);
      if (older) break;
    }
    expect(within(older.closest('[data-testid="review"]')).getByText('Name not shown')).toBeTruthy();
  });
});
