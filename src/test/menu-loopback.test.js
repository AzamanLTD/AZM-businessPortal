// Run explicitly with VITE_API_URL=http://127.0.0.1:53128, MENU_LAB=1 and
// MENU_STEP=soldout, then restore. See test-support/menu-loopback.md in the backend.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { products, request, shopOrders } from '../lib/api';
import { restaurantOpsApi } from '../lib/marketplaceApi';
import { guestMenu, isSoldOut, readSections, readSoldOut, soldOutSet, walkProducts } from '../lib/productsModel';

const ORIGIN = 'http://127.0.0.1:53128';
const OWNER = 1;
const MANAGER = 2;
const WAITER = 3;
const OTHER_OWNER = 4;
const GUEST = null;
const BIZ = 'BIZ-MENU-LAB';
const SECTION = 'Mains';
const RICE = 'Fried rice';
const SOUP = 'Light soup';
const ON_SALE = { soldOut: false, stockState: 'UNTRACKED', stockLeft: null, restockExpected: null, restockEta: null };
const SOLD_OUT = { soldOut: true, stockState: 'SOLD_OUT', stockLeft: null, restockExpected: false, restockEta: null };
const step = process.env.MENU_LAB === '1' ? process.env.MENU_STEP : null;

describe('a dish marked sold out in the portal, on the public menu', () => {
  let user;
  beforeEach(() => {
    user = MANAGER;
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options) => {
      if (new URL(url).origin !== ORIGIN) throw new Error('Local menu server only');
      const headers = new Headers(options.headers);
      if (user !== GUEST) headers.set('x-lab-user', String(user));
      return send(url, { ...options, headers, redirect: 'error' });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const as = async (who, work) => {
    const before = user;
    user = who;
    try { return await work(); } finally { user = before; }
  };
  // What the Products page holds: its own rows, and the sold-out list.
  const portal = async () => {
    const rows = (await walkProducts(products.list)).products;
    const ids = soldOutSet(readSoldOut(await restaurantOpsApi.get86edItems()));
    const sections = readSections(await request('/api/business/catalog/sections'));
    const [mains] = guestMenu(sections, rows, ids);
    return {
      rice: rows.find((p) => p.name === RICE),
      ids,
      preview: Object.fromEntries(mains.items.map((i) => [i.product.name, i.soldOut])),
    };
  };
  // Signed out: the whole menu, or one branch's.
  const dishes = (branch = '') => as(GUEST, async () => {
    const menu = await request(`/api/business/${BIZ}/menu${branch}`);
    expect(menu.sections.map((s) => [s.name, s.availableNow])).toEqual([[SECTION, true]]);
    expect(menu.uncategorised).toEqual([]);
    expect(menu.sections[0].products).toHaveLength(2);
    return Object.fromEntries(menu.sections[0].products.map((p) => [p.name, p]));
  });
  const guestSees = async (rice, id) => {
    for (const branch of ['', '?locationId=menu-lab-branch']) {
      const menu = await dishes(branch);
      expect(menu[RICE]).toMatchObject({ id, priceGhs: '45.00', isActive: true, isAvailable: !rice.soldOut, ...rice });
      expect(menu[SOUP]).toMatchObject({ priceGhs: '60.00', isAvailable: true, ...ON_SALE });
    }
  };

  it.runIf(step === 'soldout')('puts fried rice on the menu, then marks it sold out', async () => {
    const { section } = await request('/api/business/catalog/sections', { method: 'POST', body: JSON.stringify({ name: SECTION, displayOrder: 1 }) });
    const { product } = await products.create({ name: RICE, priceGhs: '45.00', catalogSectionId: section.id });
    await products.create({ name: SOUP, priceGhs: '60.00', catalogSectionId: section.id });
    await guestSees(ON_SALE, product.id);

    // Nobody else can take it off sale.
    const mark = { productId: product.id, is86ed: true };
    await expect(as(GUEST, () => restaurantOpsApi.toggle86(mark))).rejects.toMatchObject({ statusCode: 401 });
    await expect(as(WAITER, () => restaurantOpsApi.toggle86(mark))).rejects.toMatchObject({ statusCode: 403 });
    await expect(as(OTHER_OWNER, () => restaurantOpsApi.toggle86(mark))).rejects.toMatchObject({ statusCode: 404, message: 'Product not found.' });
    await guestSees(ON_SALE, product.id);

    const answer = await restaurantOpsApi.toggle86(mark);
    expect(answer.product).toMatchObject({ id: product.id, isAvailable: false });
    const page = await portal();
    expect(isSoldOut(page.rice, page.ids)).toBe(true);
    expect([...page.ids]).toEqual([product.id]);
    expect(page.preview).toEqual({ [RICE]: true, [SOUP]: false });
    await guestSees(SOLD_OUT, product.id);

    const tableOnly = { pickup: false, delivery: false };
    const store = 'menu-lab';
    await expect(as(WAITER, () => shopOrders.saveSettings(tableOnly, store))).rejects.toMatchObject({ statusCode: 403 });
    const changed = await as(OWNER, () => shopOrders.saveSettings(tableOnly, store));
    expect(changed).toMatchObject({ success: true, options: tableOnly });
    expect(await as(OWNER, () => shopOrders.settings(store))).toMatchObject({ options: tableOnly });
  });

  it.runIf(step === 'restore')('puts fried rice back on sale', async () => {
    const reopened = await as(OWNER, () => shopOrders.saveSettings({ pickup: true }, 'menu-lab'));
    expect(reopened).toMatchObject({ success: true, options: { pickup: true, delivery: false } });
    const before = await portal();
    expect([...before.ids]).toEqual([before.rice.id]);
    await guestSees(SOLD_OUT, before.rice.id);

    for (const flag of [undefined, null, 'false', 0]) {
      await expect(request('/api/business-os/restaurant/toggle-86', {
        method: 'POST', body: JSON.stringify({ productId: before.rice.id, is86ed: flag }),
      })).rejects.toMatchObject({ statusCode: 400 });
      await guestSees(SOLD_OUT, before.rice.id);
    }
    const answer = await restaurantOpsApi.toggle86({ productId: before.rice.id, is86ed: false });
    expect(answer.product).toMatchObject({ id: before.rice.id, isAvailable: true });
    const after = await portal();
    expect(isSoldOut(after.rice, after.ids)).toBe(false);
    expect(after.ids.size).toBe(0);
    expect(after.preview).toEqual({ [RICE]: false, [SOUP]: false });
    await guestSees(ON_SALE, before.rice.id);
  });
});
