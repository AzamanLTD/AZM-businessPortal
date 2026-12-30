import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import RetailInventory from '@/pages/RetailInventory';
import { rightsKey } from '@/hooks/usePermission';
import { canConnect, quantityOf } from '@/components/commerce/stockTransfers';
import { mountPage, stubBrowser } from './commerce/harness';

const path = '/api/business-os/retail/stock-transfers';
const from = {
  id: 'p1', name: 'Linen shirt', sku: 'ABC1', barcode: '001234', locationId: 'a', locationLabel: 'Osu',
  stockQty: 8, sizeGroup: 'shirts', sizes: [{ name: 'M', left: 0 }, { name: 'L', left: 8 }],
};
const to = {
  ...from, id: 'p2', sku: 'ABC2', locationId: 'b', locationLabel: 'Madina', stockQty: 0,
  sizes: [{ name: 'L', left: 0 }, { name: 'M', left: 0 }],
};
const sent = {
  id: 'move1', productName: from.name, barcode: from.barcode, quantity: 6, receivedQty: 0, returnedQty: 0,
  remainingQty: 6, size: 'L', sizeGroup: from.sizeGroup, fromProductId: from.id, toProductId: to.id,
  fromSku: from.sku, toSku: to.sku, fromLocationId: from.locationId, toLocationId: to.locationId,
  fromLabel: from.locationLabel, toLabel: to.locationLabel, createdAt: '2026-12-31T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z',
};
const partial = { ...sent, receivedQty: 2, remainingQty: 4 };
const scope = { businessProfileId: 'biz-1', success: true };
const ok = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const saved = (body, transfer, extra) => ok({ ...scope, transfer, requestId: body.requestId, replayed: false, ...extra });

function shop({ products = [from, to], records = [], post, read, ...options } = {}) {
  const mounted = mountPage(RetailInventory, { type: 'RETAIL', route: '/retail-inventory', ...options });
  const requests = [];
  const standIn = window.fetch;
  window.fetch = async (url, init) => {
    if (!String(url).includes(path)) return standIn(url, init);
    const body = init.body && JSON.parse(init.body);
    requests.push({ path: String(url).slice(String(url).indexOf(path)), body,
      business: new Headers(init.headers).get('x-azaman-business'), method: init.method || 'GET' });
    if (body) return post(body, records);
    return ok(read || { ...scope, products, transfers: records });
  };
  return { ...mounted, requests, posts: () => requests.filter(r => r.method === 'POST') };
}

const button = (name, root = screen) => root.getByRole('button', { name });
const click = (name, root) => fireEvent.click(button(name, root));
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/i);
async function open() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Transfers' }));
  await screen.findByRole('heading', { name: 'Branch transfers' });
}

beforeAll(() => stubBrowser());
afterEach(cleanup);

describe('Shop stock transfers', () => {
  it('counts the exact barcode within a size and requires review before any branch receipt', async () => {
    const s = shop({ records: [sent], post: (body, rows) => {
      rows[0] = partial;
      return saved(body, partial);
    } });
    await open();
    click('Receive at Madina');
    await waitFor(() => expect(button('Count by barcode')).toBeVisible());
    click('Count by barcode');
    const scan = code => {
      change('Unit barcode', code);
      fireEvent.keyDown(screen.getByLabelText('Unit barcode'), { key: 'Enter' });
    };
    scan('1234');
    expect(screen.getByText(/No matching unit/)).toBeVisible();
    expect(button('Review count')).toBeDisabled();
    scan('001234');
    scan('001234');
    scan('001234');
    click('Remove one Linen shirt · L');
    expect(screen.getByText('Linen shirt · L · 2 of 6')).toBeVisible();
    expect(s.posts()).toHaveLength(0);
    click('Review count');
    expect(screen.getByLabelText('Units')).toHaveValue('2');
    click('Review');
    expect(s.posts()).toHaveLength(0);
    click('Confirm receipt');
    await screen.findByText('Partly in transit');
    expect(s.posts()).toHaveLength(1);
    expect(s.posts()[0].body).toEqual({ kind: 'RECEIVE', quantity: 2, expectedRemaining: 6, requestId: uuid });
    click('Return to Osu');
    await waitFor(() => expect(button('Count by barcode')).toBeVisible());
    click('Count by barcode');
    for (let i = 0; i < 5; i++) scan('001234');
    expect(screen.getByText(/Already counted the full quantity/)).toBeVisible();
    expect(screen.getByText('Linen shirt · L · 4 of 4')).toBeVisible();
    click('Discard scans');
    expect(screen.getByLabelText('Units')).toHaveValue('');
    expect(s.posts()).toHaveLength(1);
  });

  it('requires a destination and a size before dispatch scanning and forgets counts on loss of access', async () => {
    const s = shop({ as: 'staff', rights: 'retail.view,retail.manage' });
    await open();
    click('Send stock');
    change('From branch', from.locationId);
    change('Product', from.id);
    change('To branch and product', to.id);
    expect(screen.queryByText('Count by barcode')).toBeNull();
    change('Size', 'L');
    await waitFor(() => expect(button('Count by barcode')).toBeVisible());
    click('Count by barcode');
    change('Unit barcode', from.barcode);
    click('Count unit');
    expect(screen.getByText('Linen shirt · L · 1 of 8')).toBeVisible();
    s.client.setQueryData(rightsKey(s.auth.bizProfile.id, s.auth.user.id), ['retail.view']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByLabelText('Unit barcode')).toBeNull();
    expect(s.posts()).toHaveLength(0);
  });

  it.each([{ as: 'admin' }, { as: 'staff', rights: 'retail.view' }, { type: 'RESTAURANT' }])(
    'never requests a transfer list without the resolved shop management role (%o)', async auth => {
      const s = shop(auth);
      await screen.findByTestId('retail-low-stock');
      expect(screen.queryByRole('tab', { name: 'Transfers' })).toBeNull();
      expect(s.requests).toHaveLength(0);
    },
  );

  it('keeps barcode, separate branches, size range and whole available units authoritative', () => {
    expect(canConnect(from, to)).toBe(true);
    for (const change of [{ id: from.id }, { locationId: from.locationId }, { sku: from.sku }, { barcode: '1234' },
      { sizeGroup: 'kids' }, { sizes: null }, { sizes: [{ name: 'm' }, { name: 'L' }] }]) {
      expect(canConnect(from, { ...to, ...change })).toBe(false);
    }
    for (const raw of ['0', '1.1', '1e1', '-1', '1000001']) expect(quantityOf(raw, 2000000)).toBeNull();
    expect(quantityOf('1000000', 1000000)).toBe(1000000);
  });

  it('withdraws a pending confirmation when the manager loses stock access', async () => {
    const s = shop({ as: 'staff', rights: 'retail.view,retail.manage', records: [sent] });
    await open();
    click('Receive at Madina');
    change('Units', '2');
    click('Review');
    expect(within(screen.getByRole('dialog')).getByText(/Transfer move1/)).toBeTruthy();
    s.client.setQueryData(rightsKey(s.auth.bizProfile.id, s.auth.user.id), ['retail.view']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('tab', { name: 'Transfers' })).toBeNull();
    expect(screen.queryByText(/Transfer move1/)).toBeNull();
    expect(s.posts()).toHaveLength(0);
  });

  it('uses the selected branch products and size exactly once, then reloads server stock', async () => {
    const s = shop({
      products: [from, to, { ...to, id: 'p3', sku: 'ABC3', barcode: 'different' }],
      post: (body, rows) => { rows.push(sent); return saved(body, sent); },
    });
    expect(s.requests).toHaveLength(0);
    await open();
    click('Send stock');
    change('From branch', from.locationId);
    change('Product', from.id);
    const destination = screen.getByLabelText('To branch and product');
    expect([...destination.options].map(o => o.value)).toEqual(['', to.id]);
    change('To branch and product', to.id);
    expect([...screen.getByLabelText('Size').options].map(o => o.value)).toEqual(['', 'L']);
    change('Size', 'L');
    change('Units', '9');
    expect(button('Review')).toBeDisabled();
    change('Units', '6');
    click('Review');
    expect(screen.getByText('To Madina · Linen shirt · ABC2')).toBeTruthy();
    expect(s.posts()).toHaveLength(0);
    click('Send from branch');
    await screen.findByText('In transit');
    expect(s.requests.map(call => call.method)).toEqual(['GET', 'POST', 'GET']);
    expect(s.requests.every(call => call.business === 'biz-1')).toBe(true);
    expect(s.posts()[0].body).toEqual({
      fromProductId: 'p1', toProductId: 'p2', fromLocationId: 'a', toLocationId: 'b',
      fromSku: 'ABC1', toSku: 'ABC2', barcode: '001234', quantity: 6, size: 'L', sizeGroup: 'shirts', requestId: uuid,
    });
  });

  it('recovers a lost receipt with the exact request and closes the remainder only after a physical return', async () => {
    const s = shop({
      as: 'staff', rights: 'retail.view,retail.manage', records: [sent],
      post: (body, rows) => {
        if (s.posts().length === 1) throw new Error('connection lost');
        rows[0] = body.kind === 'RECEIVE' ? partial : { ...partial, returnedQty: 4, remainingQty: 0 };
        return saved(body, rows[0], { replayed: body.kind === 'RECEIVE' });
      },
    });
    await open();
    click('Receive at Madina');
    change('Units', '2');
    click('Review');
    click('Confirm receipt');
    await screen.findByText(/result is unknown/);
    expect(screen.queryByText('Edit')).toBeNull();
    expect(screen.queryByText(/Transfer recorded/)).toBeNull();
    click('Retry same request');
    await screen.findByText('Partly in transit');
    expect(s.posts()[1]).toEqual(s.posts()[0]);
    expect(s.posts()[0].path).toBe(path + '/move1/actions');
    expect(s.posts()[0].body).toEqual({ kind: 'RECEIVE', quantity: 2, expectedRemaining: 6, requestId: uuid });
    click('Return to Osu');
    change('Units', '5');
    expect(button('Review')).toBeDisabled();
    change('Units', '4');
    click('Review');
    expect(screen.getByText(/physically back at Osu/)).toBeTruthy();
    click('Confirm return');
    fireEvent.click(await screen.findByText('Recently closed transfers (1)'));
    expect(screen.getByText('Sent 6 · Received 2 · Returned 4 · Remaining 0')).toBeVisible();
    expect(screen.queryByText('Receive at Madina')).toBeNull();
    expect(s.posts()[2].body).toEqual({ kind: 'RETURN', quantity: 4, expectedRemaining: 4, requestId: uuid });
    expect(s.posts()[2].body.requestId).not.toBe(s.posts()[0].body.requestId);
  });

  it('sends unsized goods up to destination capacity and accepts a replay with a later receipt', async () => {
    const plain = { sizeGroup: null, sizes: null };
    const delivered = { ...sent, sizeGroup: null, size: null, receivedQty: 6, remainingQty: 0 };
    const s = shop({
      products: [{ ...from, ...plain }, { ...to, ...plain, stockQty: 999994 }],
      post: (body, records) => {
        if (s.posts().length === 1) throw new Error('lost dispatch');
        records.push(delivered);
        return saved(body, delivered, { replayed: true });
      },
    });
    await open();
    click('Send stock');
    change('From branch', from.locationId);
    change('Product', from.id);
    change('To branch and product', to.id);
    expect(screen.queryByLabelText('Size')).toBeNull();
    change('Units', '7');
    expect(button('Review')).toBeDisabled();
    change('Units', '6');
    click('Review');
    click('Send from branch');
    await screen.findByText(/result is unknown/);
    click('Retry same request');
    fireEvent.click(await screen.findByText('Recently closed transfers (1)'));
    expect(screen.getByText('Received')).toBeVisible();
    expect(s.posts()[0].body).toMatchObject({ sizeGroup: null, size: null, quantity: 6 });
    expect(s.posts()[0]).toEqual(s.posts()[1]);
  });

  it('does not show another shop, an invalid balance or duplicate transfers as an empty list', async () => {
    for (const changes of [{ businessProfileId: 'elsewhere' }, { transfers: [{ ...sent, receivedQty: 2 }] },
      { transfers: [sent, sent] }, { products: [{ ...from, stockQty: 2 }] }]) {
      shop({ read: { ...scope, products: [from, to], transfers: [sent], ...changes } });
      fireEvent.click(await screen.findByRole('tab', { name: 'Transfers' }));
      await screen.findByText(/stock transfers could not be loaded/i);
      expect(screen.queryByText('No transfers in transit.')).toBeNull();
      expect(screen.queryByText('Send stock')).toBeNull();
      cleanup();
    }
  });

  it.each([{ requestId: 'wrong' }, { businessProfileId: 'elsewhere' }, { transfer: sent },
    { transfer: { ...partial, id: 'elsewhere' } }, { transfer: { ...partial, fromLocationId: 'elsewhere' } }])(
    'keeps an unmatched response on review (%o)', async extra => {
      shop({ records: [sent], post: body => saved(body, partial, extra) });
      await open();
      click('Receive at Madina');
      change('Units', '2');
      click('Review');
      click('Confirm receipt');
      await waitFor(() => expect(screen.getByText(/result is unknown/)).toBeVisible());
      expect(screen.queryByText(/Transfer recorded/)).toBeNull();
    },
  );

  it('blocks another confirmation after a conflict and clears sensitive details on refusal', async () => {
    const s = shop({ records: [sent], post: () => ok({ success: false, message: 'Private error' }, s.posts().length === 1 ? 409 : 403) });
    await open();
    for (const status of [409, 403]) {
      click('Receive at Madina');
      change('Units', '2');
      click('Review');
      click('Confirm receipt');
      if (status === 409) {
        await screen.findByText(/could not be recorded/);
        expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Confirm receipt' })).toBeNull();
        click('Refresh transfers');
        await screen.findByText('In transit');
      }
    }
    await screen.findByText(/needs retail.manage/);
    expect(screen.queryByText('Linen shirt')).toBeNull();
    expect(screen.queryByText('Private error')).toBeNull();
    expect(s.posts()).toHaveLength(2);
  });
});
