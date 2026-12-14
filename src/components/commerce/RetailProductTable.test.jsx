import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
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
    expect(screen.getByTestId('stock-chip-k').textContent).toBe('In stock');
    expect(screen.queryByTestId('stock-chip-u')).toBeNull();
    const lowRow = screen.getByText('P l').closest('tr');
    expect(within(lowRow).getAllByRole('cell')[5].textContent).toBe('8');
  });

  it('does not decide "low" from the numbers itself: a server without the fields gets a dash', () => {
    mount([row('a', { stockQty: 1, lowStockThreshold: 5 })]);
    expect(screen.getByTestId('stock-chip-a').textContent).toBe('—');
    expect(within(screen.getByText('P a').closest('tr')).getAllByRole('cell')[5].textContent).toBe('—');
    expect(screen.queryByText('Low stock')).toBeNull();
  });
});
