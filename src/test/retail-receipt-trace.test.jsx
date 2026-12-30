import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import RetailPurchaseOrders from '@/components/commerce/RetailPurchaseOrders';

const update = vi.fn();
const notify = vi.fn();
vi.mock('@/lib/marketplaceApi', () => ({ retailApiFor: () => ({ updatePurchaseOrder: (...args) => update(...args) }) }));
vi.mock('@/lib/toast', () => ({ toast: { go: (...args) => notify(...args) } }));

const branch = { locationId: 'osu', locationName: 'Osu' };
const rice = { id: 'item1', productId: 'p', productName: 'Rice', quantity: 3, unitsPerPack: 6, receiptTrace: branch };
function open(allowSerials = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (line, canManage = true) => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: { id: 'shop' } }}>
        <RetailPurchaseOrders
          query={{ data: { purchaseOrders: [{ id: 'po', poNumber: 'ABC', supplierId: 'supplier', status: 'SUBMITTED', items: [line] }] } }}
          suppliers={{}} catalogue={{}} canManage={canManage} allowSerials={allowSerials}
        />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(page(rice));
  fireEvent.click(screen.getByRole('button', { name: 'Receive ABC' }));
  return (line, access) => view.rerender(page(line, access));
}

const submit = () => screen.getByRole('button', { name: 'Receive and add to stock' });
const received = { ...rice, receivedQty: 2 };
const receipt = { id: 'po', businessProfileId: 'shop', supplierId: 'supplier', status: 'RECEIVED', items: [received] };
const result = { success: true, purchaseOrder: receipt };
const sized = { ...rice, sizes: ['Small', 'Large', 'XL'] };
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function splitDelivery() {
  const refresh = open();
  refresh(sized);
  change('Packs of Rice that came', '2');
  change('Small', '6');
  change('Large', '6');
  fireEvent.click(screen.getByText(/Batch and best-before/));
  fireEvent.click(screen.getByText(/Small · 6 units/));
  fireEvent.click(screen.getByText(/Large · 6 units/));
  return refresh;
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('the supplier receipt', () => {
  it('shows the effective marks for each received size and restores shared details when both fields are cleared', async () => {
    update.mockImplementationOnce(async (_, body) => ({ ...result, receiptTrace: {
      item1: { locationId: 'osu', batches: [...body.receiptTrace.item1.batches].reverse() },
    } }));
    splitDelivery();
    expect(screen.queryByLabelText('Batch for XL')).toBeNull();
    change('Batch for Large', 'L03');
    expect(submit()).toBeDisabled();
    expect(screen.getByText(/each size received/)).toBeInTheDocument();
    change('Batch', 'A03');
    change('Best before', '2028-02-29');
    expect(screen.getByText('Large · 6 units · L03')).toBeInTheDocument();
    expect(screen.getByText('Small · 6 units · A03 · 2028-02-29')).toBeInTheDocument();
    change('Batch for Small', 'S01');
    change('Batch for Small', '');
    change('Best before for Large', '2028-04-28');
    expect(screen.getByText('Small · 6 units · A03 · 2028-02-29')).toBeInTheDocument();
    fireEvent.click(submit());
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ABC received'));
    expect(update).toHaveBeenCalledWith('po', {
      status: 'RECEIVED', came: { item1: 2 }, sizes: { item1: { Small: 6, Large: 6 } },
      receiptTrace: { item1: { locationId: 'osu', batches: [
        { size: 'Small', quantity: 6, batch: 'A03', bestBefore: '2028-02-29' },
        { size: 'Large', quantity: 6, batch: 'L03', bestBefore: '2028-04-28' },
      ] } },
    });
  });

  it('requires a stock history check when the server confirms the right total against the wrong sizes', async () => {
    update.mockResolvedValueOnce({ ...result, receiptTrace: { item1: { locationId: 'osu', batches: [
      { size: 'Small', quantity: 6, batch: 'L03' }, { size: 'Large', quantity: 6, batch: 'S01' },
    ] } } });
    splitDelivery();
    change('Batch for Small', 'S01');
    change('Batch for Large', 'L03');
    fireEvent.click(submit());
    expect(await screen.findByTestId('po-error')).toHaveTextContent('stock history');
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    expect(notify).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
  });

  it('ignores details for a size reduced to zero and refuses to move them to a different branch', () => {
    const refresh = splitDelivery();
    change('Batch for Small', 'S01');
    change('Batch for Large', 'L03');
    change('Small', '0');
    change('Large', '12');
    expect(screen.queryByLabelText('Batch for Small')).toBeNull();
    expect(submit()).toBeEnabled();
    refresh({ ...sized, receiptTrace: { locationId: 'other', locationName: 'Elsewhere' } });
    expect(submit()).toBeDisabled();
    expect(screen.queryByLabelText('Batch for Large')).toBeNull();
    fireEvent.click(screen.getByText('Remove batch details'));
    expect(submit()).toBeEnabled();
    expect(update).not.toHaveBeenCalled();
  });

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
    update.mockResolvedValueOnce({ success: true, purchaseOrder: { ...receipt, items: [{ ...rice, receivedQty: 3 }] } });
    open();
    fireEvent.click(screen.getByText(/Batch and best-before/));
    fireEvent.change(screen.getByLabelText('Batch'), { target: { value: 'A27' } });
    fireEvent.click(submit());
    expect(await screen.findByTestId('po-error')).toHaveTextContent('Check the order and stock history');
    expect(notify).not.toHaveBeenCalled();
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
  });

  it.each([
    ['a different workplace', { businessProfileId: 'other' }],
    ['a different supplier', { supplierId: 'another' }],
    ['a missing line', { items: [] }],
    ['another product', { items: [{ ...received, productId: 'other' }] }],
    ['a different pack size', { items: [{ ...received, unitsPerPack: 4 }] }],
    ['a full delivery instead of a short one', { items: [{ ...received, receivedQty: 3 }] }],
  ])('does not confirm a manual receipt showing %s', async (_, changed) => {
    update.mockResolvedValueOnce({ success: true, purchaseOrder: { ...receipt, ...changed } });
    open();
    fireEvent.change(screen.getByLabelText('Packs of Rice that came'), { target: { value: '2' } });
    fireEvent.click(submit());
    expect(await screen.findByTestId('po-error')).toHaveTextContent(/stock history/);
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('checks the pack size reviewed at submission despite a background refresh', async () => {
    let finish;
    update.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const refresh = open();
    fireEvent.change(screen.getByLabelText('Packs of Rice that came'), { target: { value: '2' } });
    fireEvent.click(submit());
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    refresh({ ...rice, unitsPerPack: 12 });
    finish({ success: true, purchaseOrder: { ...receipt, items: [{ ...received, unitsPerPack: 12 }] } });
    expect(await screen.findByTestId('po-error')).toHaveTextContent(/stock history/);
    expect(notify).not.toHaveBeenCalled();
  });

  it('requires a stock history check after losing the reply to a manual receipt', async () => {
    update.mockRejectedValueOnce(new Error('Lost reply'));
    open();
    fireEvent.click(submit());
    expect(await screen.findByTestId('po-error')).toHaveTextContent(/stock history/);
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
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

describe('record serial numbers', () => {
  const numbered = { ...rice, receiptTrace: { ...branch, serialsAllowed: true } };
  function enter() {
    const refresh = open(true);
    expect(screen.queryByText(/Serial numbers/)).toBeNull();
    refresh(numbered);
    change('Packs of Rice that came', '2');
    fireEvent.click(screen.getByText(/Serial numbers · Osu/));
    change('Serial numbers for Rice', '01\n02');
    expect(submit()).toBeDisabled();
    change('Serial numbers for Rice', Array.from({ length: 12 }, (_, i) => 'N' + i).join('\n'));
    expect(submit()).toBeEnabled();
    return refresh;
  }

  it('only confirms after all twelve unpacked units are returned in order', async () => {
    update.mockImplementationOnce(async (_, body) => ({ ...result, receiptTrace: body.receiptTrace }));
    enter();
    fireEvent.click(submit());
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ABC received'));
    expect(update.mock.calls[0][1].receiptTrace.item1).toEqual({
      locationId: 'osu', serialNumbers: Array.from({ length: 12 }, (_, i) => 'N' + i),
    });
  });

  it('cannot claim success if the receipt dropped serials', async () => {
    update.mockResolvedValueOnce({ ...result, receiptTrace: { item1: { locationId: 'osu' } } });
    enter();
    fireEvent.click(submit());
    expect(await screen.findByTestId('po-error')).toHaveTextContent(/stock history/);
    expect(notify).not.toHaveBeenCalled();
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
  });

  it('keeps the form available after a confirmed duplicate but never resends by itself', async () => {
    update.mockRejectedValueOnce({ statusCode: 409, code: 'SERIAL_ALREADY_RECEIVED' });
    enter();
    fireEvent.click(submit());
    expect(await screen.findByTestId('po-error')).toHaveTextContent(/original receipt/);
    expect(submit()).toBeEnabled();
    expect(update).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it.each([{ productId: 'other' }, { unitsPerPack: 9 }, { receiptTrace: branch },
    { receiptTrace: { ...numbered.receiptTrace, locationId: 'other' } }])('does not carry identifiers onto changed lines (%o)', patch => {
    const refresh = enter();
    refresh({ ...numbered, ...patch });
    expect(screen.getByRole('alert')).toHaveTextContent('order or product list changed');
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    fireEvent.click(screen.getByText('Discard count and check again'));
    expect(screen.queryByDisplayValue(/N11/)).toBeNull();
  });

  it('hides serials without the stock grant and clears them if the worker loses access', () => {
    const refresh = open();
    refresh(numbered);
    expect(screen.queryByText(/Serial numbers · Osu/)).toBeNull();
    cleanup();
    const changePermission = enter();
    changePermission(numbered, false);
    expect(screen.queryByDisplayValue(/N11/)).toBeNull();
    changePermission(numbered, true);
    expect(screen.queryByDisplayValue(/N11/)).toBeNull();
  });
});
