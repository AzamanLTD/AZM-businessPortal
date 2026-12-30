import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import RetailPurchaseOrders from '@/components/commerce/RetailPurchaseOrders';
import { confirmsCount, scanLines } from '@/components/commerce/StockScanner';

const update = vi.fn();
const notify = vi.fn();
vi.mock('@/lib/marketplaceApi', () => ({ retailApiFor: () => ({ updatePurchaseOrder: (...args) => update(...args) }) }));
vi.mock('@/lib/toast', () => ({ toast: { go: (...args) => notify(...args) } }));

const branch = { locationId: 'osu', locationName: 'Osu' };
const top = { id: 'shirt', productId: 'p', sku: 'AA', productName: 'Top', quantity: 3, sizes: ['S', 'L'], receiptTrace: branch };
const bag = { id: 'bag', productId: 'q', productName: 'Bag', quantity: 2 };
const soap = { id: 'soap', productId: 'r', productName: 'Soap', quantity: 5, unitsPerPack: 3 };
const products = [
  { id: 'p', businessProfileId: 'shop', locationId: 'osu', sku: 'AA', barcode: '0012' },
  { id: 'q', businessProfileId: 'shop', barcode: '0034' },
  { id: 'r', businessProfileId: 'shop', barcode: '0056' },
];
const order = { id: 'po', poNumber: 'ABC', status: 'SUBMITTED', items: [top, bag, soap] };
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const scan = barcode => {
  change('Unit barcode', barcode);
  fireEvent.keyDown(screen.getByLabelText('Unit barcode'), { key: 'Enter' });
};

function open(overrides = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = ({ items = order.items, list = products, ...rest }) => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: { id: 'shop' } }}>
        <RetailPurchaseOrders
          query={{ data: { purchaseOrders: [{ ...order, items }] } }}
          suppliers={{}} catalogue={{ data: { products: list } }} canManage canScan {...rest}
        />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(page(overrides));
  click('Receive ABC');
  return changes => view.rerender(page(changes));
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('A physical count for a supplier receipt', () => {
  it('counts exact units only, requires size allocation, and keeps unscanned packs at zero', async () => {
    update.mockImplementationOnce(async (_, body) => ({
      success: true, purchaseOrder: { id: 'po', businessProfileId: 'shop', status: 'RECEIVED',
        items: [{ ...soap, receivedQty: 0 }, { ...bag, receivedQty: 1 }, { ...top, receivedQty: 2 }] },
      receiptTrace: body.receiptTrace,
    }));
    open();
    click('Count by barcode');
    scan('12');
    expect(screen.getByRole('alert')).toHaveTextContent(/No matching unit/);
    scan('0012');
    scan('0012');
    scan('0034');
    scan('0056');
    expect(screen.getByRole('alert')).toHaveTextContent(/No matching unit/);
    expect(update).not.toHaveBeenCalled();
    click('Review count');
    expect(screen.getByLabelText('Units of Top that came')).toHaveValue('2');
    expect(screen.getByLabelText('Units of Bag that came')).toHaveValue('1');
    expect(screen.getByLabelText('Packs of Soap that came')).toHaveValue('0');
    expect(screen.getByRole('button', { name: 'Receive and add to stock' })).toBeDisabled();
    change('S', '2');
    fireEvent.click(screen.getByText(/Batch and best-before/));
    change('Batch', 'M001');
    expect(update).not.toHaveBeenCalled();
    click('Receive and add to stock');
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ABC received'));
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('po', {
      status: 'RECEIVED', came: { shirt: 2, bag: 1, soap: 0 }, sizes: { shirt: { S: 2 } },
      receiptTrace: { shirt: { locationId: 'osu', batches: [{ quantity: 2, size: 'S', batch: 'M001' }] } },
    });
  });

  it('does not accept a different count, product, package size or workplace as the reviewed delivery', () => {
    const row = { ...bag, receivedQty: 1 };
    const confirm = (item, businessProfileId = 'shop') =>
      confirmsCount({ items: [item], businessProfileId }, 'shop', [bag], { came: { bag: 1 } });
    expect(confirm(row)).toBe(true);
    expect(confirm(row, 'other')).toBe(false);
    for (const change of [{ id: 'other' }, { productId: 'x' }, { unitsPerPack: 2 }, { receivedQty: 2 }]) {
      expect(confirm({ ...row, ...change })).toBe(false);
    }
  });

  it('withdraws stale counts even after review and never sends them for another branch', () => {
    const refresh = open();
    click('Count by barcode');
    scan('0012');
    click('Review count');
    refresh({ items: [{ ...top, receiptTrace: { locationId: 'kola', locationName: 'Kola' } }, bag, soap] });
    expect(screen.getByRole('alert')).toHaveTextContent(/order or product list changed/);
    refresh({});
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    click('Discard count and check again');
    expect(screen.getByRole('button', { name: 'Count by barcode' })).toBeEnabled();
    expect(update).not.toHaveBeenCalled();
  });

  it('withdraws the scan on a rights outage and requires a fresh count on return', () => {
    const refresh = open();
    click('Count by barcode');
    scan('0034');
    refresh({ canScan: false });
    expect(screen.queryByLabelText('Unit barcode')).toBeNull();
    refresh({});
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    click('Discard count and check again');
    click('Count by barcode');
    expect(screen.getByRole('button', { name: 'Review count' })).toBeDisabled();
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['lost reply', 'unmatched response'])('requires a stock history check after a %s', async failure => {
    if (failure === 'lost reply') update.mockRejectedValueOnce(new Error('offline'));
    else update.mockResolvedValueOnce({ success: true, purchaseOrder: { id: 'po', status: 'RECEIVED' } });
    open();
    click('Count by barcode');
    scan('0034');
    click('Review count');
    click('Receive and add to stock');
    expect(await screen.findByTestId('po-error')).toHaveTextContent(/stock history/);
    expect(screen.queryByText('Receive and add to stock')).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('does not lose a manual count, grant scanner access during an outage or use partial products', () => {
    const refresh = open({ catalogue: { isError: true, data: { products } } });
    expect(screen.queryByText('Count by barcode')).toBeNull();
    refresh({ catalogue: { data: { products, truncated: true } } });
    expect(screen.queryByText('Count by barcode')).toBeNull();
    refresh({ canScan: false });
    expect(screen.queryByText('Count by barcode')).toBeNull();
    refresh({});
    change('Units of Bag that came', '1');
    expect(screen.queryByText('Count by barcode')).toBeNull();
    expect(screen.getByLabelText('Units of Bag that came')).toHaveValue('1');
  });

  it('never guesses a branch, duplicate order line, or product behind an ambiguous label', () => {
    expect(scanLines([top, { ...top, id: 'second' }], products, 'shop')).toEqual([]);
    expect(scanLines([top, bag], [products[0], { ...products[1], barcode: '0012' }], 'shop')).toEqual([]);
    for (const change of [{ businessProfileId: 'other' }, { locationId: 'kola' }, { sku: 'other' },
      { barcode: null }, { barcode: ' 0012' }, { isActive: false }]) {
      expect(scanLines([top], [{ ...products[0], ...change }], 'shop')).toEqual([]);
    }
  });
});
