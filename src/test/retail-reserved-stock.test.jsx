// Units set aside for orders awaiting handover, on the real Products page behind
// the stand-in server: shown beside the stock figure, never taken off it again,
// and a dash when they are not known.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import RetailInventory from '@/pages/RetailInventory';
import { incomingByProduct, replenishmentHint, reservedUnits } from '@/components/commerce/retailModel';
import { mountPage, stubBrowser } from './commerce/harness';

const PAGE = { route: '/retail-inventory' };
const cells = async (testId, name) => {
  const row = within(await screen.findByTestId(testId)).getByText(name).closest('tr');
  return within(row).getAllByRole('cell').map((c) => c.textContent);
};
const openCount = async () => {
  fireEvent.click(await screen.findByRole('tab', { name: /Stock counts/ }));
  fireEvent.click(within(await screen.findByTestId('retail-stock-counts')).getByRole('button', { name: 'SC-00003' }));
};

describe('Units set aside for orders', () => {
  beforeAll(() => stubBrowser());
  afterEach(cleanup);

  it('low stock and the products table show them beside a stock figure left as the server sent it', async () => {
    mountPage(RetailInventory, PAGE);
    expect((await cells('retail-low-stock', 'Shea butter 250g')).slice(1)).toEqual(['2Alert at 5', '3set aside']);
    expect(await screen.findByText('40 incoming · Covered')).toBeTruthy();
    expect(await screen.findByText('60 incoming · Covered')).toBeTruthy();
    expect((await cells('retail-low-stock', 'Black soap')).slice(1)).toEqual(['0Alert at 5', '0set aside']);
    await waitFor(async () => expect((await cells('retail-product-table', 'Shea butter 250g'))[2]).toBe('2Alert at 5 · 3 set aside'));
    expect((await cells('retail-product-table', 'Kelewele'))[2]).toMatch(/^Not tracked|— set aside$/);
  });

  it('an open count shows them on each line, and the edit dialog says to leave them out', async () => {
    mountPage(RetailInventory, PAGE);
    await waitFor(async () => expect((await cells('retail-product-table', 'Shea butter 250g'))[2]).toMatch(/· 3 set aside$/));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Shea butter 250g' }));
    expect(within(await screen.findByRole('dialog')).getByText(/Leave out the 3 units set aside for orders/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await openCount();
    const row = within(await screen.findByTestId('retail-count-items')).getByText('Shea butter 250g').closest('tr');
    expect(within(row).getByTestId('count-row-reserved').textContent).toBe('3');
  });

  it('a feed that failed is a dash in the table, and the stock figure stands', async () => {
    mountPage(RetailInventory, { ...PAGE, fail: 'reserved-stock' });
    const row = await cells('retail-product-table', 'Shea butter 250g');
    expect(row[2]).toBe('2Alert at 5 · — set aside');
  });

  it('claims nothing when the two reads do not belong together, or an older server says nothing', () => {
    const feed = { items: [{ id: 'a', stockQty: 8, reservedQty: 2 }, { id: 'b', stockQty: 5, reservedQty: 0 }, { id: 'c', stockQty: 5 }] };
    expect(reservedUnits({ id: 'a', stockQty: 8 }, feed)).toBe(2);
    expect(reservedUnits({ id: 'b', stockQty: 5 }, feed)).toBe(0);
    expect(reservedUnits({ id: 'a', stockQty: 10 }, feed)).toBeNull();
    expect(reservedUnits({ id: 'c', stockQty: 5 }, feed)).toBeNull();
    expect(reservedUnits({ id: 'z', stockQty: null }, feed)).toBeNull();
    expect(reservedUnits(null, undefined)).toBeNull();
  });
});

describe('Replenishment across purchase orders', () => {
  const rice = { id: 'rice', stockQty: 2, reservedQty: 4, lowStockThreshold: 10 };
  const open = { id: 'p', status: 'SUBMITTED', items: [{ productId: 'rice', quantity: 3, receivedQty: 1, unitsPerPack: 4 }] };
  const capped = [open, ...Array.from({ length: 99 }, (_, i) => ({ id: 'c' + i, status: 'RECEIVED' }))];
  it('uses only remaining packs and never subtracts reserved units twice', () => {
    expect(replenishmentHint(rice, incomingByProduct({ purchaseOrders: [open] }))).toBe('8 incoming · Reorder 1 unit');
    expect(replenishmentHint({ ...rice, stockQty: 0, lowStockThreshold: 0 }, new Map())).toBe('Reorder 1 unit');
  });
  it('uses authoritative totals at the display limit or withholds the suggestion', () => {
    for (const incomingUnits of [null, {}, { rice: 7 }, { rice: -1 }, { rice: '9' }]) {
      expect(incomingByProduct({ purchaseOrders: capped, incomingUnits })).toBeNull();
    }
    expect(replenishmentHint(rice, incomingByProduct({ purchaseOrders: capped, incomingUnits: { rice: 11 } }))).toBe('11 incoming · Covered');
    expect(replenishmentHint(rice, null)).toBeNull();
  });
});
