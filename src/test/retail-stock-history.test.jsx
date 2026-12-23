// The History tab on the real Products page, behind the stand-in server.
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';

import RetailInventory from '@/pages/RetailInventory';
import { asked, mountPage, stubBrowser } from './commerce/harness';

const RETAIL = { route: '/retail-inventory' };
const openHistory = async () => fireEvent.click(await screen.findByRole('tab', { name: 'History' }));

describe('Products, History tab', () => {
  beforeAll(() => stubBrowser());
  afterEach(cleanup);

  it('is asked for only when opened, and shows deliveries and counts in units', async () => {
    mountPage(RetailInventory, RETAIL);
    await screen.findByTestId('retail-low-stock');
    expect(asked('/retail/stock-movements')).toBe(false);
    await openHistory();
    const list = await screen.findByTestId('stock-movements');
    expect(list.textContent).toMatch(/Received from supplier/);
    expect(list.textContent).toMatch(/\+\d+ units/);
    expect(list.textContent).toMatch(/Stock count/);
    expect(list.textContent).not.toMatch(/undefined|NaN|USDC|GH₵/);
  });

  it('a worker with only retail.view may read it', async () => {
    mountPage(RetailInventory, { ...RETAIL, as: 'staff', rights: 'retail.view' });
    await openHistory();
    expect(await screen.findByTestId('stock-movements')).toBeTruthy();
  });

  it('a failure is said, never drawn as nothing moved', async () => {
    mountPage(RetailInventory, { ...RETAIL, fail: 'stock-movements' });
    await openHistory();
    expect(await screen.findByTestId('stock-history-failed')).toBeTruthy();
  });
});
