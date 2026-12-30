import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RetailPurchaseOrders from '@/components/commerce/RetailPurchaseOrders';
import { usePurchaseOrders } from '@/components/commerce/retailQueries';

const request = vi.fn();
let workplace = 'one';
vi.mock('@/lib/apiCore', () => ({ request: (...args) => request(...args) }));
vi.mock('@/lib/api', () => ({ productsFor: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({
  useAuth: () => ({ bizProfile: { id: workplace }, user: { id: 'clerk' } }),
}));

const order = (id, status = 'SUBMITTED') => ({
  id, poNumber: id, status, supplier: { name: id + ' supplier' },
  items: [{ id: id + '-row', productId: 'item', productName: 'Soap', quantity: 1 }],
});
const page = (purchaseOrders, olderOpenCursor = null) => ({ success: true, purchaseOrders, olderOpenCursor });
const first = {
  ...page([order('Recent')], 'A+B/C='),
  incomingUnits: { item: 10 }, submittedUnits: { item: 8 },
};

function Orders() {
  const orders = usePurchaseOrders(true);
  return (
    <>
      <output data-testid="incoming">{orders.data?.incomingUnits?.item}</output>
      <output data-testid="submitted">{orders.data?.submittedUnits?.item}</output>
      <RetailPurchaseOrders query={orders} suppliers={{}} catalogue={{}} canManage />
    </>
  );
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => <QueryClientProvider client={client}><Orders /></QueryClientProvider>;
  const display = render(view());
  return {
    client,
    switchTo: (id) => { workplace = id; display.rerender(view()); },
  };
}

const more = () => screen.findByRole('button', { name: 'Show earlier open orders' });
const receive = (name) => screen.findByRole('button', { name: 'Receive ' + name });
afterEach(() => { cleanup(); request.mockReset(); workplace = 'one'; });

describe('earlier open purchase orders', () => {
  it('keeps the opening ledger, scopes and encodes the cursor and shows each delivery once', async () => {
    request.mockResolvedValueOnce(first).mockResolvedValueOnce({
      ...page([order('Recent'), order('Older', 'DRAFT')]), incomingUnits: { item: 9 },
    });
    mount();
    fireEvent.click(await more());
    expect(await receive('Older')).toBeInTheDocument();
    expect(request).toHaveBeenLastCalledWith('/api/business-os/retail/purchase-orders?openBefore=A%2BB%2FC%3D',
      { headers: { 'x-azaman-business': 'one' } });
    expect(screen.getAllByText('Recent supplier')).toHaveLength(1);
    expect(screen.getByTestId('incoming')).toHaveTextContent('10');
    expect(screen.getByTestId('submitted')).toHaveTextContent('8');
    expect(screen.queryByText('Show earlier open orders')).toBeNull();
  });

  it.each([
    page([order('Repeat')], 'A+B/C='),
    page([order('Invalid')], '  '),
    page([order('Invalid')], { before: 'yesterday' }),
    page([order('Closed', 'RECEIVED')]),
    { success: true, purchaseOrders: [order('Ignored')] },
  ])('rejects a broken page and retries from the last verified cursor', async (invalid) => {
    request.mockResolvedValueOnce(first).mockResolvedValueOnce(invalid).mockResolvedValueOnce(page([order('Older')]));
    mount();
    fireEvent.click(await more());
    expect(await screen.findByText(/Earlier open orders could not be loaded/)).toBeInTheDocument();
    expect(await receive('Recent')).toBeInTheDocument();
    expect(screen.queryByText(invalid.purchaseOrders[0].supplier.name)).toBeNull();
    fireEvent.click(await more());
    expect(await receive('Older')).toBeInTheDocument();
    expect(request.mock.calls[2]).toEqual(request.mock.calls[1]);
  });

  it('does not silently complete a multi-page cycle', async () => {
    request.mockResolvedValueOnce(first).mockResolvedValueOnce(page([order('Older')], 'B'))
      .mockResolvedValueOnce(page([order('Loop')], first.olderOpenCursor));
    mount();
    fireEvent.click(await more());
    await receive('Older');
    fireEvent.click(await more());
    expect(await screen.findByText(/purchase orders could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText('Show earlier open orders')).toBeNull();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each([401, 403])('removes the open dialog and previous pages on a %i refresh', async (statusCode) => {
    request.mockResolvedValueOnce(first).mockResolvedValueOnce(page([order('Older')]))
      .mockRejectedValueOnce(Object.assign(new Error('Denied'), { statusCode }));
    const { client } = mount();
    fireEvent.click(await more());
    fireEvent.click(await receive('Older'));
    expect(await screen.findByTestId('po-what-came')).toBeInTheDocument();
    await act(async () => { await client.invalidateQueries({ queryKey: ['retail'] }); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByTestId('retail-purchase-orders')).toBeNull();
    expect(screen.getByTestId('incoming')).toBeEmptyDOMElement();
    expect(screen.queryByText('Make purchase order')).toBeNull();
  });

  it('never carries an open receipt between workplaces, even with the same order id', async () => {
    request.mockResolvedValueOnce(first).mockResolvedValueOnce(page([order('Recent')]));
    const { switchTo } = mount();
    fireEvent.click(await receive('Recent'));
    expect(await screen.findByTestId('po-what-came')).toBeInTheDocument();
    switchTo('two');
    expect(await receive('Recent')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(request).toHaveBeenLastCalledWith('/api/business-os/retail/purchase-orders',
      { headers: { 'x-azaman-business': 'two' } });
  });

  it('withdraws the receipt controls when the server refuses a write', async () => {
    request.mockResolvedValueOnce(first).mockRejectedValueOnce(Object.assign(new Error('Denied'), { statusCode: 403 }));
    mount();
    fireEvent.click(await receive('Recent'));
    fireEvent.click(await screen.findByRole('button', { name: 'Receive and add to stock' }));
    expect(await screen.findByText(/retail.manage/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('retail-purchase-orders')).toBeNull();
  });
});
