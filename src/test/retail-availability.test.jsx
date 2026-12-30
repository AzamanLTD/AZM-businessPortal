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

const received = {
  success: true, businessProfileId: 'biz-1', receipt: {
    serialNumber: '001-B', productId: 'p', productName: 'Small kettle', locationId: 'accra', locationName: 'Osu',
    poNumber: 'PO-1234', receivedAt: '2026-12-15T13:15:30.000Z',
  },
};

async function serialSearch(read) {
  const root = shop(() => page, { as: 'staff', rights: 'retail.view' });
  const send = window.fetch;
  const lookups = [];
  window.fetch = async (url, init) => {
    if (!String(url).includes('/retail/serials/lookup')) return send(url, init);
    const body = JSON.parse(init.body);
    lookups.push({ url: String(url), method: init.method, shop: new Headers(init.headers).get('x-azaman-business'), body });
    const response = await read(body);
    return new Response(JSON.stringify(response), { status: response.status || 200, headers: { 'Content-Type': 'application/json' } });
  };
  fireEvent.click(await screen.findByRole('button', { name: 'Serial receipt' }));
  const enter = text => fireEvent.change(screen.getByLabelText('Serial number'), { target: { value: text } });
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Find receipt' }));
  return { ...root, lookups, enter, submit };
}

it('uses a scoped POST without putting the serial into a URL, stock query or query key', async () => {
  const { calls, lookups, enter, submit, client } = await serialSearch(() => received);
  enter('x'.repeat(65));
  expect(screen.getByRole('button', { name: 'Find receipt' })).toBeDisabled();
  enter(' 001-b ');
  expect(lookups).toEqual([]);
  submit();
  await screen.findByText('Small kettle');
  expect(screen.getByText('001-B')).toBeVisible();
  expect(screen.getByText(/Received at Osu/)).toHaveTextContent('PO-1234');
  expect(calls).toEqual([]);
  expect(lookups).toEqual([{ method: 'POST', url: expect.stringMatching(/retail\/serials\/lookup$/),
    shop: 'biz-1', body: { serialNumber: '001-b' } }]);
  expect(JSON.stringify(client.getQueryCache().getAll().map(q => q.queryKey))).not.toMatch(/001-b/i);
  fireEvent.click(screen.getByRole('button', { name: 'Stock levels' }));
  expect(screen.queryByText('001-B')).toBeNull();
  expect(screen.getByLabelText('Product, SKU or barcode')).toHaveValue('');
});

it('checks the shop, identifier and delivery facts before showing serial provenance', async () => {
  const replies = [
    { ...received, businessProfileId: 'elsewhere' },
    { ...received, receipt: { ...received.receipt, serialNumber: '002' } },
    { ...received, receipt: { ...received.receipt, receivedAt: null } },
    { status: 404, code: 'SERIAL_NOT_FOUND' }, { status: 404 }, { status: 503 }, { status: 403 },
  ];
  const { enter, submit } = await serialSearch(() => replies.shift());
  for (const message of [/could not be verified/, /could not be verified/, /could not be verified/,
    /No receipt/, /lookup is unavailable/, /lookup is unavailable/, /access is required/]) {
    enter('');
    enter('001-b');
    submit();
    await screen.findByText(message);
    expect(screen.queryByText('Small kettle')).toBeNull();
  }
});

it('retires a late result on editing and removes the visible receipt on revocation', async () => {
  let finish;
  const delay = new Promise(resolve => { finish = resolve; });
  const { client, auth, enter, submit, lookups } = await serialSearch(({ serialNumber }) =>
    serialNumber === '001-b' ? delay : { ...received, receipt: { ...received.receipt, serialNumber, productName: 'Replacement kettle' } });
  enter('001-b'); submit();
  await waitFor(() => expect(lookups).toHaveLength(1));
  enter('002'); submit();
  await screen.findByText('Replacement kettle');
  finish(received);
  await waitFor(() => expect(screen.getByText('002')).toBeVisible());
  expect(screen.queryByText('Small kettle')).toBeNull();
  client.setQueryData(rightsKey(auth.bizProfile.id, auth.user.id), ['restaurant.menu.view']);
  await waitFor(() => expect(screen.queryByText('Replacement kettle')).toBeNull());
  expect(screen.queryByLabelText('Serial number')).toBeNull();
});
