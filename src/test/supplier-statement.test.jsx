import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';
import RetailSuppliers from '@/components/commerce/RetailSuppliers';
import { amountInput, balanceDifference, cedis, decimal, supplierRecords } from '@/components/commerce/supplierRecords';

const { request, auth, rights } = vi.hoisted(() => ({ request: vi.fn(), auth: {}, rights: {} }));
vi.mock('@/lib/apiCore', async (original) => ({ ...await original(), request }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => rights }));
vi.mock('@/components/commerce/retailQueries', () => ({ useRetailClient: () => ({}) }));

const entry = {
  supplierId: 's1', id: 'invoice1', kind: 'INVOICE', amountGhs: '20.10',
  createdAt: '2026-12-20T12:00:00Z', reference: 'Invoice 22', requestId: 'uuid1',
};
const answer = (changes = {}) => ({
  success: true,
  statement: {
    supplierId: 's1', billedGhs: '20.10', outstandingGhs: '20.10', paidGhs: '0.00',
    entries: [entry], hasMore: false, ...changes,
  },
});
const query = { isSuccess: true, data: { suppliers: [{ id: 's1', name: 'Ama Goods' }] } };
const uuid = n => 'fdde8658-21cf-443c-b840-a02f5bc89f' + n;
const recent = Array.from({ length: 50 }, (_, i) => ({
  ...entry, amountGhs: '1.00', id: uuid(99 - i), requestId: 'recent-' + i, reference: 'Bill ' + i,
}));
const first = () => answer({
  billedGhs: '70.10', outstandingGhs: '70.10', entries: recent, hasMore: true, nextCursor: uuid(50),
});
const last = (changes = {}) => answer({
  billedGhs: '70.10', outstandingGhs: '70.10', nextCursor: null,
  entries: [{ ...entry, createdAt: '2026-11-19T12:00:00Z' }], ...changes,
});

async function loadOlder(response) {
  request.mockResolvedValueOnce(first()).mockResolvedValueOnce(response);
  const repaint = mount();
  click('Statement for Ama Goods');
  fireEvent.click(await screen.findByText('Latest 50 entries'));
  click('Load older entries');
  return repaint;
}
const button = (name) => screen.getByRole('button', { name });
const click = (name) => fireEvent.click(button(name));
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function mount() {
  const client = new QueryClient();
  const view = () => (
    <QueryClientProvider client={client}>
      <LazyMotion features={domAnimation}><RetailSuppliers query={query} canManage /></LazyMotion>
    </QueryClientProvider>
  );
  const wrapper = render(view());
  return () => wrapper.rerender(view());
}

async function open() {
  request.mockResolvedValueOnce(answer());
  const repaint = mount();
  click('Statement for Ama Goods');
  await screen.findByText('Outstanding');
  return repaint;
}

async function review() {
  const repaint = await open();
  click('Record payment');
  type('Amount in cedis', '0.10');
  type('Payment reference', '  Cash 33  ');
  click('Review');
  return repaint;
}

beforeEach(() => {
  request.mockReset();
  Object.assign(auth, { bizProfile: { id: 'biz1' }, user: { id: 'u1' }, isAdminView: false, actsAsOwner: false });
  Object.assign(rights, { status: 'resolved', hasPermission: (key) => key === 'retail.manage' });
});
afterEach(cleanup);

describe('supplier statements', () => {
  it('compares the complete balance without storing or posting any amount, even on a legacy partial list', async () => {
    request.mockResolvedValueOnce(answer({ hasMore: true, billedGhs: '70.10', outstandingGhs: '70.10', entries: recent }));
    mount();
    click('Statement for Ama Goods');
    fireEvent.click(await screen.findByText('Latest 50 entries'));
    expect(screen.queryByText('Load older entries')).toBeNull();
    click('Compare balances');
    const field = 'Supplier balance in cedis';
    expect(screen.getByText(/Nothing is saved or paid/)).toBeTruthy();
    for (const [amount, phrase] of [['70.11', 'GH₵ 0.01 more due'], ['70.09', 'GH₵ 0.01 less due'],
      ['0', 'GH₵ 70.10 less due'], ['70.1', 'Balances match']]) {
      type(field, amount);
      expect(screen.getByRole('status')).toHaveTextContent(phrase);
    }
    for (const amount of ['-7', '0.001', '7e1', '1'.repeat(25)]) {
      type(field, amount);
      expect(screen.getByRole('status')).toHaveTextContent('Enter zero');
    }
    click('Close comparison');
    click('Compare balances');
    expect(screen.getByLabelText(field)).toHaveValue('');
    type(field, '70.10');
    click('Close statement');
    expect(screen.queryByLabelText(field)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('loads the 51st entry only on request, bound to the active business with no extra writes', async () => {
    await loadOlder(last());
    // A fast response can append the row before the sheet finishes opening.
    await waitFor(() => expect(screen.getByText('Invoice 22')).toBeVisible());
    expect(screen.getByText('Bill 49')).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(51);
    expect(screen.queryByText('Load older entries')).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]).toEqual(['/api/business-os/retail/suppliers/s1/statement?cursor=' + uuid(50),
      expect.objectContaining({ cache: 'no-store', headers: { 'x-azaman-business': 'biz1' } })]);
  });

  it('withdraws stale totals even when a new payment and invoice leave the balance unchanged', async () => {
    await loadOlder(last({ billedGhs: '71.10', paidGhs: '1.00' }));
    expect(await screen.findByText(/could not confirm older entries/i)).toBeVisible();
    expect(screen.queryByText('Compare balances')).toBeNull();
    expect(screen.queryByText('Record payment')).toBeNull();
    request.mockResolvedValueOnce(answer());
    click('Refresh statement');
    await screen.findByText('Outstanding');
    expect(screen.queryByText('Bill 49')).toBeNull();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('refuses mixed statements, repeated entries, newer entries, invalid cursors and non-reconciling totals', async () => {
    const api = supplierRecords('biz1', 's1');
    request.mockResolvedValueOnce(first());
    const previous = await api.read({});
    for (const changes of [
      { supplierId: 's2' }, { entries: [{ ...entry, id: uuid(90) }] }, { entries: [] },
      { entries: [{ ...entry, createdAt: '2027-01-02T00:00:00Z' }] },
      { entries: [{ ...entry, id: 'ffde8658-21cf-443c-b840-a02f5bc89f01' }] },
      { entries: [{ ...entry, amountGhs: '20.00' }] },
      { hasMore: true, nextCursor: 'another-entry' }, { nextCursor: 'invoice1' },
    ]) {
      request.mockResolvedValueOnce(last(changes));
      await expect(api.read({ previous })).rejects.toThrow();
    }
  });

  it('cancels a pending continuation and removes the local comparison on loss of permission', async () => {
    const repaint = await loadOlder(new Promise(() => {}));
    click('Compare balances');
    type('Supplier balance in cedis', '70.10');
    expect(screen.getByRole('status')).toHaveTextContent('Balances match');
    const signal = request.mock.calls[1][1].signal;
    rights.hasPermission = () => false;
    repaint();
    expect(signal.aborted).toBe(true);
    expect(screen.queryByText(/Balances match/)).toBeNull();
    expect(screen.queryByText('Bill 49')).toBeNull();
  });

  it('withdraws the whole record when the server refuses an older page', async () => {
    request.mockResolvedValueOnce(first()).mockRejectedValueOnce({ statusCode: 403 });
    mount();
    click('Statement for Ama Goods');
    fireEvent.click(await screen.findByText('Latest 50 entries'));
    click('Load older entries');
    await screen.findByText(/retail.manage/);
    expect(screen.queryByText('Bill 49')).toBeNull();
    expect(screen.queryByText('Outstanding')).toBeNull();
    expect(screen.queryByText('Refresh statement')).toBeNull();
  });

  it('scopes the statement to the active shop and shows available history only on demand', async () => {
    await open();
    expect(request).toHaveBeenCalledWith('/api/business-os/retail/suppliers/s1/statement',
      expect.objectContaining({ headers: { 'x-azaman-business': 'biz1' }, cache: 'no-store' }));
    expect(screen.getByText('GH₵ 0.00')).toBeTruthy();
    fireEvent.click(screen.getByText('Statement entries'));
    await waitFor(() => expect(screen.getByText('Invoice 22')).toBeVisible());
    expect(screen.queryByText('Edit supplier')).toBeNull();
  });

  it('hides financial records from read-only, unresolved and scoped admin sessions', () => {
    const repaint = mount();
    for (const [allowed, status, admin, testing] of [
      [false, 'resolved', false, false], [true, 'unavailable', false, false],
      [true, 'resolved', true, false], [true, 'resolved', false, true],
    ]) {
      Object.assign(rights, { hasPermission: () => allowed, status });
      Object.assign(auth, { isAdminView: admin, actsAsOwner: testing });
      repaint();
      expect(screen.queryByText('Statement')).toBeNull();
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('withdraws an unsubmitted review when access is lost', async () => {
    const repaint = await review();
    rights.hasPermission = () => false;
    repaint();
    expect(screen.queryByText('Cash 33')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not offer payments against zero or invent a balance for an invalid statement', async () => {
    request.mockResolvedValueOnce(answer({ billedGhs: '0.00', outstandingGhs: '0.00', entries: [] }));
    mount();
    click('Statement for Ama Goods');
    await screen.findByText('No entries yet');
    expect(screen.queryByText('Record payment')).toBeNull();
    for (const row of [{ outstandingGhs: null }, { billedGhs: '4.00' }, { supplierId: 's2' }, { entries: [{}] }]) {
      request.mockResolvedValueOnce(answer(row));
      await expect(supplierRecords('biz1', 's1').read({})).rejects.toThrow();
    }
  });

  it('rejects overpayments, missing references and extra decimal places', async () => {
    await open();
    click('Record payment');
    type('Amount in cedis', '20.10');
    expect(button('Review')).toBeDisabled();
    type('Payment reference', 'Ref1');
    expect(button('Review')).toBeEnabled();
    for (const value of ['0', '-1', '1.111', '20.11', '1e1', '12345678901']) {
      type('Amount in cedis', value);
      expect(button('Review')).toBeDisabled();
    }
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('keeps exact amounts beyond the safe integer range', () => {
    expect(decimal(amountInput('00002.1'))).toBe('2.10');
    expect(cedis(9007199254740993n)).toBe('GH₵ 90,071,992,547,409.93');
    expect(balanceDifference('90071992547409.92', 9007199254740993n)).toBe(-1n);
    expect(balanceDifference('90071992547409.94', 9007199254740993n)).toBe(1n);
  });

  it('reviews, locks the retry to the same payload and confirms only a matching receipt', async () => {
    await review();
    expect(screen.getByText('GH₵ 20.00')).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    request.mockRejectedValueOnce(new Error('timeout'));
    click('Record payment');
    await screen.findByText('Retry same entry');
    expect(screen.queryByText('Edit')).toBeNull();
    const sent = request.mock.calls[1][1];
    const recorded = JSON.parse(sent.body);
    expect(sent.method).toBe('POST');
    expect(sent.headers).toEqual({ 'x-azaman-business': 'biz1' });
    expect(recorded).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/i), kind: 'PAYMENT',
      reference: 'Cash 33', amountGhs: '0.10', expectedOutstandingGhs: '20.10',
      expectedBilledGhs: '20.10', expectedPaidGhs: '0.00',
    });
    request.mockResolvedValueOnce({ success: true, entry });
    click('Retry same entry');
    await screen.findByText('Retry same entry');
    expect(screen.queryByText(/Recorded payment/)).toBeNull();
    const receipt = { ...entry, ...recorded, id: 'payment1' };
    request.mockResolvedValueOnce({ success: true, entry: receipt })
      .mockResolvedValueOnce(answer({ paidGhs: '0.10', outstandingGhs: '20.00', entries: [receipt, entry] }));
    click('Retry same entry');
    await screen.findByText('Recorded payment Cash 33 for GH₵ 0.10.');
    await screen.findByText('Outstanding');
    expect(request.mock.calls[2][1]).toEqual(sent);
    expect(request.mock.calls[3][1]).toEqual(sent);
    expect(request).toHaveBeenCalledTimes(5);
  });

  it('requires a new review with the fresh balance after a conflict', async () => {
    await open();
    click('Record invoice');
    type('Amount in cedis', '0.20');
    type('Invoice reference', 'INV7');
    click('Review');
    expect(screen.getByText('GH₵ 20.30')).toBeTruthy();
    request.mockRejectedValueOnce({ statusCode: 409, code: 'BALANCE_CHANGED' })
      .mockResolvedValueOnce(answer({ billedGhs: '21.00', outstandingGhs: '21.00',
        entries: [{ ...entry, id: 'invoice2', requestId: 'uuid2', reference: 'Invoice 23', amountGhs: '0.90' }, entry] }));
    click('Record invoice');
    await screen.findByText('Check statement');
    expect(screen.queryByText('Retry same entry')).toBeNull();
    click('Check statement');
    await waitFor(() => expect(screen.getAllByText('GH₵ 21.00')).toHaveLength(2));
    expect(screen.queryByText('INV7')).toBeNull();
  });

  it.each([401, 403])('withdraws a receipt when the confirmation refresh returns %i', async (statusCode) => {
    await review();
    request.mockImplementationOnce(async (_, options) => ({
      success: true, entry: { ...entry, ...JSON.parse(options.body), id: 'payment1' },
    })).mockRejectedValueOnce({ statusCode });
    click('Record payment');
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    await screen.findByText(statusCode === 401 ? 'Sign in again to view this statement.' : /retail.manage/);
    expect(screen.queryByText(/Cash 33/)).toBeNull();
    expect(screen.queryByText('Outstanding')).toBeNull();
    expect(screen.queryByText('Retry same entry')).toBeNull();
  });

  it('withdraws a receipt and all newer entries when an older page is denied', async () => {
    await review();
    request.mockImplementationOnce(async (_, options) => ({
      success: true, entry: { ...entry, ...JSON.parse(options.body), id: 'payment1' },
    })).mockResolvedValueOnce(first()).mockRejectedValueOnce({ statusCode: 403 });
    click('Record payment');
    await screen.findByText(/Recorded payment Cash 33/);
    fireEvent.click(await screen.findByText('Latest 50 entries'));
    click('Load older entries');
    await screen.findByText(/retail.manage/);
    expect(screen.queryByText(/Cash 33/)).toBeNull();
    expect(screen.queryByText('Outstanding')).toBeNull();
    expect(screen.queryByText('Record invoice')).toBeNull();
  });

  it('does not offer a retry or disclose the statement after a refusal', async () => {
    await review();
    request.mockRejectedValueOnce({ statusCode: 403 });
    click('Record payment');
    await screen.findByText(/retail.manage/);
    expect(screen.queryByText('Cash 33')).toBeNull();
    expect(screen.queryByText('Check statement')).toBeNull();
  });
});
