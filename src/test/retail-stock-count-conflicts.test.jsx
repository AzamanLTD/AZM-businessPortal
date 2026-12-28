// The Stock counts tab when stock moves under a count, on the real Products
// page behind the stand-in server, which refuses what the server refuses.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import RetailInventory from '@/pages/RetailInventory';
import { countLine } from '@/components/commerce/retailModel';
import { mountPage, requests, stubBrowser } from './commerce/harness';

// SC-00003 is open with its first three products counted: r1 Shea butter, r2 Black soap, r3 Kente strip scarf.
const SHEA = 'Shea butter 250g';
const rowOf = async (name) => {
  const table = await screen.findByTestId('retail-count-items');
  return (await within(table).findByText(name)).closest('tr');
};
const openCount = async (options = {}) => {
  const page = mountPage(RetailInventory, { route: '/retail-inventory', ...options });
  fireEvent.click(await screen.findByRole('tab', { name: /Stock counts/ }));
  fireEvent.click(within(await screen.findByTestId('retail-stock-counts')).getByRole('button', { name: 'SC-00003' }));
  await rowOf(SHEA);
  return page;
};
const server = async (method, path, body) => (await window.fetch(`/api/business-os/retail${path}`, { method, body: body && JSON.stringify(body) })).json();
/** Someone else sells, receives or corrects a product; `reread` is the page hearing of it. */
const move = (id, stockQty) => server('PATCH', `/products/${id}/barcode`, { stockQty });
const reread = (page) => act(() => page.client.invalidateQueries({ queryKey: ['retail', 'stock-counts'] }));
const theCount = async () => (await server('GET', '/stock-counts')).stockCounts.find((c) => c.countNumber === 'SC-00003');
const lineOf = async (id) => (await theCount()).items.find((i) => i.productId === id);
const type = (field, value) => { fireEvent.focus(field); fireEvent.change(field, { target: { value } }); fireEvent.blur(field); };
const reconcileButton = () => screen.getByRole('button', { name: 'Reconcile and apply' });

describe('Stock counts when stock moves', () => {
  beforeAll(() => stubBrowser());
  afterEach(cleanup);

  it('requires a fresh review if a colleague changes the count during confirmation', async () => {
    const page = await openCount();
    const count = await theCount();
    const line = await lineOf('r1');
    fireEvent.click(reconcileButton());
    const dialog = await screen.findByRole('dialog');
    await server('PATCH', '/stock-counts/' + count.id + '/items/' + line.id, { countedQty: 0, systemQty: line.systemQty });
    await reread(page);
    expect(await within(dialog).findByText(/The count changed/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Reconcile and apply' })).toBeDisabled();
  });

  it('does not overwrite another count while a worker is typing', async () => {
    await openCount();
    const count = await theCount();
    const line = await lineOf('r1');
    const row = await rowOf(SHEA);
    const field = within(row).getByRole('textbox');
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '9' } });
    await server('PATCH', '/stock-counts/' + count.id + '/items/' + line.id, { countedQty: 0, systemQty: line.systemQty });
    fireEvent.blur(field);
    expect(await within(row).findByText(/The count changed/)).toBeTruthy();
    await waitFor(() => expect(field).toHaveValue('0'));
    expect((await lineOf('r1')).countedQty).toBe(0);
  });

  it('refuses a manual stock correction from a stale product dialog', async () => {
    mountPage(RetailInventory, { route: '/retail-inventory' });
    fireEvent.click(await screen.findByRole('button', {name: 'Edit ' + SHEA}));
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText(/Stock on hand/);
    const seen = Number(field.value);
    type(field, '31');
    await move('r1', 40);
    fireEvent.click(within(dialog).getByRole('button', {name:'Save'}));
    expect(await within(dialog).findByText(/Stock changed/)).toBeTruthy();
    expect((await server('PATCH','/products/r1/barcode',{stockQty:31,expectedStockQty:seen})).code).toBe('STOCK_COUNT_CHANGED');
    expect((await server('PATCH','/products/r1/barcode',{stockQty:31,expectedStockQty:40})).success).toBe(true);
  });

  it('asks for only the moved product again, then reconciles', async () => {
    const page = await openCount();
    const soap = await lineOf('r2');
    await move('r1', 40);
    await reread(page);

    const row = await rowOf(SHEA);
    await waitFor(() => expect(within(row).getByTestId('count-row-stale').textContent).toMatch(/^Stock moved after you counted/));
    expect(within(row).getByText('40')).toBeTruthy();
    expect(within(row).getByText(/^was /)).toBeTruthy();
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(screen.getAllByTestId('count-row-stale')).toHaveLength(1);
    expect(screen.getByTestId('count-stale').textContent).toMatch(/1 product was .* Count it again/);
    expect(reconcileButton()).toBeDisabled();

    fireEvent.click(within(row).getByRole('button', { name: `Count ${SHEA} again` }));
    const field = within(row).getByLabelText(`Counted quantity for ${SHEA}`);
    expect(field).toHaveValue(''); // the old count is not offered
    expect(field).toHaveFocus();
    type(field, '39');
    await waitFor(() => expect(screen.queryByTestId('count-stale')).toBeNull());
    expect(await lineOf('r1')).toMatchObject({ systemQty: 40, countedQty: 39, discrepancy: -1 });
    expect(await lineOf('r2')).toMatchObject({ systemQty: soap.systemQty, countedQty: soap.countedQty });

    fireEvent.click(reconcileButton());
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reconcile and apply' }));
    await waitFor(async () => expect((await theCount()).status).toBe('RECONCILED'));
  });

  it('a sale the page has not heard of: the figure is refused, cleared, and the row reads again', async () => {
    await openCount();
    await move('r4', 7);
    type(screen.getByLabelText('Counted quantity for Cocoa powder 500g'), '29');
    const row = await rowOf('Cocoa powder 500g');
    expect((await within(row).findByTestId('count-row-error')).textContent).toMatch(/Not saved\. Stock moved while this product was being counted/);
    await waitFor(() => expect(within(row).getByText('7')).toBeTruthy());
    expect(within(row).getByRole('textbox')).toHaveValue('');
    expect((await lineOf('r4')).countedQty).toBeNull();
    // Never counted, so nothing to replace: it is typed against the figure now shown.
    type(within(row).getByRole('textbox'), '6');
    await waitFor(async () => expect(await lineOf('r4')).toMatchObject({ systemQty: 7, countedQty: 6 }));
  });

  it('a sale during reconciling: nothing is applied and the dialog and rows say why', async () => {
    await openCount();
    fireEvent.click(reconcileButton());
    const dialog = await screen.findByRole('dialog');
    await move('r1', 1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reconcile and apply' }));
    expect((await screen.findByTestId('count-reconcile-error')).textContent).toMatch(/Shea butter 250g.*No quantities were changed/);
    await waitFor(() => expect(screen.getByTestId('count-stale')).toBeTruthy());
    expect(within(dialog).getByRole('button', { name: 'Reconcile and apply' })).toBeDisabled();
    expect((await theCount()).status).toBe('OPEN');
    expect(requests().filter((l) => / POST .*\/reconcile$/.test(l))).toHaveLength(1);
  });

  it('a product no longer tracked is taken out, not counted', async () => {
    const page = await openCount();
    await move('r1', null);
    await reread(page);
    const row = await rowOf(SHEA);
    fireEvent.click(await within(row).findByRole('button', { name: `Take ${SHEA} out of the count` }));
    await waitFor(() => expect(screen.queryByTestId('count-stale')).toBeNull());
    expect((await lineOf('r1')).countedQty).toBeNull();
    expect(reconcileButton()).toBeEnabled();
  });

  it('staff who may only look see what moved, and are offered nothing', async () => {
    const page = await openCount({ as: 'staff', rights: 'retail.view' });
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const answer = await real(input, init);
      if (!String(input?.url || input).endsWith('/retail/stock-counts')) return answer;
      const body = await answer.json();
      body.stockCounts.flatMap((c) => (c.status === 'OPEN' ? c.items : [])).filter((i) => i.productId === 'r1').forEach((i) => Object.assign(i, { currentQty: 40, stockState: 'CHANGED' }));
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    await reread(page);
    const row = await rowOf(SHEA);
    expect(await within(row).findByTestId('count-row-stale')).toBeTruthy();
    expect(within(row).queryByRole('button')).toBeNull();
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reconcile and apply' })).toBeNull();
  });

  it('a closed count, or a server that sends no stock state, reads as recorded', () => {
    expect(countLine({ systemQty: 5, countedQty: 4 })).toEqual({ counted: 4, now: 5, moved: false, recount: false, unusable: null });
  });
});
