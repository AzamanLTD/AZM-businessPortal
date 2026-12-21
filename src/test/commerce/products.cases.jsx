// The Products page, mounted for real behind the stand-in servers
// (e2e/standin: counter.js answers the product list and the branches, home.js
// the sold-out list, commerce.js the sections, stock, recipes and every change).
//
//   import { registerProductsTests } from './products.cases';
//   registerProductsTests();
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

import Products from '@/pages/Products';
import { arrangedOrder, bulkPlan, draggedOrder, formFrom, ingredientProblem, productBody, recipeChanges, reorderSections } from '@/lib/productsModel';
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
        // A product with no cedi price says so, and shows its USDC price converted, marked ≈.
        expect(within(card('p5')).getByText('No cedi price set')).toBeTruthy();
        expect(within(card('p5')).queryByTestId('product-p5-ghs')).toBeNull();
        expect(within(card('p5')).getByTestId('product-p5-converted').textContent).toMatch(/^≈ GH₵ [\d,]+\.\d\d$/);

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
        fireEvent.change(within(editor).getByLabelText('Name'), { target: { value: 'Fried yam and pepper' } });
        fireEvent.change(within(editor).getByLabelText('Price (USDC)'), { target: { value: '3.25' } });
        const link = within(editor).getByRole('button', { name: 'Link an ingredient' });
        await waitFor(() => expect(link.disabled).toBe(false));
        fireEvent.click(link);
        const select = within(editor).getByLabelText('Ingredient 1 stock item');
        fireEvent.change(select, { target: { value: optionNamed(select, 'Onions').value } });
        fireEvent.change(within(editor).getByLabelText('Ingredient 1 quantity'), { target: { value: '0.05' } });
        fireEvent.click(within(editor).getByRole('button', { name: 'Add product' }));

        await waitFor(() => expect(screen.queryByTestId('product-editor')).toBeNull());
        expect(askedWith('POST', '/api/business/products')).toBe(true);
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
        // Mains: p1, p3, p5, p6 (p5, p6 at East Legon) and the switched-off p11, all with a USDC price.
        await waitFor(() => expect(preview.textContent).toMatch(/5 of 5 items would change, at every branch/));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Change prices' }));
        await waitFor(() => expect(sent.filter((r) => r.method === 'PATCH' && /\/api\/business\/products\/p\d+$/.test(r.url)).length).toBe(5));
        expect(sent.some((r) => r.method === 'PATCH' && r.url.endsWith('/api/business/products/p5'))).toBe(true);
      });

      it('the price change names the items it does not change, and why', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        fireEvent.click(screen.getByRole('button', { name: /Change prices/ }));
        const dialog = await screen.findByTestId('bulk-price-dialog');
        fireEvent.change(within(dialog).getByLabelText('Section'), { target: { value: 'sec-4' } });
        // 0.8 * 1.004 rounds back to 0.80: the water's price stays the same.
        fireEvent.change(within(dialog).getByLabelText('Percentage change'), { target: { value: '0.4' } });
        const unchanged = await within(dialog).findByTestId('bulk-price-unchanged');
        expect(unchanged.textContent).toMatch(/Bottled water \(the price stays the same\)/);
      });

      it('taking a product off the menu asks first, then deactivates it', async () => {
        mountPage(Products, { route: '/products' });
        await loaded();
        fireEvent.click(within(card('p10')).getByRole('button', { name: 'Take Bofrot (3 pieces) off the menu' }));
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

    // ── The page's arithmetic, without the page ─────────────────────────────
    describe('the menu model', () => {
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

      it('changes USDC prices to the cent, half up, and only in the chosen section', () => {
        const items = [
          { id: 'x', catalogSectionId: 's1', priceUsdc: 6.5 }, { id: 'y', catalogSectionId: 's1', priceUsdc: '1.15000000' },
          { id: 'z', catalogSectionId: 's2', priceUsdc: 4 },
        ];
        const plan = bulkPlan(items, 's1', '5');
        expect(plan.rows.map((r) => [r.product.id, r.to])).toEqual([['x', 6.83], ['y', 1.21]]);
        expect(bulkPlan(items, 's1', '-100').error).toBeTruthy();
        expect(bulkPlan(items, '', '5').error).toBeTruthy();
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
        const product = { id: 'p', name: 'Room service tray', priceUsdc: 12, category: 'HOSPITALITY', catalogSectionId: 's1', isActive: true };
        const form = formFrom(product);
        const { body } = productBody(form, { product, sectionsKnown: false, locationsKnown: false });
        // HOSPITALITY is in the enum but the service refuses it: an unchanged category is not sent back.
        expect('category' in body).toBe(false);
        // The sections did not load, so "no section" is not sent for a product that has one.
        expect('catalogSectionId' in body).toBe(false);
        expect('locationId' in body).toBe(false);
        expect(body).toMatchObject({ name: 'Room service tray', priceUsdc: 12, isActive: true });
        expect(productBody({ ...form, priceUsdc: '0' }, { product }).error).toMatch(/more than 0/);
        expect(productBody({ ...form, variants: [{ name: '', priceDelta: '2' }] }, { product }).error).toMatch(/Name size or type 1/);
      });
    });

    // ── (e) admin view ──────────────────────────────────────────────────────
    describe('admin view', () => {
      it('shows the owner-only refusal and never asks for products or branches', async () => {
        mountPage(Products, { as: 'admin', route: '/products' });
        const refusal = await screen.findByTestId('products-owner-only');
        expect(refusal.textContent).toMatch(/owner-only/i);
        await settle();
        expect(asked('/api/business/products')).toBe(false);
        expect(asked('/api/business/locations')).toBe(false);
        expect(asked('/api/business/catalog/sections')).toBe(false);
      });
    });
  });
}
