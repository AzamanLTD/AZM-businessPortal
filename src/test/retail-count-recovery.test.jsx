import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import RetailInventory from '@/pages/RetailInventory';
import { forget, lineKey, recover, remember } from '@/components/commerce/stockCountDrafts';
import { mountPage, requests, stubBrowser } from './commerce/harness';

const product = 'Cocoa powder 500g';
const quantity = () => screen.findByLabelText('Counted quantity for ' + product);
const writes = () => requests().filter(line => line.includes('PATCH /api/business-os/retail/stock-counts/'));
const reconcile = () => screen.getByRole('button', { name: 'Reconcile and apply' });
const open = async () => {
  fireEvent.click(within(await screen.findByTestId('retail-stock-counts')).getByRole('button', { name: 'SC-00003' }));
  return quantity();
};
async function start(options = {}) {
  const page = mountPage(RetailInventory, { route: '/retail-inventory', ...options });
  fireEvent.click(await screen.findByRole('tab', { name: /Stock counts/ }));
  const field = await open();
  return { page, field };
}
function type(field, value) {
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
}

describe('interrupted retail stock counts', () => {
  beforeAll(() => stubBrowser());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('keeps a counted sheet editable until reconciliation, just like mobile', async () => {
    const { field } = await start({ extra: 'sheet=counted' });
    expect(field).toBeEnabled();
    type(field, '7');
    expect(reconcile()).toBeDisabled();
    fireEvent.blur(field);
    await waitFor(() => expect(writes()).toHaveLength(1));
    await waitFor(() => expect(reconcile()).toBeEnabled());
    expect(field).toHaveValue('7');
  });

  it('recovers a zero after remount and requires an explicit save', async () => {
    const { page, field } = await start();
    type(field, '0');
    expect(reconcile()).toBeDisabled();
    page.unmount();
    const { field: recovered } = await start();
    expect(recovered).toHaveValue('0');
    expect(reconcile()).toBeDisabled();
    fireEvent.focus(recovered);
    fireEvent.blur(recovered);
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft for ' + product }));
    await waitFor(() => expect(reconcile()).toBeEnabled());
    expect(writes()).toHaveLength(1);
    expect(recovered).toHaveValue('0');
    expect(screen.queryByText(/Unsaved quantity/)).toBeNull();
  });

  it('a failed write cannot silently reconcile or retry on reconnect', async () => {
    const { field } = await start();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    type(field, '29');
    fireEvent.blur(field);
    expect(await screen.findByTestId('count-row-error')).toHaveTextContent(/Not saved/);
    expect(reconcile()).toBeDisabled();
    online.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
    });
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft for ' + product }));
    expect(field).toHaveValue('');
    expect(reconcile()).toBeEnabled();
    expect(writes()).toHaveLength(0);
  });

  it('does not accept another line as the receipt for this count', async () => {
    const { field } = await start();
    const fetch = window.fetch;
    window.fetch = async (input, init) => init?.method === 'PATCH'
      ? new Response(JSON.stringify({ success: true, item: { id: 'wrong', countedQty: 6 } }), { status: 200 })
      : fetch(input, init);
    try {
      type(field, '6');
      fireEvent.blur(field);
      expect(await screen.findByTestId('count-row-error')).toHaveTextContent(/Not saved/);
      expect(reconcile()).toBeDisabled();
    } finally { window.fetch = fetch; }
  });

  it('does not retain local quantities after desk sign-out clears the query cache', async () => {
    const { page, field } = await start();
    type(field, '27');
    fireEvent.click(screen.getByRole('button', { name: 'All counts' }));
    expect((await open()).value).toBe('27');
    expect(Object.keys(sessionStorage).some(k => k.startsWith('retail-count-draft:'))).toBe(true);
    page.unmount();
    page.client.removeQueries();
    expect(Object.keys(sessionStorage).some(k => k.startsWith('retail-count-draft:'))).toBe(false);
  });

  it('isolates identities, rejects a stale shelf or changed line, and expires saved edits', () => {
    const row = { id: 'line', productId: 'p1' };
    const key = lineKey('east', 7, 'count1', row);
    const first = remember(key, '8', 4, null);
    expect(recover(lineKey('east', 8, 'count1', row), 4, null)).toBeNull();
    expect(recover(lineKey('west', 7, 'count1', row), 4, null)).toBeNull();
    expect(recover(lineKey('east', 7, 'count2', row), 4, null)).toBeNull();
    expect(recover(key, 4, null).value).toBe('8');
    remember(key, '9', 4, null);
    forget(key, first);
    expect(recover(key, 4, null).value).toBe('9');
    expect(recover(key, 5, null)).toBeNull();
    remember(key, '9', 4, null);
    expect(recover(key, 4, 1)).toBeNull();
    remember(key, '9', 4, null);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60 * 1000);
    expect(recover(key, 4, null)).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
  });
});
