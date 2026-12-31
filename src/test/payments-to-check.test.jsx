// "Payments to check" against a stand-in that answers as the server does
// (e2e/standin/payments.js): one list for every kind of bill, one answer that
// shows only once the server has it, and a plain word when somebody was faster.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { paymentsStandIn } from '../../e2e/standin/payments';

const here = vi.hoisted(() => ({ request: vi.fn(), auth: {}, holds: () => true }));
const said = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({ ...(await original()), request: (...a) => here.request(...a) }));
vi.mock('@/lib/toast', () => ({ toast: said, ToastHost: () => null }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => here.auth }));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => ({ hasPermission: here.holds, isOwner: here.auth.isOwner, status: 'resolved' }) }));

import PaymentsToCheck from '@/pages/PaymentsToCheck';
import { PaymentLine, TablePayments } from '@/components/payments/PaymentLink';
import { answeredBy, compare, stateOf, typedAmount } from '@/lib/directPayments';

let server;
let asked;

/** @param {{query?: string, rights?: string[]|null, type?: string, empty?: boolean, before?: (path: string, options: any) => any}} how */
function serve({ query = '', rights = null, type = 'RESTAURANT', empty = false, before = () => undefined } = {}) {
  const isOwner = rights === null;
  here.holds = (right) => isOwner || [].concat(right).some((one) => rights.includes(one));
  here.auth = { user: { id: isOwner ? 20 : 41 }, isOwner, isAdminView: false, bizProfile: { id: 'biz-1', businessName: 'Chef Abby Kitchen', business_type: type } };
  server = paymentsStandIn(new URLSearchParams(query), { user: here.auth.user, isOwner, isAdmin: false, bizProfile: here.auth.bizProfile, type, empty, holds: here.holds });
  asked = [];
  here.request.mockImplementation(async (path, options = {}) => {
    const verb = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : null;
    asked.push({ verb, path, body });
    const instead = await before(path, { verb, body });
    if (instead) throw Object.assign(new Error(instead.message), instead);
    const [plain] = path.split('?');
    for (const route of server.routes) {
      const match = verb === route.verb && plain.match(route.pattern);
      if (!match) continue;
      const answer = route.answer(match, body, path);
      if (answer.status >= 400) throw Object.assign(new Error(answer.body.message), { statusCode: answer.status, code: answer.body.code });
      return options.asBlob ? new Blob([answer.text], { type: answer.contentType }) : structuredClone(answer.body);
    }
    throw Object.assign(new Error('No such route'), { statusCode: 404 });
  });
}
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const open = (address = '/payments') => render(
  <QueryClientProvider client={client()}><MemoryRouter initialEntries={[address]}>
    <Routes><Route path="/payments" element={<PaymentsToCheck />} /><Route path="/payments/:kind/:id" element={<PaymentsToCheck />} /></Routes>
  </MemoryRouter></QueryClientProvider>,
);
const row = (kind) => server.rows.find((r) => r.kind === kind && r.state === 'WAITING');
const press = (name, where = screen) => fireEvent.click(where.getByRole('button', { name }));
const dialog = async () => within(await screen.findByRole('dialog'));
const posts = () => asked.filter((a) => a.verb === 'POST');
const openOne = async (payment, slug) => { open(`/payments/${slug}/${payment.id}`); await screen.findByRole('button', { name: 'Yes, it came' }); };

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:proof');
  URL.revokeObjectURL = vi.fn();
});
beforeEach(() => serve());
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('the list', () => {
  it('holds every kind of bill that waits, the longest waiting first, with a count from the server', async () => {
    open();
    const list = await screen.findByRole('list', { name: 'To check' });
    const names = within(list).getAllByRole('link').map((a) => a.getAttribute('href').split('/')[2]);
    expect(names).toEqual(['invoice', 'order', 'table-part', 'table']);
    expect(await screen.findByText('4 wait for your answer')).toBeTruthy();
    // Exact amounts as the server sent them, and the one that is not right says so.
    expect(within(list).getByText('GH₵ 184.50')).toBeTruthy();
    expect(within(list).getByText('GH₵ 2.00 less')).toBeTruthy();
  });

  it('asks for the answered ones newest first', async () => {
    open();
    await screen.findByRole('list', { name: 'To check' });
    fireEvent.click(screen.getByText('Answered'));
    const list = await screen.findByRole('list', { name: 'Answered' });
    expect(within(list).getAllByRole('link')).toHaveLength(3);
    expect(asked.some((a) => /status=ANSWERED&sort=newest/.test(a.path))).toBe(true);
  });

  it('says that nothing waits only when the server said so', async () => {
    serve({ before: (path) => (path.includes('/business/') ? { message: 'Down', statusCode: 503 } : undefined) });
    open();
    await waitFor(() => expect(screen.getByTestId('payments-failed')).toBeTruthy(), { timeout: 4000 });
    expect(screen.queryByText('Nothing to check')).toBeNull();
    cleanup();
    serve({ empty: true });
    open();
    expect(await screen.findByText('Nothing to check')).toBeTruthy();
  });

  it('tells somebody without the right who to ask, and shows no payment', async () => {
    serve({ rights: ['products.view'] });
    open();
    expect(await screen.findByText('Not open to you')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows staff the kinds of bill their right is for', async () => {
    serve({ rights: ['orders.manage'] });
    open();
    const list = await screen.findByRole('list', { name: 'To check' });
    expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href').split('/')[2])).toEqual(['table-part', 'table']);
  });
});

describe('one payment', () => {
  it('puts sent beside due, says where it was paid to, and opens the proof in full', async () => {
    const payment = row('TABLE_SHARE');
    await openOne(payment, 'table-part');
    expect(screen.getByText('Customer says they sent')).toBeTruthy();
    expect(screen.getByText('GH₵ 2.00 less than is due')).toBeTruthy();
    expect(screen.getByText('024 000 0001')).toBeTruthy();
    expect(screen.getByText(/MAKOLA TRADING, MTN MoMo/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /Proof of payment from .* Open it full size/ }));
    expect((await dialog()).getByAltText(/Proof of payment from/).getAttribute('src')).toBe('blob:proof');
  });

  it('says so when the customer paid to details the shop has since changed', async () => {
    await openOne(row('ORDER'), 'order');
    expect(screen.getByText('020 000 0007')).toBeTruthy();
    expect(screen.getByText(/your older details/)).toBeTruthy();
  });

  it('is marked as come only after the server said so', async () => {
    const payment = row('TABLE');
    let letGo;
    serve({ before: (path, { verb }) => (verb === 'POST' ? new Promise((r) => { letGo = () => r(undefined); }) : undefined) });
    await openOne(payment, 'table');
    press('Yes, it came');
    const form = await dialog();
    expect(form.getByText('GH₵ 184.50')).toBeTruthy();
    press('Yes, it came', form);
    expect(await form.findByRole('button', { name: 'Saving…' })).toBeTruthy();
    expect(screen.queryByText('Money came')).toBeNull();
    expect(said.go).not.toHaveBeenCalled();
    await waitFor(() => expect(letGo).toBeTypeOf('function'));
    letGo();
    expect((await screen.findAllByText('Money came')).length).toBeGreaterThan(0);
    expect(posts()).toEqual([{ verb: 'POST', path: `/api/external-payments/bills/TABLE/${payment.id}/review`, body: { version: 1, type: 'CONFIRM', received: '184.50', checkedExternally: true, method: 'MOMO' } }]);
    expect(said.go).toHaveBeenCalledWith('The money came', expect.anything());
    // The next one is offered, not opened by itself.
    expect(await screen.findByRole('button', { name: /^Next to check: / })).toBeTruthy();
  });

  it('sends the reason the customer reads when it did not come', async () => {
    await openOne(row('TABLE'), 'table');
    press('It did not come');
    const form = await dialog();
    fireEvent.click(form.getByLabelText('Something else'));
    expect(form.getByRole('button', { name: 'Tell the customer' }).disabled).toBe(true);
    fireEvent.change(form.getByLabelText(/What is wrong/), { target: { value: '  This is last  week. ' } });
    press('Tell the customer', form);
    expect(await screen.findByText(/This is last week\./)).toBeTruthy();
    expect(posts()[0].body).toEqual({ version: 1, type: 'PROBLEM', reason: 'OTHER', note: 'This is last week.' });
  });

  it('works out less and more from the amount typed, and refuses what is not an amount', async () => {
    await openOne(row('TABLE_SHARE'), 'table-part');
    press('Wrong amount');
    const form = await dialog();
    const send = () => form.getByRole('button', { name: 'Tell the customer' });
    const amount = form.getByLabelText(/How much came/);
    for (const wrong of ['', 'abc', '0', '62', '60.555']) {
      fireEvent.change(amount, { target: { value: wrong } });
      expect(send().disabled, wrong).toBe(true);
    }
    fireEvent.change(amount, { target: { value: '60' } });
    expect(form.getByText(/GH₵ 2\.00 is still missing/)).toBeTruthy();
    fireEvent.click(send());
    expect(await screen.findByText('Only GH₵ 60.00 came.')).toBeTruthy();
    expect(posts()[0].body).toEqual({ version: 1, type: 'PROBLEM', reason: 'LESS', received: '60.00' });
  });

  it('tells a second person who answered first, and does not claim their answer', async () => {
    serve({ query: 'race=1' });
    const payment = row('TABLE');
    await openOne(payment, 'table');
    press('It did not come');
    press('Tell the customer', await dialog());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/^Kwame Nkansah already answered this, .*: the money came\.$/);
    expect(said.go).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yes, it came' })).toBeNull();
  });

  it('claims nothing when no answer came back', async () => {
    serve({ before: (path, { verb }) => (verb === 'POST' ? { message: 'Failed to fetch' } : undefined) });
    await openOne(row('TABLE'), 'table');
    press('Yes, it came');
    press('Yes, it came', await dialog());
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not confirm that your answer was saved/);
    expect(screen.queryByText('Money came')).toBeNull();
    expect(said.go).not.toHaveBeenCalled();
  });

  it('writes down a part that was sent back, and never more than came', async () => {
    const paid = server.rows.find((r) => r.state === 'PAID');
    open(`/payments/order/${paid.id}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Give money back' }));
    const form = await dialog();
    expect(form.getByText(/Azaman does not move this money/)).toBeTruthy();
    const amount = form.getByLabelText(/How much you sent/);
    fireEvent.change(amount, { target: { value: '96.51' } });
    expect(form.getByText('You can give back at most GH₵ 96.50.')).toBeTruthy();
    expect(form.getByRole('button', { name: 'I sent it' }).disabled).toBe(true);
    fireEvent.change(amount, { target: { value: '20' } });
    fireEvent.change(form.getByLabelText(/Transaction ID or reference/), { target: { value: ' 7788 ' } });
    press('I sent it', form);
    expect(await screen.findByText('Money back: GH₵ 20.00')).toBeTruthy();
    expect(screen.getByText('On its way')).toBeTruthy();
    expect(posts()[0]).toMatchObject({ path: `/api/external-payments/bills/ORDER/${paid.id}/refund/sent`, body: { version: 1, amount: '20.00', method: 'MOMO', reference: '7788' } });
    expect(posts()[0].body.sentOn).toMatch(/^\d{4}-\d\d-\d\d$/);
  });

  it('asks what happens with money that came for a bill already closed', async () => {
    serve({ type: 'RETAIL' });
    await openOne(server.rows.find((r) => r.closed), 'order');
    expect(screen.getByText(/Someone else has bought this item since/)).toBeTruthy();
    press('Yes, it came');
    const form = await dialog();
    expect(form.getByRole('button', { name: 'Yes, it came' }).disabled).toBe(true);
    fireEvent.click(form.getByLabelText('I will send the money back'));
    press('Yes, it came', form);
    expect(await screen.findByText('Money back: GH₵ 120.00')).toBeTruthy();
    expect(posts()[0].body.then).toBe('REFUND');
  });

  it('says plainly when a payment is not open to this person', async () => {
    serve({ rights: ['orders.manage'] });
    open(`/payments/invoice/${row('INVOICE').id}`);
    expect(await screen.findByText('This payment is not open to you')).toBeTruthy();
  });
});

describe('from a bill to its payment', () => {
  const show = (node) => render(<QueryClientProvider client={client()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);

  it('leads from a bill, and says nothing for a bill without one', async () => {
    const payment = row('INVOICE');
    show(<><PaymentLine kind="INVOICE" id={payment.id} /><PaymentLine kind="INVOICE" id="none" /></>);
    const link = await screen.findByRole('link', { name: 'Check this payment' });
    expect(link.getAttribute('href')).toBe(`/payments/invoice/${payment.id}`);
    const line = screen.getByTestId(`payment-line-${payment.id}`);
    expect(line.textContent).toMatch(/Reported amount/);
    expect(line.textContent).not.toMatch(/paid to you/i);
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('asks once for all the parts of a table', async () => {
    const share = row('TABLE_SHARE');
    show(<TablePayments tab={{ id: 'tab-1', sharedBill: { shares: [{ id: share.id }, { id: 's2' }, { id: 's3' }] } }} />);
    expect(await screen.findByRole('link', { name: /^Open the payment of / })).toBeTruthy();
    expect(screen.getByTestId(`payment-line-${share.id}`).textContent).not.toMatch(/paid to you/i);
    expect(asked).toHaveLength(1);
    expect(asked[0].path).toContain('kind=TABLE_SHARE&ids=');
  });
});

describe('the words and the sums', () => {
  it('keeps amounts exact', () => {
    expect(typedAmount('1,234.5')).toBe('1234.50');
    expect(typedAmount('0')).toBeNull();
    expect(typedAmount('-5')).toBeNull();
    expect(compare('0.30', '0.10')).toEqual({ side: 'MORE', by: 'GH₵ 0.20' });
    expect(compare(null, '0.10')).toBeNull();
  });

  it('names you when it was you, and never a state it does not know as paid', () => {
    const payment = { state: 'PAID', attempts: [{ reviewedAt: null, reviewedBy: { id: 20, name: 'Abena' }, problem: null }] };
    expect(answeredBy(payment, 20, String)).toBe('You already answered this: the money came.');
    expect(stateOf({ state: 'NEW_STATE' }).label).toBe('Unknown');
  });
});
