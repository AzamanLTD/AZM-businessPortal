// The Products (retail stock) and Reviews pages, mounted for real behind the
// stand-in servers (e2e/standin: home.js answers low stock and the review
// totals, counter.js the product list, commerce.js the rest, as the server does).
//
//   import { registerRetailTests, registerReviewsTests } from './retail-reviews.cases';
//   registerRetailTests();
//   registerReviewsTests();
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

import RetailInventory from '@/pages/RetailInventory';
import Reviews from '@/pages/Reviews';
import { asked, askedWith, mountPage, requests, stubBrowser } from './harness';

const RETAIL = { route: '/retail-inventory' };
const REVIEWS = { route: '/reviews' };
const settle = () => new Promise((r) => setTimeout(r, 30));
const buttonsNamed = (re) => screen.queryAllByRole('button').filter((b) => re.test(b.getAttribute('aria-label') || b.textContent));
const openTab = (name) => fireEvent.click(screen.getByRole('tab', { name }));

/** Every body the page sends, by "VERB path", read off the stand-in's fetch. */
function watchBodies() {
  const sent = [];
  const real = window.fetch;
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (init.body) sent.push({ call: `${(init.method || 'GET').toUpperCase()} ${url.replace(/^https?:\/\/[^/]+/, '')}`, body: JSON.parse(init.body) });
    return real(input, init);
  };
  return sent;
}

// ═════════════════════════════════════════════════════════════════════════════
// Products (/retail-inventory)
// ═════════════════════════════════════════════════════════════════════════════
// commerce.js: suppliers sup-1..sup-5; purchase orders PO-00001..PO-00008
// (PO-00001: 40 Shea butter at GH₵ 50.40 + 60 Black soap at GH₵ 16.80 = GH₵ 3,024.00, in cedis;
// PO-00006 was made before costs were kept in cedis: USDC only);
// products r1..r7 have a cedi cost (Shea butter GH₵ 50.40); r8 Dried hibiscus has only a USDC cost.
// stock counts SC-00001, SC-00002 (reconciled) and SC-00003 (open, 3 of 8 counted).
// home.js: low stock is every active product at or under its threshold (e2e/standin/catalogRows.js):
// Shea butter 250g (2 on hand), Black soap (0), Palm oil 1L (6 of 8): 3 in all. The menu items
// are not counted (stockQty null, the column has no default), so they are never "low".

export function registerRetailTests() {
  describe('Products / retail stock (commerce)', () => {
    beforeAll(() => stubBrowser());

    // ── (a) real data, in the server's fields ────────────────────────────────
    describe('shows what the server sent', () => {
      it('lists the low-stock products with what is on hand', async () => {
        mountPage(RetailInventory, RETAIL);
        const table = await screen.findByTestId('retail-low-stock');
        const shea = within(table).getByText('Shea butter 250g').closest('tr');
        expect(within(shea).getByText('SB-250')).toBeTruthy();
        expect(within(shea).getAllByRole('cell')[1].textContent).toBe('2Alert at 5');
        const soap = within(table).getByText('Black soap').closest('tr');
        expect(within(soap).getAllByRole('cell')[1].textContent).toBe('0Alert at 5');
        await waitFor(() => expect(screen.getByTestId('retail-stat-low')).toHaveAttribute('data-state', 'ready'));
        expect(within(screen.getByTestId('retail-stat-low')).getByText('3')).toBeTruthy();
        // A menu item nobody counts is never on the list.
        expect(within(table).queryByText('Kelewele')).toBeNull();
        // The barcodes table is the product list, read in full (the server gives 50 a page).
        const products = await screen.findByTestId('retail-product-table');
        expect(within(products).getByText('Jollof rice with grilled chicken')).toBeTruthy();
        expect(askedWith('GET', '/api/business/products?limit=50')).toBe(true);
      });

      it('marks a counted product at 0 sold out, as the shop chose to show it', async () => {
        mountPage(RetailInventory, RETAIL);
        const products = await screen.findByTestId('retail-product-table');
        const soap = within(products).getByText('Black soap').closest('tr');
        expect(within(soap).getByText('Sold out')).toBeTruthy();
        const kelewele = within(products).getByText('Kelewele').closest('tr');
        expect(within(kelewele).getByText('Not tracked')).toBeTruthy();
        expect(within(kelewele).queryByText(/Sold out|Low stock/)).toBeNull();
      });

      it('lets the owner choose to hide a sold-out product, sending only that', async () => {
        mountPage(RetailInventory, RETAIL);
        await screen.findByTestId('retail-product-table');
        fireEvent.click(screen.getByRole('button', { name: 'Edit Black soap' }));
        const choice = await screen.findByTestId('product-out-of-stock-display');
        const select = choice.tagName === 'SELECT' ? choice : within(choice).getByRole('combobox');
        expect(select).toHaveValue('SHOW_SOLD_OUT');
        fireEvent.change(select, { target: { value: 'HIDE' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/business-os\/retail\/products\/[^/]+\/barcode$/.test(l))).toBe(true));
        // The table reads the product list again and shows the new choice.
        await waitFor(() => expect(within(screen.getByTestId('retail-product-table')).getByText('Black soap').closest('tr').textContent).toContain('Sold out, hidden'));
      });

      it('names a supplier', async () => {
        mountPage(RetailInventory, RETAIL);
        openTab(/Suppliers/);
        const table = await screen.findByTestId('retail-suppliers');
        expect(within(table).getByText("Tamale Shea Women's Cooperative")).toBeTruthy();
        expect(within(table).getByText('Hajia Memuna')).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('retail-stat-suppliers')).toHaveAttribute('data-state', 'ready'));
        expect(within(screen.getByTestId('retail-stat-suppliers')).getByText('5')).toBeTruthy();
      });

      it('shows a purchase order with its number, supplier and total in cedis', async () => {
        mountPage(RetailInventory, RETAIL);
        openTab(/Purchase orders/);
        const table = await screen.findByTestId('retail-purchase-orders');
        const row = within(table).getByRole('button', { name: 'PO-00001' }).closest('tr');
        expect(within(row).getByText("Tamale Shea Women's Cooperative")).toBeTruthy();
        expect(within(row).getByText('GH₵ 3,024.00')).toBeTruthy();
        expect(within(row).getByText('Waiting for delivery')).toBeTruthy();
        // its lines, with unit costs and line totals in cedis, exactly (never "≈")
        fireEvent.click(within(row).getByRole('button', { name: 'PO-00001' }));
        const dialog = await screen.findByText('Purchase order PO-00001');
        const sheet = dialog.parentElement;
        expect(within(sheet).getByText('GH₵ 50.40')).toBeTruthy();
        expect(within(sheet).getByText('GH₵ 2,016.00')).toBeTruthy();
        expect(within(sheet).getByText('GH₵ 16.80')).toBeTruthy();
        expect(within(sheet).getByText('GH₵ 1,008.00')).toBeTruthy();
        expect(within(sheet).getAllByText('GH₵ 3,024.00').length).toBeGreaterThan(0);
        expect(sheet.textContent).not.toMatch(/≈|USDC|\$/);
        expect(within(sheet).queryByTestId('po-older-order')).toBeNull();
      });

      it('an order made before costs were in cedis says it has no cedi cost, never a USDC figure', async () => {
        mountPage(RetailInventory, RETAIL);
        openTab(/Purchase orders/);
        const table = await screen.findByTestId('retail-purchase-orders');
        const row = within(table).getByRole('button', { name: 'PO-00006' }).closest('tr');
        expect(within(row).getByTestId('po-no-cedi-cost').textContent).toBe('No cedi cost yet');
        expect(table.textContent).not.toMatch(/≈|USDC|\$/);
        fireEvent.click(within(row).getByRole('button', { name: 'PO-00006' }));
        const sheet = (await screen.findByText('Purchase order PO-00006')).parentElement;
        expect(within(sheet).getByTestId('po-older-order').textContent).toMatch(/before costs were kept in cedis/);
        expect(within(sheet).getByTestId('po-no-cedi-cost')).toBeTruthy();
        // 30 at $4.20 = $126: neither the dollars nor a conversion of them (GH₵ 42.00 / 1,260.00 at the rate of 10)
        expect(sheet.textContent).not.toMatch(/≈|USDC|\$|4\.20|126|42\.00|1,260/);
      });

      it('shows each product\'s cost in cedis, and "No cedi cost yet" for a USDC-only cost', async () => {
        mountPage(RetailInventory, RETAIL);
        const table = await screen.findByTestId('retail-product-table');
        const shea = within(table).getByText('Shea butter 250g').closest('tr');
        expect(within(shea).getByText('GH₵ 50.40')).toBeTruthy();
        const hibiscus = within(table).getByText('Dried hibiscus (sobolo) 250g').closest('tr');
        expect(within(hibiscus).getByTestId('no-cedi-cost').textContent).toBe('No cedi cost yet');
        expect(hibiscus.textContent).not.toMatch(/1\.30|13\.00/);
        expect(table.textContent).not.toMatch(/≈|USDC|\$/);
      });

      it('loads current stock handovers only in the count list', async () => {
        mountPage(RetailInventory, RETAIL);
        await screen.findByTestId('retail-product-table');
        expect(asked('/duty-handovers')).toBe(false);
        openTab(/Stock counts/);
        expect(await screen.findByText('No handovers waiting.')).toBeTruthy();
        expect(askedWith('GET', '/api/business-os/duty-handovers?kind=STOCK')).toBe(true);
      });

      it('keeps a supervisor review in view even when all listed stock counts are closed', async () => {
        mountPage(RetailInventory, { ...RETAIL, as: 'staff', rights: 'retail.view,retail.manage' });
        const fetch = window.fetch;
        window.fetch = async (input, init) => {
          const url = String(input);
          if (url.includes('/duty-handovers?kind=STOCK')) {
            return Response.json({ success: true, eligible: [], offers: [],
              review: [{ jobId: 'past', label: 'Previous count', reason: 'EXPIRED' }] });
          }
          const reply = await fetch(input, init);
          if (!url.includes('/retail/stock-counts')) return reply;
          const data = await reply.json();
          return Response.json({ ...data, stockCounts: data.stockCounts.filter(row => row.status === 'RECONCILED') });
        };
        try {
          openTab(/Stock counts/);
          await screen.findByTestId('retail-stock-counts');
          expect(screen.queryByText('SC-00003')).toBeNull();
          expect(await screen.findByText('Review cover for Previous count.')).toBeInTheDocument();
          expect(screen.getByText('Expired')).toBeInTheDocument();
        } finally { window.fetch = fetch; }
      });

      it('names the products of a stock count, never an id tail', async () => {
        mountPage(RetailInventory, RETAIL);
        openTab(/Stock counts/);
        const table = await screen.findByTestId('retail-stock-counts');
        fireEvent.click(within(table).getByRole('button', { name: 'SC-00003' }));
        const items = await screen.findByTestId('retail-count-items');
        await waitFor(() => expect(within(items).getByText('Shea butter 250g')).toBeTruthy());
        for (const name of ['Black soap', 'Kente strip scarf', 'Cocoa powder 500g', 'Palm oil 1L', 'Raffia market basket', 'Krobo bead necklace', 'Dried hibiscus (sobolo) 250g']) {
          expect(within(items).getByText(name)).toBeTruthy();
        }
        expect(within(items).queryAllByTestId('count-row-unnamed')).toHaveLength(0);
        expect(items.textContent).not.toMatch(/Name not loaded|…/);
      });
    });

    // ── (b) a failed feed is a failure, never empty, healthy or 0 ────────────
    describe('a feed that fails says so', () => {
      it('is not "healthy" while it is still loading', () => {
        // Staff: the rights are still being found out on the first render.
        mountPage(RetailInventory, { ...RETAIL, as: 'staff', rights: 'retail.view' });
        expect(screen.queryByText('All stock levels healthy')).toBeNull();
        expect(screen.getByTestId('retail-stat-low')).toHaveAttribute('data-state', 'loading');
        expect(screen.queryByTestId('retail-refused')).toBeNull();
      });

      it('low stock', async () => {
        mountPage(RetailInventory, { ...RETAIL, fail: 'lowstock' });
        await waitFor(() => expect(screen.getByTestId('retail-stat-low')).toHaveAttribute('data-state', 'failed'));
        expect(await screen.findByText('The low-stock list could not be loaded just now.')).toBeTruthy();
        expect(screen.queryByText('All stock levels healthy')).toBeNull();
        expect(screen.queryByTestId('retail-low-stock')).toBeNull();
      });

      it('suppliers', async () => {
        mountPage(RetailInventory, { ...RETAIL, fail: 'suppliers' });
        await waitFor(() => expect(screen.getByTestId('retail-stat-suppliers')).toHaveAttribute('data-state', 'failed'));
        expect(within(screen.getByTestId('retail-stat-suppliers')).queryByText('0')).toBeNull();
        openTab(/Suppliers/);
        expect(await screen.findByText('The suppliers could not be loaded just now.')).toBeTruthy();
        expect(screen.queryByText('No suppliers yet')).toBeNull();
        openTab(/Purchase orders/);
        expect((await screen.findByTestId('po-cannot-make')).textContent).toMatch(/could not be loaded just now/);
        expect(screen.queryByText(/Add an active supplier/)).toBeNull();
      });

      it('purchase orders', async () => {
        mountPage(RetailInventory, { ...RETAIL, fail: 'purchase-orders' });
        await waitFor(() => expect(screen.getByTestId('retail-stat-waiting')).toHaveAttribute('data-state', 'failed'));
        openTab(/Purchase orders/);
        expect(await screen.findByText('The purchase orders could not be loaded just now.')).toBeTruthy();
        expect(screen.queryByText('No purchase orders yet')).toBeNull();
      });

      it('stock counts', async () => {
        mountPage(RetailInventory, { ...RETAIL, fail: 'stock-counts' });
        await waitFor(() => expect(screen.getByTestId('retail-stat-counts')).toHaveAttribute('data-state', 'failed'));
        openTab(/Stock counts/);
        expect(await screen.findByText('The stock counts could not be loaded just now.')).toBeTruthy();
        expect(screen.queryByText('No stock counts yet')).toBeNull();
      });

      it('the product list', async () => {
        mountPage(RetailInventory, { ...RETAIL, fail: 'menu' });
        expect(await screen.findByText('The products could not be loaded just now.')).toBeTruthy();
        expect(screen.queryByText('No products yet')).toBeNull();
        expect(screen.queryByTestId('retail-product-table')).toBeNull();
      });

      it('a brand-new business is told it has none, with real zeros', async () => {
        mountPage(RetailInventory, { ...RETAIL, empty: true });
        expect(await screen.findByText('All stock levels healthy')).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('retail-stat-suppliers')).toHaveAttribute('data-state', 'ready'));
        expect(within(screen.getByTestId('retail-stat-suppliers')).getByText('0')).toBeTruthy();
        openTab(/Suppliers/);
        expect(await screen.findByText('No suppliers yet')).toBeTruthy();
      });
    });

    // ── (c) rights ───────────────────────────────────────────────────────────
    describe('rights', () => {
      // `rights` is always named: without it, counter.js (which answers /employees/me first)
      // gives staff its own default, which holds restaurant.menu.view.
      it('staff without retail.view are not asked for any retail feed and are told the right', async () => {
        mountPage(RetailInventory, { ...RETAIL, as: 'staff', rights: 'orders.view,reservations.manage' });
        const refusal = await screen.findByTestId('retail-refused');
        expect(refusal.textContent).toMatch(/do not have the right/i);
        expect(refusal.textContent).toContain('retail.view');
        expect(refusal.textContent).not.toMatch(/could not be loaded/i);
        await settle();
        expect(asked('/api/business-os/retail/')).toBe(false);
        expect(asked('/api/business/products')).toBe(false);
        expect(screen.queryByText('All stock levels healthy')).toBeNull();
      });

      it('staff with only a menu right read the products, not the stock', async () => {
        mountPage(RetailInventory, { ...RETAIL, as: 'staff', rights: 'restaurant.menu.view' });
        expect((await screen.findByTestId('retail-refused')).textContent).toContain('retail.view');
        expect(await screen.findByTestId('retail-product-table')).toBeTruthy();
        await settle();
        expect(asked('/api/business-os/retail/')).toBe(false);
        expect(asked('/api/business/products')).toBe(true);
        expect(buttonsNamed(/^Edit /)).toHaveLength(0);
      });

      it('staff with only retail.view see everything and are offered no change', async () => {
        mountPage(RetailInventory, { ...RETAIL, as: 'staff', rights: 'retail.view' });
        await screen.findByTestId('retail-low-stock');
        await screen.findByTestId('retail-product-table');
        expect(buttonsNamed(/^Edit /)).toHaveLength(0);
        openTab(/Suppliers/);
        await screen.findByTestId('retail-suppliers');
        expect(buttonsNamed(/Add a supplier|Edit |Delete /)).toHaveLength(0);
        openTab(/Purchase orders/);
        await screen.findByTestId('retail-purchase-orders');
        expect(buttonsNamed(/Make purchase order|^Receive|^Cancel /)).toHaveLength(0);
        openTab(/Stock counts/);
        const counts = await screen.findByTestId('retail-stock-counts');
        expect(buttonsNamed(/New stock count|Start a stock count/)).toHaveLength(0);
        expect(asked('/duty-handovers')).toBe(false);
        fireEvent.click(within(counts).getByRole('button', { name: 'SC-00003' }));
        const items = await screen.findByTestId('retail-count-items');
        expect(within(items).queryAllByRole('textbox')).toHaveLength(0);
        expect(buttonsNamed(/Reconcile/)).toHaveLength(0);
      });

      it('the owner is offered the changes', async () => {
        mountPage(RetailInventory, RETAIL);
        await screen.findByTestId('retail-product-table');
        expect(buttonsNamed(/^Edit /).length).toBeGreaterThan(0);
        openTab(/Purchase orders/);
        await screen.findByTestId('retail-purchase-orders');
        expect(buttonsNamed(/^Receive PO-00001$/)).toHaveLength(1);
        expect(buttonsNamed(/^Make purchase order$/)).toHaveLength(1);
      });
    });

    // ── (d) admin view ───────────────────────────────────────────────────────
    describe('admin view', () => {
      it('says the product list is owner-only and never asks for it', async () => {
        mountPage(RetailInventory, { ...RETAIL, as: 'admin' });
        const refusal = await screen.findByTestId('retail-owner-only-products');
        expect(refusal.textContent).toMatch(/only the owner sees this/i);
        await screen.findByTestId('retail-low-stock'); // the retail routes answer a scoped admin
        await settle();
        expect(asked('/api/business/products')).toBe(false);
        expect(screen.queryByText('No products yet')).toBeNull();
      });
    });

    // ── (e) cost in cedis ────────────────────────────────────────────────────
    describe('cost is entered in cedis', () => {
      it('edits a product\'s cost as cedis and sends an exact cedi string', async () => {
        mountPage(RetailInventory, RETAIL);
        const sent = watchBodies();
        const table = await screen.findByTestId('retail-product-table');
        fireEvent.click(within(table).getByRole('button', { name: 'Edit Shea butter 250g' }));
        const field = await screen.findByLabelText('Cost price (GH₵)');
        expect(field).toHaveValue('50.40');
        expect(screen.queryByText(/USDC/)).toBeNull();
        fireEvent.change(field, { target: { value: '52.5' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/business-os\/retail\/products\/r1\/barcode$/.test(l))).toBe(true));
        expect(sent.find((s) => s.call === 'PATCH /api/business-os/retail/products/r1/barcode').body).toEqual({ costPriceGhs: '52.50' });
        await waitFor(() => expect(within(screen.getByTestId('retail-product-table')).getByText('Shea butter 250g').closest('tr').textContent).toContain('GH₵ 52.50'));
      });

      it('a USDC-only product asks for its cedi cost, empty, and the USDC figure is never shown', async () => {
        mountPage(RetailInventory, RETAIL);
        const table = await screen.findByTestId('retail-product-table');
        fireEvent.click(within(table).getByRole('button', { name: 'Edit Dried hibiscus (sobolo) 250g' }));
        const field = await screen.findByLabelText('Cost price (GH₵)');
        expect(field).toHaveValue('');
        expect(screen.getByText('No cedi cost yet. Enter what one unit costs you, in cedis.')).toBeTruthy();
      });

      it('refuses a cost finer than a pesewa or negative, and sends nothing', async () => {
        mountPage(RetailInventory, RETAIL);
        const table = await screen.findByTestId('retail-product-table');
        fireEvent.click(within(table).getByRole('button', { name: 'Edit Shea butter 250g' }));
        const field = await screen.findByLabelText('Cost price (GH₵)');
        for (const bad of ['1.234', '-2', 'abc']) {
          fireEvent.change(field, { target: { value: bad } });
          fireEvent.click(screen.getByRole('button', { name: 'Save' }));
          expect((await screen.findByTestId('product-stock-error')).textContent).toBe('Cost price must be an amount in cedis of 0 or more, with at most two decimal places.');
        }
        await settle();
        expect(requests().some((l) => / PATCH \/api\/business-os\/retail\/products\//.test(l))).toBe(false);
      });

      it('makes a purchase order in cedis: the product\'s cedi cost comes in, totals are exact, the server gets unitCostGhs', async () => {
        mountPage(RetailInventory, RETAIL);
        const sent = watchBodies();
        openTab(/Purchase orders/);
        await screen.findByTestId('retail-purchase-orders');
        fireEvent.click(screen.getByRole('button', { name: 'Make purchase order' }));
        expect(await screen.findByText('What you are ordering (cost in cedis)')).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'sup-1' } });
        fireEvent.change(screen.getByLabelText('Product for line 1'), { target: { value: 'r1' } });
        expect(screen.getByLabelText('Unit cost in cedis for line 1')).toHaveValue('50.40');
        fireEvent.change(screen.getByLabelText('Quantity for line 1'), { target: { value: '3' } });
        // A second line typed in: 0.10 x 3, added in pesewas (no 0.30000000000000004)
        fireEvent.click(screen.getByRole('button', { name: 'Add a line' }));
        fireEvent.change(screen.getByLabelText('Name for line 2'), { target: { value: 'Paper bags' } });
        fireEvent.change(screen.getByLabelText('Quantity for line 2'), { target: { value: '3' } });
        fireEvent.change(screen.getByLabelText('Unit cost in cedis for line 2'), { target: { value: '0.1' } });
        expect(screen.getByTestId('po-form-total').textContent).toBe('GH₵ 151.50');
        fireEvent.click(screen.getAllByRole('button', { name: 'Make purchase order' }).find((b) => b.getAttribute('type') === 'submit'));
        await waitFor(() => expect(requests().some((l) => /^200 POST \/api\/business-os\/retail\/purchase-orders$/.test(l))).toBe(true));
        const body = sent.find((s) => s.call === 'POST /api/business-os/retail/purchase-orders').body;
        expect(body.items).toEqual([
          { productId: 'r1', productName: 'Shea butter 250g', sku: 'SB-250', quantity: 3, unitCostGhs: '50.40' },
          { productName: 'Paper bags', quantity: 3, unitCostGhs: '0.10' },
        ]);
        const table = await screen.findByTestId('retail-purchase-orders');
        await waitFor(() => expect(within(table).getByText('GH₵ 151.50')).toBeTruthy());
      });

      it('orders in packs: the pack cost comes from the unit cost, the units are spelled out, and receiving adds units', async () => {
        mountPage(RetailInventory, RETAIL);
        const sent = watchBodies();
        openTab(/Purchase orders/);
        await screen.findByTestId('retail-purchase-orders');
        fireEvent.click(screen.getByRole('button', { name: 'Make purchase order' }));
        await screen.findByText('What you are ordering (cost in cedis)');
        fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'sup-1' } });
        fireEvent.change(screen.getByLabelText('Product for line 1'), { target: { value: 'r1' } });
        fireEvent.change(screen.getByLabelText('How line 1 is ordered'), { target: { value: 'PACKS' } });
        // The unit cost is not left standing as the cost of a pack.
        expect(screen.getByLabelText('Cost of one pack in cedis for line 1')).toHaveValue('');
        const make = () => screen.getAllByRole('button', { name: 'Make purchase order' }).find((b) => b.getAttribute('type') === 'submit');
        fireEvent.change(screen.getByLabelText('Units in one pack for line 1'), { target: { value: '1' } });
        expect(screen.getByTestId('po-line-pack-problem')).toBeTruthy();
        expect(make()).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Units in one pack for line 1'), { target: { value: '24' } });
        expect(screen.getByLabelText('Cost of one pack in cedis for line 1')).toHaveValue('1209.60');
        fireEvent.change(screen.getByLabelText('Cost of one pack in cedis for line 1'), { target: { value: '1000' } });
        fireEvent.change(screen.getByLabelText('Number of packs for line 1'), { target: { value: '5' } });
        expect(screen.getByTestId('po-line-units').textContent).toBe('5 packs of 24 is 120 units.');
        expect(screen.getByTestId('po-form-total').textContent).toBe('GH₵ 5,000.00');
        fireEvent.click(make());
        await waitFor(() => expect(sent.some((s) => s.call === 'POST /api/business-os/retail/purchase-orders')).toBe(true));
        expect(sent.find((s) => s.call === 'POST /api/business-os/retail/purchase-orders').body.items).toEqual([
          { productId: 'r1', productName: 'Shea butter 250g', sku: 'SB-250', quantity: 5, unitsPerPack: 24, unitCostGhs: '1000.00' },
        ]);
        fireEvent.click(await screen.findByRole('button', { name: 'Receive PO-00009' }));
        expect(await screen.findByText(/Shea butter 250g, 5 packs of 24 = 120 units/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/business-os\/retail\/purchase-orders\//.test(l))).toBe(true));
        // The page can be reached again once the dialog has gone.
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        openTab(/History/);
        const packed = (await screen.findByText(/Ordered as 5 packs of 24/)).closest('li');
        expect(packed.textContent).toContain('+120 units');
      });

      it('receives a short delivery: only what came is said to the server', async () => {
        mountPage(RetailInventory, RETAIL);
        const sent = watchBodies();
        openTab(/Purchase orders/);
        await screen.findByTestId('retail-purchase-orders');
        fireEvent.click(buttonsNamed(/^Receive PO-/)[0]);
        const what = await screen.findByTestId('po-what-came');
        const [first, ...rest] = within(what).getAllByRole('textbox');
        const ordered = Number(first.value);
        const go = screen.getByRole('button', { name: /^(Receive and add to stock|Mark received)$/ });
        fireEvent.change(first, { target: { value: String(ordered + 1) } });
        expect(go).toBeDisabled();
        [first, ...rest].forEach((field) => fireEvent.change(field, { target: { value: '0' } }));
        expect(screen.getByText(/Nothing came at all/)).toBeTruthy();
        expect(go).toBeDisabled();
        fireEvent.change(first, { target: { value: String(ordered - 1) } });
        fireEvent.click(go);
        await waitFor(() => expect(sent.some((s) => s.call.startsWith('PATCH /api/business-os/retail/purchase-orders/'))).toBe(true));
        const { status, came } = sent.find((s) => s.call.startsWith('PATCH')).body;
        expect(status).toBe('RECEIVED');
        expect(Object.values(came)).toEqual([ordered - 1, ...rest.map(() => 0)]);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      });

      it('a USDC-only product brings in no cost, and a cost finer than a pesewa holds the order back', async () => {
        mountPage(RetailInventory, RETAIL);
        openTab(/Purchase orders/);
        await screen.findByTestId('retail-purchase-orders');
        fireEvent.click(screen.getByRole('button', { name: 'Make purchase order' }));
        await screen.findByText('What you are ordering (cost in cedis)');
        fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'sup-3' } });
        fireEvent.change(screen.getByLabelText('Product for line 1'), { target: { value: 'r8' } });
        expect(screen.getByLabelText('Unit cost in cedis for line 1')).toHaveValue('');
        fireEvent.change(screen.getByLabelText('Unit cost in cedis for line 1'), { target: { value: '15.605' } });
        expect(screen.getByTestId('po-line-cost-problem')).toBeTruthy();
        const make = screen.getAllByRole('button', { name: 'Make purchase order' }).find((b) => b.getAttribute('type') === 'submit');
        expect(make).toBeDisabled();
      });
    });

    // ── (f) counting ─────────────────────────────────────────────────────────
    describe('stock counts', () => {
      it('saves a counted figure when the field is left, once', async () => {
        mountPage(RetailInventory, RETAIL);
        openTab(/Stock counts/);
        fireEvent.click(within(await screen.findByTestId('retail-stock-counts')).getByRole('button', { name: 'SC-00003' }));
        const field = await screen.findByLabelText('Counted quantity for Cocoa powder 500g');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: '2' } });
        fireEvent.change(field, { target: { value: '29' } });
        expect(requests().filter((l) => / PATCH \/api\/business-os\/retail\/stock-counts\//.test(l))).toHaveLength(0);
        fireEvent.blur(field);
        await waitFor(() => expect(requests().filter((l) => /^200 PATCH \/api\/business-os\/retail\/stock-counts\/[^/]+\/items\//.test(l))).toHaveLength(1));
        await waitFor(() => expect(screen.getByLabelText('Counted quantity for Cocoa powder 500g')).toHaveValue('29'));
        expect(screen.queryByTestId('count-row-error')).toBeNull();
      });

      it('shows a refused save on its row', async () => {
        mountPage(RetailInventory, { ...RETAIL, fail: 'stock-count-act' });
        openTab(/Stock counts/);
        fireEvent.click(within(await screen.findByTestId('retail-stock-counts')).getByRole('button', { name: 'SC-00003' }));
        const field = await screen.findByLabelText('Counted quantity for Cocoa powder 500g');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: '29' } });
        fireEvent.blur(field);
        const error = await screen.findByTestId('count-row-error');
        expect(error.textContent).toMatch(/^Not saved\./);
        expect(error.closest('tr').textContent).toContain('Cocoa powder 500g');
      });
    });
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// Reviews
// ═════════════════════════════════════════════════════════════════════════════
// commerce.js: 22 reviews, newest first; the newest is Ama Owusu's 5 stars
// with the reply "Thank you Ama, see you soon!"; 2 have 1 star.
// home.js: the owner's totals are 58 reviews averaging 4.6 (40/12/4/1/1).

const reviewCards = async () => {
  await waitFor(() => expect(screen.getAllByTestId('review-card').length).toBeGreaterThan(0));
  return screen.getAllByTestId('review-card');
};

export function registerReviewsTests() {
  describe('Reviews (commerce)', () => {
    beforeAll(() => stubBrowser());

    // ── (a) real data ────────────────────────────────────────────────────────
    describe('shows what the server sent', () => {
      it('names the customer, the rating and the reply', async () => {
        mountPage(Reviews, REVIEWS);
        const cards = await reviewCards();
        expect(cards).toHaveLength(20); // 22 loaded, 20 shown at first
        expect(screen.getByTestId('reviews-shown-count').textContent).toBe('Showing 20 of 22');
        const first = cards[0];
        expect(within(first).getByText('Ama Owusu')).toBeTruthy();
        expect(within(first).getByRole('img', { name: '5 out of 5 stars' })).toBeTruthy();
        expect(within(first).getByText('Jollof was perfect and it arrived hot.')).toBeTruthy();
        expect(within(first).getByTestId('review-reply').textContent).toContain('Thank you Ama, see you soon!');
        // a reviewer with no display name is shown by username
        expect(screen.getByText('akua.frimpong')).toBeTruthy();
        expect(askedWith('GET', '/api/business-os/marketing/reviews?limit=100')).toBe(true);
      });

      it('takes the figures from the server\'s totals, and a filter does not move them', async () => {
        mountPage(Reviews, REVIEWS);
        await reviewCards();
        await waitFor(() => expect(screen.getByTestId('reviews-stat-total')).toHaveAttribute('data-state', 'ready'));
        expect(asked('/api/business/reviews/stats')).toBe(true);
        // 58 in all (the list holds 22): the figure is the server's count, not the loaded list's
        expect(within(screen.getByTestId('reviews-stat-total')).getByText('58')).toBeTruthy();
        expect(within(screen.getByTestId('reviews-stat-average')).getByText('4.6 / 5')).toBeTruthy();
        expect(within(screen.getByTestId('reviews-stat-low')).getByText('2')).toBeTruthy();
        expect(within(screen.getByTestId('reviews-distribution-5')).getByText('40')).toBeTruthy();

        fireEvent.click(screen.getByRole('tab', { name: '1 star' }));
        await waitFor(() => expect(askedWith('GET', '/api/business-os/marketing/reviews?rating=1')).toBe(true));
        await waitFor(() => expect(screen.getAllByTestId('review-card')).toHaveLength(2));
        expect(within(screen.getByTestId('reviews-stat-total')).getByText('58')).toBeTruthy();
        expect(within(screen.getByTestId('reviews-stat-average')).getByText('4.6 / 5')).toBeTruthy();
        expect(requests().filter((l) => l.includes('/api/business/reviews/stats'))).toHaveLength(1);
      });

      it('filters by source on the server', async () => {
        mountPage(Reviews, REVIEWS);
        await reviewCards();
        fireEvent.change(screen.getByTestId('reviews-source'), { target: { value: 'transit' } });
        await waitFor(() => expect(screen.getAllByTestId('review-card')).toHaveLength(2));
        expect(askedWith('GET', 'source=transit')).toBe(true);
        screen.getAllByTestId('review-card').forEach((card) => expect(within(card).getByText('Trip')).toBeTruthy());
      });
    });

    // ── (b) failures ─────────────────────────────────────────────────────────
    describe('a feed that fails says so', () => {
      it('the list', async () => {
        mountPage(Reviews, { ...REVIEWS, fail: 'review-list' });
        const failed = await screen.findByTestId('reviews-list-failed');
        expect(failed.textContent).toMatch(/could not be loaded just now/i);
        expect(screen.queryByText(/No matching customer reviews|No reviews yet|No reviews match/)).toBeNull();
        expect(screen.queryAllByTestId('review-card')).toHaveLength(0);
        // the totals are another request, and still show
        await waitFor(() => expect(screen.getByTestId('reviews-stat-total')).toHaveAttribute('data-state', 'ready'));
      });

      it('the figures', async () => {
        mountPage(Reviews, { ...REVIEWS, fail: 'reviews' });
        await waitFor(() => expect(screen.getByTestId('reviews-stat-average')).toHaveAttribute('data-state', 'failed'));
        for (const key of ['average', 'total', 'low']) {
          const tile = screen.getByTestId(`reviews-stat-${key}`);
          expect(tile).toHaveAttribute('data-state', 'failed');
          expect(tile.textContent).toMatch(/could not be loaded just now/i);
          expect(tile.textContent).not.toMatch(/0\.0|^0$/);
        }
        expect(await screen.findByTestId('reviews-distribution-failed')).toBeTruthy();
        expect(screen.queryByText('No ratings yet.')).toBeNull();
        expect(await reviewCards()).toHaveLength(20);
      });

      it('both', async () => {
        mountPage(Reviews, { ...REVIEWS, fail: 'review-list,reviews' });
        await screen.findByTestId('reviews-list-failed');
        await waitFor(() => expect(screen.getByTestId('reviews-stat-total')).toHaveAttribute('data-state', 'failed'));
        expect(screen.queryByText('0.0')).toBeNull();
        expect(screen.queryByText(/No reviews/)).toBeNull();
      });

      it('a business with no reviews is told so, with real zeros', async () => {
        mountPage(Reviews, { ...REVIEWS, empty: true });
        expect(await screen.findByText('No reviews yet')).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('reviews-stat-total')).toHaveAttribute('data-state', 'ready'));
        expect(within(screen.getByTestId('reviews-stat-total')).getByText('0')).toBeTruthy();
        expect(within(screen.getByTestId('reviews-stat-average')).getByText('—')).toBeTruthy();
      });
    });

    // ── (c) rights ───────────────────────────────────────────────────────────
    describe('rights', () => {
      it('shows no "Access Denied" while the rights are being found out', async () => {
        mountPage(Reviews, { ...REVIEWS, as: 'staff', rights: 'reviews.view' });
        expect(screen.queryByText(/Access Denied/i)).toBeNull();
        expect(screen.queryByTestId('reviews-no-right')).toBeNull();
        expect(screen.getByTestId('reviews-stat-total')).toHaveAttribute('data-state', 'loading');
        await reviewCards();
        expect(screen.queryByText(/Access Denied/i)).toBeNull();
      });

      it('staff without a review right are not asked, and are told which rights', async () => {
        mountPage(Reviews, { ...REVIEWS, as: 'staff', rights: 'orders.view,retail.view' });
        const refusal = await screen.findByTestId('reviews-no-right');
        expect(refusal.textContent).toMatch(/do not have the right/i);
        expect(refusal.textContent).toContain('marketing.view, reviews.view or reviews.respond');
        await settle();
        expect(asked('/marketing/reviews')).toBe(false);
        expect(asked('/api/business/reviews/stats')).toBe(false);
        expect(screen.queryByText(/Access Denied/i)).toBeNull();
      });

      it('reading alone offers no reply or report', async () => {
        mountPage(Reviews, { ...REVIEWS, as: 'staff', rights: 'reviews.view' });
        await reviewCards();
        expect(screen.queryAllByTestId('review-reply-open')).toHaveLength(0);
        expect(screen.queryAllByTestId('review-report-open')).toHaveLength(0);
      });

      it('marketing.view with marketing.publish may reply and report', async () => {
        mountPage(Reviews, { ...REVIEWS, as: 'staff', rights: 'marketing.view,marketing.publish' });
        await reviewCards();
        expect(screen.getAllByTestId('review-reply-open').length).toBe(20);
        expect(screen.getAllByTestId('review-report-open').length).toBe(20);
      });

      it('reviews.respond reads, replies on the server and shows the reply', async () => {
        mountPage(Reviews, { ...REVIEWS, as: 'staff', rights: 'reviews.respond' });
        const cards = await reviewCards();
        const unanswered = cards.find((c) => !within(c).queryByTestId('review-reply'));
        fireEvent.click(within(unanswered).getByTestId('review-reply-open'));
        const send = await screen.findByTestId('review-reply-send');
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByTestId('review-reply-text'), { target: { value: 'Thank you for coming.' } });
        fireEvent.click(send);
        await waitFor(() => expect(requests().some((l) => /^200 POST \/api\/business-os\/marketing\/reviews\/[^/]+\/respond$/.test(l))).toBe(true));
        await waitFor(() => {
          const card = screen.getAllByTestId('review-card').find((c) => c.getAttribute('data-review') === unanswered.getAttribute('data-review'));
          expect(within(card).getByTestId('review-reply').textContent).toContain('Thank you for coming.');
        });
      });

      it('reports a review to Azaman, saying what that does', async () => {
        mountPage(Reviews, REVIEWS);
        const cards = await reviewCards();
        fireEvent.click(within(cards[3]).getByTestId('review-report-open'));
        expect((await screen.findByTestId('review-report-terms')).textContent).toMatch(/stays up/);
        const send = screen.getByTestId('review-report-send');
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByTestId('review-report-reason'), { target: { value: 'This customer never ordered from us.' } });
        fireEvent.click(send);
        await waitFor(() => expect(requests().some((l) => /^200 POST \/api\/business-os\/marketing\/reviews\/[^/]+\/flag$/.test(l))).toBe(true));
        await waitFor(() => expect(within(screen.getAllByTestId('review-card')[3]).getByText('Reported to Azaman')).toBeTruthy());
        expect(within(screen.getAllByTestId('review-card')[3]).queryByTestId('review-report-open')).toBeNull();
      });

      it('shows a refused reply in the dialog', async () => {
        mountPage(Reviews, { ...REVIEWS, fail: 'review-act' });
        const cards = await reviewCards();
        fireEvent.click(within(cards[0]).getByTestId('review-reply-open'));
        fireEvent.change(await screen.findByTestId('review-reply-text'), { target: { value: 'Edited reply' } });
        fireEvent.click(screen.getByTestId('review-reply-send'));
        expect((await screen.findByTestId('review-reply-error')).textContent).toMatch(/^Your reply was not published\./);
      });
    });

    // ── (d) nothing invented ─────────────────────────────────────────────────
    describe('nothing invented', () => {
      it('draws no made-up rating trend and no "Escrow Verified"', async () => {
        const view = mountPage(Reviews, REVIEWS);
        await reviewCards();
        await waitFor(() => expect(screen.getByTestId('reviews-stat-total')).toHaveAttribute('data-state', 'ready'));
        expect(screen.queryByText(/trend/i)).toBeNull();
        expect(screen.queryByText(/Escrow Verified/i)).toBeNull();
        for (const month of ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']) expect(screen.queryByText(month)).toBeNull();
        expect(view.container.querySelector('.recharts-wrapper, .recharts-surface')).toBeNull();
        expect(screen.queryByText('4.7')).toBeNull();
      });
    });
  });
}
