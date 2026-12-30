import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RetailPurchaseOrders from '@/components/commerce/RetailPurchaseOrders';

const update = vi.fn();
const notify = vi.fn();
vi.mock('@/lib/marketplaceApi', () => ({ retailApiFor: () => ({ updatePurchaseOrder: (...args) => update(...args) }) }));
vi.mock('@/lib/toast', () => ({ toast: { go: (...args) => notify(...args) } }));

const branch = { locationId: 'osu', locationName: 'Osu' };
const rice = { id: 'item1', productId: 'p', productName: 'Rice', quantity: 3, unitsPerPack: 6, receiptTrace: branch };
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (line, canManage = true) => (
    <QueryClientProvider client={client}>
      <RetailPurchaseOrders
        query={{ data: { purchaseOrders: [{ id: 'po', poNumber: 'ABC', status: 'SUBMITTED', items: [line] }] } }}
        suppliers={{}} catalogue={{}} canManage={canManage}
      />
    </QueryClientProvider>
  );
  const view = render(page(rice));
  fireEvent.click(screen.getByRole('button', { name: 'Receive ABC' }));
  return (line, access) => view.rerender(page(line, access));
}

const submit = () => screen.getByRole('button', { name: 'Receive and add to stock' });
const result = { success: true, purchaseOrder: { id: 'po', status: 'RECEIVED' } };

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('the supplier receipt', () => {
  it('keeps marks optional and confirms only the quantities actually received', async () => {
    update.mockImplementationOnce(async (_, body) => ({ ...result, receiptTrace: body.receiptTrace }));
    open();
    const heading = screen.getByText(/Batch and best-before · Osu/);
    expect(heading.closest('details').open).toBe(false);
    fireEvent.click(heading);
    fireEvent.change(screen.getByLabelText('Packs of Rice that came'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Batch'), { target: { value: 'A27' } });
    fireEvent.change(screen.getByLabelText('Best before'), { target: { value: '2028-02-29' } });
    fireEvent.click(submit());
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ABC received'));
    expect(update).toHaveBeenCalledWith('po', {
      status: 'RECEIVED', came: { item1: 2 },
      receiptTrace: { item1: { locationId: 'osu', batches: [{ quantity: 12, batch: 'A27', bestBefore: '2028-02-29' }] } },
    });
  });

  it('blocks retry after an incomplete confirmation and points to stock history', async () => {
    update.mockResolvedValueOnce(result);
    open();
    fireEvent.click(screen.getByText(/Batch and best-before/));
    fireEvent.change(screen.getByLabelText('Batch'), { target: { value: 'A27' } });
    fireEvent.click(submit());
    expect(await screen.findByTestId('po-error')).toHaveTextContent('Check the order and stock history');
    expect(notify).not.toHaveBeenCalled();
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
  });

  it('withdraws marks for a missing branch and receipt actions if access changes', () => {
    const refresh = open();
    fireEvent.click(screen.getByText(/Batch and best-before/));
    fireEvent.change(screen.getByLabelText('Batch'), { target: { value: 'A27' } });
    refresh({ ...rice, receiptTrace: undefined });
    expect(screen.queryByLabelText('Batch')).toBeNull();
    expect(submit()).toBeDisabled();
    fireEvent.click(screen.getByText('Remove batch details'));
    expect(submit()).toBeEnabled();
    refresh(rice, false);
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});
