import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import RetailInventory from '@/pages/RetailInventory';
import { rightsKey } from '@/hooks/usePermission';
import { stockPage, deliveryDetail, shelfCount } from '@/components/commerce/RetailAvailability';
import { mountPage, stubBrowser } from './commerce/harness';

const row = { id: 'soap-1', name: 'Bar soap', sku: 'B1', stockQty: 2, reservedQty: 7,
  incomingQty: 14, draftIncomingQty: 5, overdueIncomingQty: 2, undatedIncomingQty: 3 };
const page = { success: true, businessProfileId: 'biz-1', items: [row], nextCursor: null };
function shop(read, options = {}) {
  const mounted = mountPage(RetailInventory, { type: 'RETAIL', route: '/retail-inventory', ...options });
  const standIn = window.fetch;
  const calls = [];
  window.fetch = async (url, init) => {
    if (!String(url).includes('/retail/stock-overview')) return standIn(url, init);
    const query = Object.fromEntries(new URL(url, 'http://localhost').searchParams);
    calls.push({ query, business: new Headers(init.headers).get('x-azaman-business') });
    const body = await read(query);
    return new Response(JSON.stringify(body), { status: body.status || 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { ...mounted, calls };
}
const lookup = async term => {
  fireEvent.change(await screen.findByLabelText('Product, SKU or barcode'), { target: { value: term } });
  fireEvent.click(screen.getByRole('button', { name: 'Check stock' }));
};
beforeAll(stubBrowser);
afterEach(cleanup);

it('reads only on request, scopes the barcode and pages through a shop without counting draft or reserved units twice', async () => {
  const { calls } = shop(({ cursor }) => cursor ? { ...page, items: [{ ...row, name: 'Liquid soap' }] } : { ...page, nextCursor: 'second' });
  await screen.findByLabelText('Product, SKU or barcode');
  expect(calls).toEqual([]);
  await lookup(' 003&1 ');
  expect(await screen.findByText('9 on order · 5 in draft · 2 overdue · 3 without a delivery date')).toBeTruthy();
  expect(screen.getByText('9 on shelf')).toBeTruthy();
  expect(calls).toEqual([{ query: { q: '003&1', limit: '25' }, business: 'biz-1' }]);
  expect(screen.getByText('Bar soap').closest('tr').textContent).toContain('2to sell7set aside');
  fireEvent.click(screen.getByText('Next products'));
  await screen.findByText('Liquid soap');
  expect(calls[1].query.cursor).toBe('second');
  fireEvent.click(screen.getByText('Previous products'));
  await screen.findByText('Bar soap');
  expect(calls[2].query.cursor).toBeUndefined();
});

it.each([{ as: 'admin' }, { type: 'RESTAURANT' }])('keeps stock lookup out of unrelated workspaces (%o)', async options => {
  const { calls } = shop(() => page, options);
  await screen.findByTestId('retail-low-stock');
  expect(screen.queryByLabelText('Product, SKU or barcode')).toBeNull();
  expect(calls).toEqual([]);
});

it('removes the lookup and visible results after revocation', async () => {
  const { auth, client } = shop(() => page, { as: 'staff', rights: 'retail.view' });
  await lookup('soap');
  await screen.findByText('Bar soap');
  client.setQueryData(rightsKey(auth.bizProfile.id, auth.user.id), ['restaurant.menu.view']);
  await waitFor(() => expect(screen.queryByLabelText('Product, SKU or barcode')).toBeNull());
  expect(screen.queryByText('Bar soap')).toBeNull();
});

it('never shows an old response under a new query or a refused one', async () => {
  let resolve;
  const delayed = new Promise(done => { resolve = done; });
  const { calls } = shop(({ q }) => q === 'a' ? delayed : { status: 403, success: false });
  await lookup('a');
  await waitFor(() => expect(calls.length).toBe(1));
  await lookup('b');
  resolve(page);
  await screen.findByText(/shop-wide stock/i);
  expect(screen.queryByText('Bar soap')).toBeNull();
  expect(screen.queryByText(/No matching tracked/)).toBeNull();
});

it('rejects foreign, duplicate or looping pages and handles unknown incoming units separately', () => {
  for (const data of [{ ...page, businessProfileId: 'other' }, { ...page, items: [row, row] },
    { ...page, nextCursor: 'repeat' }, { ...page, items: [{ ...row, stockQty: -1 }] }]) {
    expect(() => stockPage(data, 'biz-1', ['repeat'])).toThrow();
  }
  expect(shelfCount({ ...row, reservedQty: null })).toBe('—');
  expect(shelfCount({ ...row, reservedQty: Number.MAX_SAFE_INTEGER })).toBe('—');
  expect(deliveryDetail({ ...row, draftIncomingQty: null })).toBe('On order —');
  expect(deliveryDetail({ ...row, draftIncomingQty: 15 })).toBe('On order —');
  expect(deliveryDetail({ ...row, overdueIncomingQty: 9 })).toBe('9 on order · 5 in draft');
});
