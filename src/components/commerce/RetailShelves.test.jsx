import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const request = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig()), request: (...a) => request(...a) }));
vi.mock('@/stage/useAzTier', () => ({ useAzTier: () => ['still'] }));

import RetailShelves from './RetailShelves';

const query = (extra) => ({ isPending: false, isError: false, isSuccess: true, ...extra });
const product = (id, extra = {}) => ({ id, name: `P ${id}`, isActive: true, stockQty: 20, priceGhs: '10.00', catalogSectionId: null, sku: null, ...extra });

function mount(props) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><RetailShelves canEdit={false} adminView={false} {...props} /></QueryClientProvider>);
}

beforeEach(() => request.mockResolvedValue({ success: true, sections: [{ id: 's1', name: 'Pantry', displayOrder: 1 }] }));
afterEach(() => { cleanup(); request.mockReset(); });

describe('the Shelves tab', () => {
  it('says the layout is arranged here and not saved', async () => {
    mount({ catalogue: query({ data: { products: [product('a', { catalogSectionId: 's1' })] } }) });
    expect(await screen.findByTestId('shelves-not-saved')).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Aisle: Pantry')).toBeTruthy());
  });

  it('opens a product with its cedi price and stock, "—" where unknown', async () => {
    mount({ catalogue: query({ data: { products: [product('a', { stockQty: null, priceGhs: null })] } }) });
    fireEvent.click(await screen.findByTestId('slot-a'));
    const detail = screen.getByTestId('shelf-detail');
    expect(detail.textContent).toContain('Not tracked');
    expect(detail.textContent).toContain('—');
    expect(detail.textContent).not.toMatch(/\$|USDC/);
  });

  it('offers the stock dialog only to someone who may change stock', async () => {
    const data = { products: [product('a')] };
    const view = mount({ catalogue: query({ data }) });
    fireEvent.click(await screen.findByTestId('slot-a'));
    expect(screen.queryByText('Edit stock details')).toBeNull();
    view.unmount();
    mount({ catalogue: query({ data }), canEdit: true });
    fireEvent.click(await screen.findByTestId('slot-a'));
    expect(screen.getByText('Edit stock details')).toBeTruthy();
  });

  it('still shows the products, with a note, when the sections cannot be read', async () => {
    request.mockRejectedValue(new Error('down'));
    mount({ catalogue: query({ data: { products: [product('a')] } }) });
    expect(await screen.findByTestId('shelves-sections-failed')).toBeTruthy();
    expect(screen.getByTestId('slot-a')).toBeTruthy();
  });

  it('never draws a failed or unanswered product list as empty shelves', () => {
    mount({ catalogue: query({ isPending: true, isSuccess: false, data: undefined }) });
    expect(screen.queryByTestId('shelves')).toBeNull();
    expect(screen.queryByText(/No products on the shelves/)).toBeNull();
    cleanup();
    mount({ catalogue: query({ isError: true, isSuccess: false, error: { statusCode: 500 }, refetch: vi.fn() }) });
    expect(screen.queryByTestId('shelves')).toBeNull();
    expect(screen.queryByText(/No products on the shelves/)).toBeNull();
  });

  it('refuses to a scoped admin and to someone without a product right, asking nothing', () => {
    request.mockClear();
    mount({ catalogue: query({ data: { products: [] } }), adminView: true });
    expect(screen.getByTestId('shelves-owner-only')).toBeTruthy();
    cleanup();
    mount({ catalogue: query({ isPending: true, isSuccess: false }), canProducts: false });
    expect(screen.getByTestId('shelves-refused')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('says so when there is nothing to put on a shelf', async () => {
    mount({ catalogue: query({ data: { products: [] } }) });
    expect(await screen.findByText('No products on the shelves yet')).toBeTruthy();
  });

  it('shows the stock chip the server decided: Sold out, Low stock, In stock, and nothing when not tracked', async () => {
    const level = (stockLevel, stockQty, extra = {}) => ({ stockLevel, lowStockAt: 5, stockQty, ...extra });
    const data = { products: [
      product('o', level('OUT', 0)), product('l', level('LOW', 3)), product('k', level('OK', 40)), product('u', level('UNTRACKED', null)),
    ] };
    const chipOf = async (id) => { fireEvent.click(await screen.findByTestId(`slot-${id}`)); return screen.queryByTestId('stock-chip'); };
    mount({ catalogue: query({ data }) });
    expect((await chipOf('o')).textContent).toBe('Sold out');
    expect((await chipOf('l')).textContent).toBe('Low stock');
    expect((await chipOf('k')).textContent).toBe('In stock');
    expect(await chipOf('u')).toBeNull();
  });

  it('takes the alert level from lowStockAt, not from a guess', async () => {
    mount({ catalogue: query({ data: { products: [product('a', { stockLevel: 'LOW', lowStockAt: 12, stockQty: 9, lowStockThreshold: null })] } }) });
    fireEvent.click(await screen.findByTestId('slot-a'));
    expect(screen.getByTestId('shelf-detail').textContent).toMatch(/Alert at12/);
  });

  it('keeps working against a server with no stockLevel or lowStockAt: dashes, no break', async () => {
    mount({ catalogue: query({ data: { products: [product('a', { stockQty: 2, lowStockThreshold: 5 })] } }) });
    fireEvent.click(await screen.findByTestId('slot-a'));
    expect(screen.getByTestId('stock-chip').textContent).toBe('—');
    expect(screen.getByTestId('shelf-detail').textContent).toMatch(/Alert at—/);
    expect(document.body.textContent).not.toMatch(/undefined|NaN/);
  });
});
