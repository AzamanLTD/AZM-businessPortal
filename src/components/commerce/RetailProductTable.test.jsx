import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/CediRate', () => ({ useCediRate: () => ({ rate: 10 }) }));

import RetailProductTable from './RetailProductTable';

const row = (id, extra = {}) => ({ id, name: `P ${id}`, isActive: true, sku: null, barcode: null, costPrice: null, stockQty: 20, ...extra });
const mount = (products) => render(
  <QueryClientProvider client={new QueryClient()}>
    <RetailProductTable query={{ isPending: false, isError: false, data: { products } }} adminView={false} canEdit={false} />
  </QueryClientProvider>,
);
afterEach(cleanup);

describe('the stock chip in the products table', () => {
  it('comes from stockLevel, with lowStockAt as the alert level', () => {
    mount([
      row('o', { stockLevel: 'OUT', lowStockAt: 5, stockQty: 0 }),
      row('l', { stockLevel: 'LOW', lowStockAt: 8, stockQty: 6 }),
      row('k', { stockLevel: 'OK', lowStockAt: 5, stockQty: 30 }),
      row('u', { stockLevel: 'UNTRACKED', lowStockAt: 5, stockQty: null }),
    ]);
    expect(screen.getByTestId('stock-chip-o').textContent).toBe('Sold out');
    expect(screen.getByTestId('stock-chip-l').textContent).toBe('Low stock');
    // Its figure says there is stock; a word is only for what needs somebody.
    expect(screen.queryByTestId('stock-chip-k')).toBeNull();
    expect(screen.queryByTestId('stock-chip-u')).toBeNull();
    const lowRow = screen.getByText('P l').closest('tr');
    expect(within(lowRow).getByText('Alert at 8')).toBeTruthy();
  });

  it('says when Azaman hid a product, not that the shop switched it off', () => {
    mount([row('h', { isActive: false, hiddenAt: '2026-12-26T09:00:00.000Z' }), row('i', { isActive: false })]);
    expect(within(screen.getByText('P h').closest('tr')).getByText('Hidden by Azaman')).toBeTruthy();
    expect(within(screen.getByText('P h').closest('tr')).queryByText('Inactive')).toBeNull();
    expect(within(screen.getByText('P i').closest('tr')).getByText('Inactive')).toBeTruthy();
  });

  it('does not decide "low" from the numbers itself: a server without the fields gets a dash', () => {
    mount([row('a', { stockQty: 1, lowStockThreshold: 5 })]);
    expect(screen.getByTestId('stock-chip-a').textContent).toBe('—');
    expect(screen.queryByText(/Alert at/)).toBeNull();
    expect(screen.queryByText('Low stock')).toBeNull();
  });

  it('shows only those that run low, are sold out or have no cost, with how many there are', () => {
    mount([
      row('o', { stockLevel: 'OUT', stockQty: 0, costPriceGhs: '3.00' }), row('l', { stockLevel: 'LOW', stockQty: 2 }), row('k', { stockLevel: 'OK' }),
    ]);
    const tab = (name) => screen.getByRole('tab', { name });
    expect(tab('No cost yet').textContent).toBe('No cost yet2');
    fireEvent.click(tab('Running low'));
    expect(screen.getAllByTestId('retail-product-row').map((el) => within(el).getByText(/^P /).textContent)).toEqual(['P l']);
    fireEvent.click(tab('Sold out'));
    expect(screen.getAllByTestId('retail-product-row')).toHaveLength(1);
    fireEvent.click(tab('All'));
    expect(screen.getAllByTestId('retail-product-row')).toHaveLength(3);
  });
});
