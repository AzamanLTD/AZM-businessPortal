import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ShopShelfPreview from './ShopShelfPreview';

afterEach(cleanup);
it('features the chosen digital shelf, respects stock visibility and shows cedis only', () => {
  const sections = [{ id: 'a', name: 'Home', displayOrder: 1 }, { id: 'b', name: 'Fashion', displayOrder: 2, isFeatured: true }];
  const item = (id, other) => ({ id, name: id, catalogSectionId: 'b', isActive: true, priceUsdc: 1, ...other });
  const products = [
    item('Bowl', { catalogSectionId: 'a' }), item('Shirt', { priceGhs: '20.00', totalOrders: 8, cutoutUrl: 'https://example.org/shirt.png' }),
    item('Slides', { stockQty: 0, outOfStockDisplay: 'SHOW_SOLD_OUT' }),
    item('Hidden', { stockQty: 0, outOfStockDisplay: 'HIDE' }), item('Removed', { isActive: false }),
    item('Unavailable', { isAvailable: false }),
  ];
  render(<ShopShelfPreview sections={sections} products={products} ids={new Set(['Slides','Hidden'])} branchName="East" />);
  expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Fashion', 'Home']);
  const shelf = within(screen.getByRole('region', { name: 'Fashion' }));
  expect(shelf.getAllByRole('listitem')).toHaveLength(2);
  expect(shelf.getAllByRole('listitem')[0].textContent).toContain('Shirt');
  expect(shelf.getByText('Sold out')).toBeTruthy();
  expect(shelf.getByText(/20\.00/)).toBeTruthy();
  expect(shelf.getByText('\u2014')).toBeTruthy();
  expect(screen.getByTestId('guest-preview').textContent).not.toMatch(/USDC|Hidden|Removed|Unavailable/);
  const rail = shelf.getByRole('list');
  rail.scrollBy = vi.fn();
  fireEvent.click(shelf.getByLabelText('Next in Fashion'));
  expect(rail.scrollBy).toHaveBeenCalledOnce();
});
