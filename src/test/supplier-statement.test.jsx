import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';
import RetailSuppliers from '@/components/commerce/RetailSuppliers';
import { amountInput, cedis, decimal, supplierRecords } from '@/components/commerce/supplierRecords';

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
      .mockResolvedValueOnce(answer({ billedGhs: '21.00', outstandingGhs: '21.00' }));
    click('Record invoice');
    await screen.findByText('Check statement');
    expect(screen.queryByText('Retry same entry')).toBeNull();
    click('Check statement');
    await waitFor(() => expect(screen.getAllByText('GH₵ 21.00')).toHaveLength(2));
    expect(screen.queryByText('INV7')).toBeNull();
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
