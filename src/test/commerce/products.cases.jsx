// The Products page, mounted for real behind the stand-in servers
// (e2e/standin: counter.js answers the product list and the branches, home.js
// the sold-out list, commerce.js the sections, stock, recipes and every change).
//
//   import { registerProductsTests } from './products.cases';
//   registerProductsTests();
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';

import Products from '@/pages/Products';
import { toast } from '@/lib/toast';
import { arrangedOrder, bulkPlan, draggedOrder, duplicateBody, formFrom, ghsChangeText, ghsPriceText, guestMenu, ingredientProblem, moveSectionTo, productBody, recipeChanges, reorderSections } from '@/lib/productsModel';
import { asked, askedWith, mountPage, requests, stubBrowser } from './harness';

/** Wraps the stand-in's fetch to keep what was sent (the stand-in only logs the path). */
function recordBodies() {
  const sent = [];
  const inner = window.fetch;
  window.fetch = (input, init = {}) => {
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = null; }
    sent.push({ url: typeof input === 'string' ? input : input.url, method: (init.method || 'GET').toUpperCase(), body });
    return inner(input, init);
  };
  return sent;
}

const card = (id) => screen.getByTestId(`product-${id}`);
const figure = (name) => screen.getByTestId(`figure-${name}`);
const settle = () => new Promise((r) => setTimeout(r, 60));

// Each wait is for something the page does (a row drawn, an answer shown),
// with room for a machine busy running the whole suite; none waits on a clock.
const BUSY = { timeout: 10_000 };

async function loaded() {
  await waitFor(() => expect(screen.getByTestId('product-p1')).toBeTruthy(), BUSY);
}

async function openEditorFor(name) {
  fireEvent.click(await screen.findByRole('button', { name: `Edit ${name}` }, BUSY));
  return screen.findByTestId('product-editor', {}, BUSY);
}

/** The option of an ingredient select whose words start with `name`. */
const optionNamed = (select, name) => within(select).getAllByRole('option').find((o) => o.textContent.startsWith(name));

export function registerProductsTests() {
  describe('Products (commerce)', () => {
    beforeAll(() => stubBrowser());

    // ── (a) it loads, and shows what the server sent ─────────────────────────
    describe('shows what the server sent', () => {
      it('loads without crashing: sections from { sections }, items with their cedi price', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        // Sections came as an object ({ success, sections }); the old page mapped it as an array and crashed here.
        const panel = await screen.findByTestId('sections-panel');
        await waitFor(() => expect(within(panel).getByText('Mains')).toBeTruthy());
        expect(within(panel).getByText('Drinks')).toBeTruthy();
        expect(within(panel).getByText('06:00 to 11:00')).toBeTruthy(); // Breakfast's hours

        const jollof = card('p1');
        expect(within(jollof).getByText('Jollof rice with grilled chicken')).toBeTruthy();
        expect(within(jollof).getByTestId('product-p1-ghs').textContent).toBe('GH₵ 95.00');
        expect(jollof.textContent).not.toMatch(/\$|USDC/);
        // A product with no cedi price says so and shows a dash: not 0, and not its dollar price converted.
        expect(within(card('p5')).getByText('No cedi price set')).toBeTruthy();
        expect(within(card('p5')).queryByTestId('product-p5-ghs')).toBeNull();
        expect(within(card('p5')).getByTestId('product-p5-no-price').textContent).toBe('—');
        expect(card('p5').textContent).not.toMatch(/≈|\$|USDC|GH₵ 0/);

        await waitFor(() => expect(figure('products').getAttribute('data-state')).toBe('ready'));
        // Every product the business has, as the server lists them: the menu (p1..p11, p11 off the
        // menu) and the retail stock (r1..r8), e2e/standin/catalogRows.js.
        expect(figure('products').textContent).toContain('19');
        expect(figure('products').textContent).toContain('1 off the menu');
        await waitFor(() => expect(figure('sections').textContent).toContain('5'));
      });

      it('walks the list 50 at a time, asks sections without a branch, and names branches by label', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        expect(asked('/api/business/products?limit=50')).toBe(true);
        expect(requests().some((l) => l.includes('/api/business/products') && l.includes('category='))).toBe(false);
        expect(requests().some((l) => l.includes('/api/business/catalog/sections?'))).toBe(false);
        const branch = await screen.findByRole('combobox', { name: 'Branch' });
        expect(within(branch).getByRole('option', { name: 'Osu branch' })).toBeTruthy();
        fireEvent.change(branch, { target: { value: 'loc-1' } });
        await waitFor(() => expect(asked('/api/business/products?limit=50&locationId=loc-1')).toBe(true));
      });

      it('reads the sold-out list as { items } of products: those items say Sold out, the rest On sale', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        // home.js lists p6 and p9; p6's own row also says it is not available.
        await waitFor(() => expect(figure('sold-out').textContent).toContain('2'));
        expect(within(card('p9')).getByText('Sold out')).toBeTruthy();
        expect(within(card('p6')).getByText('Sold out')).toBeTruthy();
        expect(within(card('p1')).getByText('On sale')).toBeTruthy();
      });
    });

    // ── (b) a failed feed is a failure, never an empty menu or a zero ────────
    describe('says when something did not load', () => {
      it('sections failing: the panel and the figure say so, not "No sections"', async () => {
        mountPage(Products, { fail: 'sections', route: '/products' });
        await loaded();
        const failed = await screen.findByTestId('sections-failed');
        expect(failed.textContent).toMatch(/menu sections could not be loaded just now/i);
        expect(screen.queryByTestId('sections-empty')).toBeNull();
        expect(screen.queryByText(/No custom sections/i)).toBeNull();
        expect(figure('sections').getAttribute('data-state')).toBe('failed');
        expect(figure('sections').textContent).toMatch(/Could not be loaded just now/);
      });

      it('the product list failing: a failure with a retry, not "No Products Found" and not a 0 count', async () => {
        mountPage(Products, { fail: 'menu', route: '/products' });
        const failed = await screen.findByTestId('products-failed');
        expect(failed.textContent).toMatch(/products could not be loaded just now/i);
        expect(within(failed).getByRole('button', { name: /Try again/ })).toBeTruthy();
        expect(screen.queryByText(/No Products Found/i)).toBeNull();
        expect(screen.queryByText(/No products yet/i)).toBeNull();
        expect(figure('products').getAttribute('data-state')).toBe('failed');
        expect(figure('products').querySelector('.i-stat__value')).toBeNull();
      });

      it('the sold-out list failing: the figure says so instead of 0', async () => {
        mountPage(Products, { fail: 'soldout', route: '/products' });
        await loaded();
        await waitFor(() => expect(figure('sold-out').getAttribute('data-state')).toBe('failed'));
        expect(figure('sold-out').querySelector('.i-stat__value')).toBeNull();
      });
    });

    // ── (c) ingredients and the sold-out switch ─────────────────────────────
    describe('changes, as the server takes them', () => {
      // The first editor opened in a run evaluates its whole module graph and
      // builds the stand-ins' first answers. That is done here once, off every
      // case's clock, so no case below pays for it.
      beforeAll(async () => {
        const view = mountPage(Products, { route: '/products' });
        const WARM = { timeout: 60_000 };
        await waitFor(() => expect(screen.getByTestId('product-p1')).toBeTruthy(), WARM);
        fireEvent.click(await screen.findByRole('button', { name: 'Edit Kelewele' }, WARM));
        await screen.findByLabelText('Ingredient 1 stock item', {}, WARM);
        view.unmount();
      }, 120_000);

      it('opens the ingredient editor without crashing and lists the stock with its currentStock', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        fireEvent.click(screen.getByTestId('add-product'));
        const editor = await screen.findByTestId('product-editor');
        const link = await within(editor).findByRole('button', { name: 'Link an ingredient' });
        await waitFor(() => expect(link.disabled).toBe(false));
        fireEvent.click(link);
        const select = await within(editor).findByLabelText('Ingredient 1 stock item');
        // { success, items }, each with currentStock: Tomatoes 18 kg, Bottled water 0 pieces.
        expect(optionNamed(select, 'Tomatoes').textContent).toBe('Tomatoes (18 kg in stock)');
        expect(optionNamed(select, 'Bottled water (500ml)').textContent).toBe('Bottled water (500ml) (0 pieces in stock)');
      });

      it('shows an item’s linked ingredients from the recipes list, and saves only what changed', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const sent = recordBodies();
        const editor = await openEditorFor('Kelewele');
        // commerce.js links Kelewele to 2 plantains and 0.01 kg of scotch bonnet.
        const first = await within(editor).findByLabelText('Ingredient 1 stock item', {}, BUSY);
        const second = within(editor).getByLabelText('Ingredient 2 stock item');
        expect(first.selectedOptions[0].textContent).toMatch(/^Plantain/);
        expect(second.selectedOptions[0].textContent).toMatch(/^Scotch bonnet pepper/);
        const scotchId = second.value;

        fireEvent.click(within(editor).getByRole('button', { name: 'Remove ingredient 2' }));
        fireEvent.click(within(editor).getByRole('button', { name: 'Link an ingredient' }));
        const added = within(editor).getByLabelText('Ingredient 2 stock item');
        const tomatoes = optionNamed(added, 'Tomatoes');
        fireEvent.change(added, { target: { value: tomatoes.value } });
        fireEvent.change(within(editor).getByLabelText('Ingredient 2 quantity'), { target: { value: '0.1' } });
        fireEvent.click(within(editor).getByRole('button', { name: 'Save product' }));

        // The save is done when the server has the product and both recipe changes, and the editor has closed.
        await waitFor(() => expect(askedWith('DELETE', `/restaurant/recipes/p4/link/${scotchId}`)).toBe(true), BUSY);
        await waitFor(() => expect(screen.queryByTestId('product-editor')).toBeNull(), BUSY);
        expect(askedWith('PATCH', '/api/business/products/p4')).toBe(true);
        const links = sent.filter((s) => s.method === 'POST' && s.url.includes('/restaurant/recipes/p4/link'));
        expect(links.map((s) => s.body)).toEqual([{ inventoryItemId: tomatoes.value, quantityRequired: 0.1 }]);
        expect(askedWith('DELETE', `/restaurant/recipes/p4/link/${scotchId}`)).toBe(true);
        // Plantain did not change, so it was neither unlinked nor linked again.
        expect(sent.filter((s) => s.url.includes('/restaurant/recipes/p4/link')).length).toBe(2);
      });

      it('links a new product’s ingredients to the id the server gave it, not to "undefined"', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        fireEvent.click(screen.getByTestId('add-product'));
        const editor = await screen.findByTestId('product-editor');
        const sent = recordBodies();
        expect(editor.textContent).not.toMatch(/USDC|\$/);
        fireEvent.change(within(editor).getByLabelText('Name'), { target: { value: 'Fried yam and pepper' } });
        fireEvent.change(within(editor).getByLabelText('Price (GH₵)'), { target: { value: '32.5' } });
        const link = within(editor).getByRole('button', { name: 'Link an ingredient' });
        await waitFor(() => expect(link.disabled).toBe(false));
        fireEvent.click(link);
        const select = within(editor).getByLabelText('Ingredient 1 stock item');
        fireEvent.change(select, { target: { value: optionNamed(select, 'Onions').value } });
        fireEvent.change(within(editor).getByLabelText('Ingredient 1 quantity'), { target: { value: '0.05' } });
        fireEvent.click(within(editor).getByRole('button', { name: 'Add product' }));

        await waitFor(() => expect(screen.queryByTestId('product-editor')).toBeNull());
        expect(askedWith('POST', '/api/business/products')).toBe(true);
        // The price goes as exact cedi text, and no dollar price goes with it.
        const made = sent.find((r) => r.method === 'POST' && r.url.endsWith('/api/business/products'));
        expect(made.body.priceGhs).toBe('32.50');
        expect('priceUsdc' in made.body).toBe(false);
        expect(requests().some((l) => /POST \/api\/business-os\/restaurant\/recipes\/prod-\d+\/link$/.test(l))).toBe(true);
        expect(asked('/recipes/undefined')).toBe(false);
      });

      it('the sold-out switch sends is86ed, which the server reads', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const sent = recordBodies();
        fireEvent.click(within(card('p1')).getByRole('switch'));
        await waitFor(() => expect(sent.some((s) => s.url.includes('/restaurant/toggle-86'))).toBe(true));
        const toggle = sent.find((s) => s.url.includes('/restaurant/toggle-86'));
        expect(toggle.method).toBe('POST');
        expect(toggle.body).toEqual({ productId: 'p1', is86ed: true });
      });

      it('moving a section sends the whole order once, and the list follows it', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const sent = recordBodies();
        fireEvent.click(await screen.findByRole('button', { name: 'Move Mains up' }));
        await waitFor(() => expect(sent.some((s) => s.url.includes('/catalog/sections/reorder'))).toBe(true));
        const order = sent.filter((s) => s.url.includes('/catalog/sections/reorder'));
        expect(order).toHaveLength(1);
        expect(order[0].method).toBe('PATCH');
        expect(order[0].body).toEqual({ orderedIds: ['sec-1', 'sec-3', 'sec-2', 'sec-4', 'sec-5'] });
        // No section is written one at a time any more.
        expect(sent.some((s) => s.method === 'PATCH' && /\/api\/business\/catalog\/sections\/sec-/.test(s.url))).toBe(false);
        await waitFor(() => {
          const rows = screen.getAllByTestId(/^section-sec-/).map((r) => r.getAttribute('data-testid'));
          expect(rows.slice(0, 3)).toEqual(['section-sec-1', 'section-sec-3', 'section-sec-2']);
        });
      });

      it('featuring a section marks it, and only one is featured', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const sent = recordBodies();
        fireEvent.click(await screen.findByRole('button', { name: 'Feature Drinks first on the store page' }));
        await waitFor(() => expect(within(screen.getByTestId('section-sec-4')).getByText('Featured')).toBeTruthy());
        expect(sent.find((s) => s.url.includes('/catalog/sections/sec-4/featured')).body).toEqual({ featured: true });
        fireEvent.click(screen.getByRole('button', { name: 'Feature Mains first on the store page' }));
        await waitFor(() => expect(within(screen.getByTestId('section-sec-3')).getByText('Featured')).toBeTruthy());
        expect(within(screen.getByTestId('section-sec-4')).queryByText('Featured')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Stop featuring Mains' }));
        await waitFor(() => expect(within(screen.getByTestId('section-sec-3')).queryByText('Featured')).toBeNull());
      });

      it('a price change for a section, with a branch chosen, changes its items at every branch and says which', async () => {
        const sent = (mountPage(Products, { route: '/products', extra: 'branches=2' }), recordBodies());
        await loaded();
        fireEvent.change(await screen.findByRole('combobox', { name: 'Branch' }), { target: { value: 'loc-1' } });
        await waitFor(() => expect(asked('/api/business/products?limit=50&locationId=loc-1')).toBe(true));
        // Red red (p5) is sold only at the other branch: not in the list on screen.
        await waitFor(() => expect(screen.queryByTestId('product-p5')).toBeNull());
        fireEvent.click(screen.getByRole('button', { name: /Change prices/ }));
        const dialog = await screen.findByTestId('bulk-price-dialog');
        fireEvent.change(within(dialog).getByLabelText('Section'), { target: { value: 'sec-3' } });
        fireEvent.change(within(dialog).getByLabelText('Percentage change'), { target: { value: '10' } });
        const preview = await within(dialog).findByTestId('bulk-price-preview');
        // Mains: p1, p3, p5, p6 (p5, p6 at East Legon) and the switched-off p11. p5 and p11 have no cedi
        // price, so three would change and the two with no price are named, not moved.
        await waitFor(() => expect(preview.textContent).toMatch(/3 of 5 items would change, at every branch/));
        expect(within(dialog).getByTestId('bulk-price-unchanged').textContent).toMatch(/Red red with plantain \(no cedi price\)/);
        expect(dialog.textContent).not.toMatch(/USDC|\$|≈/);
        const done = vi.spyOn(toast, 'go');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Change prices' }));
        await waitFor(() => expect(sent.some((r) => r.method === 'POST' && r.url.endsWith('/api/business-os/products/price-ghs/bulk'))).toBe(true));
        const bulk = sent.find((r) => r.url.endsWith('/price-ghs/bulk'));
        // One request, exact text, each with the price it was read at; the branch-only item is in it, the unpriced ones are not.
        expect([...bulk.body.items].sort((a, b) => a.productId.localeCompare(b.productId))).toEqual([
          { productId: 'p1', priceGhs: '104.50', expectedPriceGhs: '95.00' },
          { productId: 'p3', priceGhs: '132.00', expectedPriceGhs: '120.00' },
          { productId: 'p6', priceGhs: '115.50', expectedPriceGhs: '105.00' },
        ]);
        expect(sent.some((r) => r.method === 'PATCH' && /\/api\/business\/products\/p\d+$/.test(r.url))).toBe(false);
        // It is said to be done only once the server has answered, and the list then shows the server's price.
        await waitFor(() => expect(done).toHaveBeenCalled());
        // Osu must still hide the East Legon item after a successful change.
        expect(screen.queryByTestId('product-p6')).toBeNull();
        fireEvent.change(screen.getByRole('combobox', { name: 'Branch' }), { target: { value: 'loc-2' } });
        await waitFor(() => expect(asked('/api/business/products?limit=50&locationId=loc-2')).toBe(true));
        await waitFor(() => expect(within(card('p6')).getByTestId('product-p6-ghs').textContent).toBe('GH₵ 115.50'));
        done.mockRestore();
      });

      it('a price change the server refuses changes nothing and is not called done', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const inner = window.fetch;
        window.fetch = (input, init = {}) => {
          const url = typeof input === 'string' ? input : input.url;
          if (url.endsWith('/price-ghs/bulk')) {
            return Promise.resolve(new Response(JSON.stringify({ success: false, code: 'PRICE_CHANGED', productId: 'p3', message: 'The cedi price of Banku and tilapia has changed since you loaded it. Reload and try again.' }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
          }
          return inner(input, init);
        };
        const done = vi.spyOn(toast, 'go');
        const stopped = vi.spyOn(toast, 'stop');
        fireEvent.click(screen.getByRole('button', { name: /Change prices/ }));
        const dialog = await screen.findByTestId('bulk-price-dialog');
        fireEvent.change(within(dialog).getByLabelText('Section'), { target: { value: 'sec-3' } });
        fireEvent.change(within(dialog).getByLabelText('Percentage change'), { target: { value: '10' } });
        await within(dialog).findByTestId('bulk-price-preview');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Change prices' }));
        await waitFor(() => expect(stopped).toHaveBeenCalled());
        expect(done).not.toHaveBeenCalled();
        expect(String(stopped.mock.calls[0][1]?.description || '')).toMatch(/has changed since you loaded it/);
        window.fetch = inner;
        done.mockRestore();
        stopped.mockRestore();
        expect(within(card('p1')).getByTestId('product-p1-ghs').textContent).toBe('GH₵ 95.00');
      });

      it('the price change names the items it does not change, and why', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        fireEvent.click(screen.getByRole('button', { name: /Change prices/ }));
        const dialog = await screen.findByTestId('bulk-price-dialog');
        fireEvent.change(within(dialog).getByLabelText('Section'), { target: { value: 'sec-4' } });
        // 8.00 * 1.0005 rounds back to 8.00: the water's price stays the same.
        fireEvent.change(within(dialog).getByLabelText('Percentage change'), { target: { value: '0.05' } });
        const unchanged = await within(dialog).findByTestId('bulk-price-unchanged');
        expect(unchanged.textContent).toMatch(/Bottled water \(the price stays the same\)/);
      });

      it('several are selected on their pictures and marked sold out together', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        for (const id of ['p1', 'p10']) fireEvent.click(await within(card(id)).findByRole('checkbox', {}, BUSY));
        const bar = screen.getByTestId('selected-bar');
        expect(bar.textContent).toContain('2 selected');
        fireEvent.click(within(bar).getByRole('button', { name: 'Sold out' }));
        await waitFor(() => expect(screen.queryByTestId('selected-bar')).toBeNull(), BUSY);
        await waitFor(() => { for (const id of ['p1', 'p10']) expect(within(card(id)).getByText('Sold out')).toBeTruthy(); }, BUSY);
      });

      it('several are hidden together, after asking; one with open orders stays on and stays selected', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const chosen = ['p10', 'p7'];   // the bofrot is in an open order, the other is in none
        for (const id of chosen) fireEvent.click(await within(card(id)).findByRole('checkbox', {}, BUSY));
        fireEvent.click(within(screen.getByTestId('selected-bar')).getByRole('button', { name: 'Hide' }));
        const confirm = await screen.findByTestId('product-confirm');
        for (const id of chosen) expect(askedWith('DELETE', `/api/business/products/${id}`)).toBe(false);
        fireEvent.click(within(confirm).getByRole('button', { name: 'Hide' }));
        await waitFor(() => { for (const id of chosen) expect(askedWith('DELETE', `/api/business/products/${id}`)).toBe(true); }, BUSY);
        await waitFor(() => expect(screen.getByTestId('selected-bar').textContent).toContain('1 selected'), BUSY);
        await waitFor(() => expect(within(card('p7')).getByText('Off the menu')).toBeTruthy(), BUSY);
        expect(within(card('p10')).queryByText('Off the menu')).toBeNull();
      });

      it('the cards lie wide when asked, and the device remembers it', async () => {
        window.localStorage.removeItem('az.products.view');
        const page = mountPage(Products, { route: '/products' });
        await loaded();
        expect(screen.getByTestId('products-grid').dataset.view).toBe('tall');
        fireEvent.click(screen.getByRole('button', { name: 'Wide cards' }));
        expect(screen.getByTestId('products-grid').dataset.view).toBe('wide');
        page.unmount();
        mountPage(Products, { route: '/products' });
        await loaded();
        expect(screen.getByTestId('products-grid').dataset.view).toBe('wide');
        window.localStorage.removeItem('az.products.view');
      });

      it('taking a product off the menu asks first, then deactivates it', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        fireEvent.click(within(card('p10')).getByRole('button', { name: 'More for Bofrot (3 pieces)' }));
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Take off the menu' }));
        const confirm = await screen.findByTestId('product-confirm');
        expect(askedWith('DELETE', '/api/business/products/p10')).toBe(false);
        fireEvent.click(within(confirm).getByRole('button', { name: 'Take off the menu' }));
        await waitFor(() => expect(askedWith('DELETE', '/api/business/products/p10')).toBe(true));
      });
    });

    // ── (d) rights ──────────────────────────────────────────────────────────
    describe('asks and offers only what the person holds', () => {
      it('staff without a menu or retail right are not asked for products or sections, and are told the right', async () => {
        mountPage(Products, { as: 'staff', rights: 'orders.view,reservations.manage', route: '/products' });
        const refused = await screen.findByTestId('products-refused');
        expect(refused.textContent).toMatch(/do not have the right to see the products/i);
        expect(refused.textContent).toContain('restaurant.menu.view');
        expect(refused.textContent).toContain('retail.view');
        await settle();
        expect(asked('/api/business/products')).toBe(false);
        expect(asked('/api/business/catalog/sections')).toBe(false);
        expect(asked('/restaurant/86ed-items')).toBe(false);
        expect(screen.queryByTestId('add-product')).toBeNull();
      });

      it('staff holding restaurant.menu.manage may add and edit, and are not asked for the sold-out list they cannot read', async () => {
        mountPage(Products, { as: 'staff', rights: 'restaurant.menu.manage', route: '/products' });
        await loaded();
        expect(screen.getByTestId('add-product')).toBeTruthy();
        expect(within(card('p1')).getByRole('button', { name: 'Edit Jollof rice with grilled chicken' })).toBeTruthy();
        expect(within(card('p1')).getByRole('switch')).toBeTruthy();
        await settle();
        expect(asked('/restaurant/86ed-items')).toBe(false);
        // Their sold-out figure is counted from the rows they did load.
        expect(figure('sold-out').textContent).toMatch(/From the items loaded/);
      });

      it('staff holding only restaurant.menu.view see the menu but no Add, Edit or switch', async () => {
        mountPage(Products, { as: 'staff', rights: 'restaurant.menu.view', route: '/products' });
        await loaded();
        await waitFor(() => expect(asked('/restaurant/86ed-items')).toBe(true));
        expect(screen.queryByTestId('add-product')).toBeNull();
        expect(within(card('p1')).queryByRole('button', { name: /Edit/ })).toBeNull();
        expect(within(card('p1')).queryByRole('switch')).toBeNull();
        expect(within(card('p1')).getByText('On sale')).toBeTruthy();
        // Branches need a locations or reservations right this person does not hold.
        expect(asked('/api/business/locations')).toBe(false);
      });
    });

    // ── Drag to reorder, and the guest's view ───────────────────────────────
    describe('the menu builder', () => {
      it('saves a section dropped on another one, and shows the order the server holds after', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const sent = recordBodies();
        const panel = await screen.findByTestId('sections-panel');
        await waitFor(() => expect(within(panel).getByText('Drinks')).toBeTruthy());
        const rows = within(panel).getAllByTestId(/^section-/);
        const from = rows[rows.length - 1];
        const onto = rows[0];
        const data = {};
        const dataTransfer = { setData: (k, v) => { data[k] = v; }, getData: (k) => data[k], effectAllowed: '' };
        fireEvent.dragStart(from, { dataTransfer });
        fireEvent.dragOver(onto, { dataTransfer });
        expect(onto.getAttribute('data-drop-target')).toBe('true');
        fireEvent.drop(onto, { dataTransfer });
        // The whole order goes once, to the one-transaction route; no section is patched on its own.
        await waitFor(() => expect(sent.some((r) => r.method === 'PATCH' && /business-os\/catalog\/sections\/reorder$/.test(r.url) && Array.isArray(r.body?.orderedIds))).toBe(true), BUSY);
        expect(sent.some((r) => r.method === 'PATCH' && /api\/business\/catalog\/sections\//.test(r.url) && r.body && 'displayOrder' in r.body)).toBe(false);
      });

      it('has arrows on every section for those who do not drag', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const panel = await screen.findByTestId('sections-panel');
        await waitFor(() => expect(within(panel).getAllByRole('button', { name: /^Move .* down$/ }).length).toBeGreaterThan(0));
      });

      it('shows the guest view: sections in order, a dash for no cedi price, sold-out items greyed, no dollars', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        fireEvent.click(screen.getByRole('tab', { name: 'Guest view' }));
        const preview = await screen.findByTestId('guest-preview', {}, BUSY);
        expect(within(preview).getByText('How guests see your menu')).toBeTruthy();
        expect(within(preview).getByTestId('guest-item-p1').textContent).toMatch(/GH₵ 95\.00/);
        expect(within(preview).getByTestId('guest-item-p5').textContent).toMatch(/—/);
        expect(preview.textContent).not.toMatch(/\$|USDC/);
      });
    });

    // ── The page's arithmetic, without the page ─────────────────────────────
    describe('the menu model', () => {
      it('drops a section onto another one and numbers the list by position', () => {
        const s = (id, displayOrder) => ({ id, name: id, displayOrder });
        expect(moveSectionTo([s('a', 1), s('b', 2), s('c', 3)], 'c', 'a')).toEqual([{ id: 'c', to: 1 }, { id: 'a', to: 2 }, { id: 'b', to: 3 }]);
        expect(moveSectionTo([s('a', 1), s('b', 2), s('c', 3)], 'a', 'b')).toEqual([{ id: 'b', to: 1 }, { id: 'a', to: 2 }]);
        expect(moveSectionTo([s('a', 1), s('b', 2)], 'a', 'a')).toEqual([]);
        expect(moveSectionTo([s('a', 1), s('b', 2)], 'a', 'zzz')).toEqual([]);
      });

      it('builds the guest menu: off-menu items left out, sold-out ones kept, loose items last, empty sections dropped', () => {
        const sections = [{ id: 's2', name: 'Drinks', displayOrder: 2 }, { id: 's1', name: 'Mains', displayOrder: 1 }, { id: 's3', name: 'Empty', displayOrder: 3 }];
        const products = [
          { id: 'a', catalogSectionId: 's1' }, { id: 'b', catalogSectionId: 's1', isActive: false },
          { id: 'c', catalogSectionId: 's2', isAvailable: false }, { id: 'd', catalogSectionId: null },
        ];
        const menu = guestMenu(sections, products, new Set());
        expect(menu.map((g) => g.section?.id ?? null)).toEqual(['s1', 's2', null]);
        expect(menu[0].items.map((i) => i.product.id)).toEqual(['a']);
        expect(menu[1].items[0].soldOut).toBe(true);
      });

      it('moves a section by swapping orders, or renumbering when orders are shared', () => {
        const s = (id, displayOrder) => ({ id, name: id, displayOrder });
        expect(reorderSections([s('a', 1), s('b', 2), s('c', 3)], 'c', 'up')).toEqual([{ id: 'c', to: 2 }, { id: 'b', to: 3 }]);
        expect(reorderSections([s('a', 1), s('b', 2)], 'a', 'up')).toEqual([]);
        // New sections default to 0: a swap of equal values would change nothing.
        expect(reorderSections([s('a', 0), s('b', 0), s('c', 0)], 'b', 'up')).toEqual([{ id: 'b', to: 1 }, { id: 'a', to: 2 }, { id: 'c', to: 3 }]);
      });

      it('arranges the whole order: a shown section swaps with its shown neighbour; a dragged one takes the place it is dropped on', () => {
        const s = (id, displayOrder, locationId = null) => ({ id, name: id, displayOrder, locationId });
        const all = [s('a', 1), s('b', 2, 'loc-2'), s('c', 3), s('d', 4)];
        // Branch view without b: c moves up past a, b keeps its place.
        expect(arrangedOrder(all, [all[0], all[2], all[3]], 'c', 'up')).toEqual(['c', 'b', 'a', 'd']);
        expect(arrangedOrder(all, all, 'a', 'up')).toBeNull();
        expect(draggedOrder(all, 'd', 'a')).toEqual(['d', 'a', 'b', 'c']);
        expect(draggedOrder(all, 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
        expect(draggedOrder(all, 'a', 'a')).toBeNull();
      });

      it('changes cedi prices to the pesewa, half up, and only in the chosen section', () => {
        const items = [
          { id: 'x', catalogSectionId: 's1', priceGhs: '6.50' }, { id: 'y', catalogSectionId: 's1', priceGhs: '1.15' },
          { id: 'z', catalogSectionId: 's2', priceGhs: '4.00' }, { id: 'n', catalogSectionId: 's1', priceGhs: null },
        ];
        const plan = bulkPlan(items, 's1', '5');
        // The price is exact text; an item with no cedi price is not moved (and is not turned into 0).
        expect(plan.rows.map((r) => [r.product.id, r.from, r.to])).toEqual([['x', '6.50', '6.83'], ['y', '1.15', '1.21']]);
        expect(bulkPlan(items, 's1', '-100').error).toBeTruthy();
        expect(bulkPlan(items, '', '5').error).toBeTruthy();
        // Never below one pesewa.
        expect(bulkPlan([{ id: 'c', catalogSectionId: 's1', priceGhs: '0.01' }], 's1', '-50').rows).toEqual([]);
      });

      it('reads a cedi price as exact text and refuses what it would have to round', () => {
        expect(ghsPriceText('25')).toBe('25.00');
        expect(ghsPriceText(' 25.5 ')).toBe('25.50');
        expect(ghsPriceText('0.01')).toBe('0.01');
        for (const bad of ['', '0', '0.00', '-3', '2.505', '1,250', '12abc', 'USDC 4', null, undefined]) expect(ghsPriceText(bad)).toBeNull();
        expect(ghsChangeText('-2')).toBe('-2.00');
        expect(ghsChangeText('0')).toBe('0.00');
        expect(ghsChangeText('1.999')).toBeNull();
      });

      it('sends a recipe only its differences', () => {
        const have = [{ inventoryItemId: 'i1', quantityRequired: 2 }, { inventoryItemId: 'i2', quantityRequired: 0.01 }];
        const rows = [{ inventoryItemId: 'i1', quantityRequired: '2' }, { inventoryItemId: 'i3', quantityRequired: '0.1' }];
        expect(recipeChanges(have, rows)).toEqual({ link: [{ inventoryItemId: 'i3', quantityRequired: 0.1 }], unlink: ['i2'] });
        expect(ingredientProblem([{ inventoryItemId: 'i1', quantityRequired: '' }])).toMatch(/quantity/);
        expect(ingredientProblem([{ inventoryItemId: 'i1', quantityRequired: '1' }, { inventoryItemId: 'i1', quantityRequired: '2' }])).toMatch(/twice/);
        expect(ingredientProblem([{ inventoryItemId: '', quantityRequired: '' }])).toBeNull();
      });

      it('builds the body the server takes, leaving out what it could not know', () => {
        const product = { id: 'p', name: 'Room service tray', priceGhs: '120.00', priceUsdc: 12, category: 'HOSPITALITY', catalogSectionId: 's1', isActive: true };
        const form = formFrom(product);
        expect(form.priceGhs).toBe('120.00');
        const { body } = productBody(form, { product, sectionsKnown: false, locationsKnown: false });
        // HOSPITALITY is in the enum but the service refuses it: an unchanged category is not sent back.
        expect('category' in body).toBe(false);
        // The sections did not load, so "no section" is not sent for a product that has one.
        expect('catalogSectionId' in body).toBe(false);
        expect('locationId' in body).toBe(false);
        expect(body).toMatchObject({ name: 'Room service tray', isActive: true });
        // The price did not change, so it is not sent; and the dollar price is never sent.
        expect('priceGhs' in body).toBe(false);
        expect('priceUsdc' in body).toBe(false);
        expect(productBody({ ...form, priceGhs: '125' }, { product }).body.priceGhs).toBe('125.00');
        expect(productBody({ ...form, priceGhs: '0' }, { product }).error).toMatch(/more than 0/);
        expect(productBody({ ...form, priceGhs: '' }, { product }).error).toMatch(/more than 0/);
        expect(productBody({ ...form, priceGhs: '12.345' }, { product }).error).toMatch(/two decimals/);
        expect(productBody({ ...form, variants: [{ name: '', priceDelta: '2' }] }, { product }).error).toMatch(/Name size or type 1/);
      });

      it('a new item needs a cedi price; an older item with none may be saved without one', () => {
        const blank = formFrom(null);
        expect(blank.priceGhs).toBe('');
        expect(productBody({ ...blank, name: 'Sobolo' }).error).toMatch(/more than 0/);
        expect(productBody({ ...blank, name: 'Sobolo', priceGhs: '18' }).body.priceGhs).toBe('18.00');
        const old = { id: 'o', name: 'Old item', priceGhs: null, priceUsdc: 5, isActive: true };
        const form = formFrom(old);
        expect(form.priceGhs).toBe('');
        const kept = productBody(form, { product: old });
        expect('priceGhs' in kept.body).toBe(false);
        expect(productBody({ ...form, priceGhs: '60' }, { product: old }).body.priceGhs).toBe('60.00');
      });

      it('sends sizes and add-ons as cedi changes in exact text, and keeps an older dollar change unseen', () => {
        const product = {
          id: 'p', name: 'Jollof', priceGhs: '95.00', isActive: true,
          variants: [{ name: 'Large', priceDelta: 2, priceDeltaGhs: '25.00' }, { name: 'Huge', priceDelta: 3 }],
          modifierGroups: [{ name: 'Extras', maxSelection: 2, options: [{ name: 'Egg', priceDeltaGhs: '-1.50' }] }],
        };
        const form = formFrom(product);
        // The box shows the cedi change; an option with only a dollar change shows an empty box, not 0.
        expect(form.variants.map((v) => v.priceDelta)).toEqual(['25.00', '']);
        expect(form.modifierGroups[0].options[0].priceDelta).toBe('-1.50');
        const { body } = productBody(form, { product });
        expect(body.variants).toEqual([{ name: 'Large', priceDeltaGhs: '25.00' }, { name: 'Huge', priceDelta: 3 }]);
        expect(body.modifierGroups[0].options).toEqual([{ name: 'Egg', priceDeltaGhs: '-1.50' }]);
        const typed = productBody({ ...form, variants: [{ name: 'Large', priceDelta: '25.5' }] }, { product });
        expect(typed.body.variants).toEqual([{ name: 'Large', priceDeltaGhs: '25.50' }]);
        expect(productBody({ ...form, variants: [{ name: 'Large', priceDelta: '2.555' }] }, { product }).error).toMatch(/two decimals/);
      });

      it('copies an item with its cedi price and none of the dollar figures, and will not copy one with no cedi price', () => {
        const product = {
          id: 'p', name: 'Jollof', priceGhs: '95.00', priceUsdc: 6.5, isActive: true, category: 'FOOD_BEVERAGE',
          variants: [{ name: 'Large', priceDelta: 2, priceDeltaGhs: '25.00' }],
          modifierGroups: [{ name: 'Extras', maxSelection: 1, options: [{ name: 'Egg', priceDelta: 0.8, priceDeltaGhs: '10.00' }] }],
        };
        const { body } = duplicateBody(product);
        expect(body.priceGhs).toBe('95.00');
        expect('priceUsdc' in body).toBe(false);
        expect(body.variants).toEqual([{ name: 'Large', priceDeltaGhs: '25.00' }]);
        expect(body.modifierGroups[0].options).toEqual([{ name: 'Egg', priceDeltaGhs: '10.00' }]);
        expect(duplicateBody({ ...product, priceGhs: null }).error).toMatch(/no cedi price/);
      });
    });

    // ── Subcategories: suggested by the server, chosen by a person ──────────
    describe('subcategories', () => {
      const sorting = async () => {
        await loaded();
        fireEvent.click(await screen.findByRole('button', { name: 'Sort them' }, BUSY));
        return screen.findByTestId('product-sorting', {}, BUSY);
      };

      it('says how many products have none, and saves the suggestions in one go', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        // Kelewele sits in "Starters and sides", which names no subcategory; so do the 8 retail things with no section.
        await waitFor(() => expect(screen.getByTestId('unsorted-note').textContent).toContain('9 products have no subcategory'), BUSY);
        const list = await sorting();
        const kente = within(list).getByRole('combobox', { name: 'Subcategory of Kente strip scarf' });
        expect(kente.value).toBe('CLOTH_FABRICS');
        expect(within(screen.getByTestId('unsorted-r3')).getByText('Suggested from its name')).toBeTruthy();
        // No word fits this one: nothing is chosen for it, and it is not sent.
        expect(within(list).getByRole('combobox', { name: 'Subcategory of Kelewele' }).value).toBe('');
        // A list belongs to the product's own kind of business.
        expect(within(kente).queryByRole('option', { name: 'Drinks' })).toBeNull();

        const sent = recordBodies();
        expect(sent.length).toBe(0);
        fireEvent.click(within(list).getByRole('button', { name: 'Save 3 products' }));
        await waitFor(() => expect(screen.queryByTestId('unsorted-r3')).toBeNull(), BUSY);
        const saved = sent.filter((s) => s.method === 'POST');
        expect(saved).toHaveLength(1);
        expect(saved[0].body.items).toEqual([
          { productId: 'r3', subcategory: 'CLOTH_FABRICS' }, { productId: 'r4', subcategory: 'GROCERIES' }, { productId: 'r5', subcategory: 'GROCERIES' },
        ]);
        await waitFor(() => expect(screen.getByTestId('product-sorting').textContent).toContain('6 products with no subcategory'), BUSY);
      });

      it('leaves out a product set to "Leave for now", and reads the next ones on request', async () => {
        mountPage(Products, { route: '/products' });
        const list = await sorting();
        fireEvent.change(within(list).getByRole('combobox', { name: 'Subcategory of Kente strip scarf' }), { target: { value: '' } });
        expect(within(list).getByRole('button', { name: 'Save 2 products' })).toBeTruthy();
        expect(screen.queryByTestId('unsorted-r8')).toBeNull();
        fireEvent.click(within(list).getByRole('button', { name: 'Show more' }));
        await waitFor(() => expect(screen.getByTestId('unsorted-r8')).toBeTruthy(), BUSY);
        expect(within(list).getByRole('button', { name: 'Save 3 products' })).toBeTruthy();
      });

      it('a save the server refuses is not called done, and the products stay', async () => {
        const go = vi.spyOn(toast, 'go');
        mountPage(Products, { route: '/products', fail: 'subcategory-act' });
        const list = await sorting();
        fireEvent.click(within(list).getByRole('button', { name: 'Save 3 products' }));
        expect((await within(list).findByRole('alert', {}, BUSY)).textContent).toMatch(/Nothing was saved/);
        expect(screen.getByTestId('unsorted-r3')).toBeTruthy();
        expect(go).not.toHaveBeenCalled();
        go.mockRestore();
      });

      it('a list that did not load says so; a server without subcategories is not mentioned at all', async () => {
        const first = mountPage(Products, { route: '/products', fail: 'unsorted' });
        await loaded();
        expect(await screen.findByTestId('unsorted-note-failed', {}, BUSY)).toBeTruthy();
        first.unmount();
        mountPage(Products, { route: '/products', extra: 'subcategories=off' });
        await loaded();
        await waitFor(() => expect(asked('/products/unsorted')).toBe(true), BUSY);
        const editor = await openEditorFor('Kelewele');
        await waitFor(() => expect(asked('/api/business-os/subcategories')).toBe(true), BUSY);
        await settle();
        expect(screen.queryByTestId('unsorted-note')).toBeNull();
        expect(screen.queryByTestId('unsorted-note-failed')).toBeNull();
        expect(within(editor).queryByLabelText('Subcategory')).toBeNull();
      });

      it('the editor offers the suggestion as a button and chooses nothing by itself', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const editor = await openEditorFor('Kente strip scarf');
        const field = await within(editor).findByLabelText('Subcategory', {}, BUSY);
        const use = await within(editor).findByTestId('use-suggestion', {}, BUSY);
        expect(use.textContent).toContain('Use Cloth and fabrics');
        expect(field.value).toBe('');
        fireEvent.click(use);
        expect(field.value).toBe('CLOTH_FABRICS');
        const sent = recordBodies();
        fireEvent.click(within(editor).getByRole('button', { name: 'Save product' }));
        await waitFor(() => expect(sent.some((s) => s.method === 'PATCH')).toBe(true), BUSY);
        expect(sent.find((s) => s.method === 'PATCH').body.subcategory).toBe('CLOTH_FABRICS');
      });

      it('another category empties a subcategory that does not belong to it', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        const editor = await openEditorFor('Kente strip scarf');
        const field = await within(editor).findByLabelText('Subcategory', {}, BUSY);
        fireEvent.change(field, { target: { value: 'SHOES' } });
        fireEvent.change(within(editor).getByLabelText('Category'), { target: { value: 'FOOD_BEVERAGE' } });
        expect(within(editor).getByLabelText('Subcategory').value).toBe('');
      });

      it('sends a subcategory only when it changed, starts a shop on Retail, and copies it with its category', () => {
        const product = { id: 'p', name: 'Ahenema', priceGhs: '120.00', category: 'RETAIL', subcategory: 'SHOES', isActive: true };
        const form = formFrom(product);
        expect(form.subcategory).toBe('SHOES');
        expect('subcategory' in productBody(form, { product }).body).toBe(false);
        expect(productBody({ ...form, subcategory: '' }, { product }).body.subcategory).toBeNull();
        expect('subcategory' in productBody({ ...formFrom(null), name: 'Sobolo', priceGhs: '18' }).body).toBe(false);
        expect(formFrom(null).category).toBe('FOOD_BEVERAGE');
        expect(formFrom(null, { category: 'RETAIL' }).category).toBe('RETAIL');
        expect(duplicateBody(product).body.subcategory).toBe('SHOES');
        // A category the server will not take back is not copied, so neither is what belongs to it.
        expect('subcategory' in duplicateBody({ ...product, category: 'HOSPITALITY', subcategory: 'HOTELS' }).body).toBe(false);
      });
    });

    // ── (e) admin view ──────────────────────────────────────────────────────
    describe('admin view', () => {
      it('shows the owner-only refusal and never asks for products or branches', async () => {
        mountPage(Products, { as: 'admin', route: '/products' });
        const refusal = await screen.findByTestId('products-owner-only');
        expect(refusal.textContent).toMatch(/only the owner sees this/i);
        await settle();
        expect(asked('/api/business/products')).toBe(false);
        expect(asked('/api/business/locations')).toBe(false);
        expect(asked('/api/business/catalog/sections')).toBe(false);
      });
    });
  });
}
