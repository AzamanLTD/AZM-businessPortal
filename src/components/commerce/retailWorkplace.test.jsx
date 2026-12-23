import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { useLowStock } from './retailQueries';
import { retailApiFor, hotelOpsApiFor } from '@/lib/marketplaceApi';

const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/apiCore', async (original) => ({ ...(await original()), request: send }));

afterEach(() => { cleanup(); send.mockReset(); });

function Shelf() {
  const stock = useLowStock(true);
  return <span>{stock.data?.label ?? 'Loading'}</span>;
}

it('never paints the previous shelf while changing workplaces, even after a late response', async () => {
  const client = new QueryClient({ defaultOptions: { queries: {
    retry: false, placeholderData: keepPreviousData,
  } } });
  const tree = (id) => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 5 }, bizProfile: { id } }}>
        <Shelf />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const pending = new Map();
  send.mockImplementation((_, options) => new Promise((resolve) => {
    pending.set(options.headers['x-azaman-business'], resolve);
  }));
  const view = render(tree('first'));
  await waitFor(() => expect(pending.has('first')).toBe(true));
  await act(async () => pending.get('first')({ label: 'First shelf' }));
  await screen.findByText('First shelf');
  view.rerender(tree('second'));
  expect(screen.queryByText('First shelf')).toBeNull();
  await waitFor(() => expect(pending.has('second')).toBe(true));
  view.rerender(tree('first'));
  await screen.findByText('First shelf');
  await act(async () => pending.get('second')({ label: 'Second shelf' }));
  expect(screen.queryByText('Second shelf')).toBeNull();
  view.rerender(tree('second'));
  await screen.findByText('Second shelf');
  expect(send).toHaveBeenCalledTimes(2);
});

it('keeps writes on the client that created them, including room aliases', async () => {
  const shop = retailApiFor('shop');
  const hotel = hotelOpsApiFor('hotel');
  await hotel.rooms();
  await shop.updateProductBarcode('milk', { stockQty: 3, expectedStockQty: 4 });

  await hotel.completeTask('clean');
  expect(send.mock.calls.map(([, options]) => options.headers['x-azaman-business']))
    .toEqual(['hotel', 'shop', 'hotel']);
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({ stockQty: 3, expectedStockQty: 4 });
});
