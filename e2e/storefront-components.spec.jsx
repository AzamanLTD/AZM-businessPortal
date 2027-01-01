// e2e/storefront-components.spec.jsx
// =============================================================================
// A storefront built from components, in a real browser inside the signed-in
// portal, against e2e/standin/experience.js: every preset and every part fits
// the phone, opens a real item, and is there after a reload.
// The stand-in's items are given photos here.
//
// SHOTS=<folder> also writes the pictures. PHOTOS=<folder> uses its files.
// =============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const url = (type, more = '&fresh=1') => `http://localhost:5188/e2e/desk-harness.html?type=${type}${type === 'RETAIL' ? '&fashion=1' : ''}${more}#/storefront/experience`;
const PRESETS = { RESTAURANT: ['Grill house', 'Night menu', 'Quick lunch'], RETAIL: ['Fashion edit', 'Streetwear'] };
const SAMPLE = { RETAIL: ['14', '1', '2'], RESTAURANT: ['suya', 'waakye', 'suya', 'kelewele', 'waakye', 'suya', 'sobolo'] };
const editor = (page) => page.getByTestId('layout-editor');
const controls = (page) => page.getByTestId('component-controls');
const phone = (page) => page.getByTestId('layout-preview').first();
const part = (page, group, name) => controls(page).getByRole('group', { name: group, exact: true }).getByRole('radio', { name, exact: true });
const design = async (page, name) => {
  // Tap the visible card instead of forcing a pointer click on its hidden input.
  const radio = editor(page).getByRole('radio', { name, exact: true });
  await editor(page).locator('label').filter({ has: page.getByRole('radio', { name, exact: true }) }).click();
  await expect(radio).toBeChecked();
};
const over = (target) => target.evaluate((el) => el.scrollWidth - el.clientWidth);
const shot = async (target, name) => { if (process.env.SHOTS) { await target.page().waitForTimeout(400); await target.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); } };
const save = async (page) => { await page.getByRole('button', { name: 'Save experience' }).click(); await expect(page.getByText(/Saved as a storefront draft/).first()).toBeVisible(); };

test.beforeEach(({ page }) => { page.on('dialog', (dialog) => dialog.accept()); });
async function open(page, type, more, titles = []) {
  // Resolve the installed font in linked worktrees where Vite cannot serve it.
  await page.route(/\/geist-latin(?:-ext)?-wght-normal\.woff2$/, (route) => route.fulfill({
    path: path.resolve('node_modules/@fontsource-variable/geist/files', path.basename(new URL(route.request().url()).pathname)),
    contentType: 'font/woff2',
  }));
  await page.route('https://photos.test/**', (route) => {
    const file = process.env.PHOTOS && path.join(process.env.PHOTOS, path.basename(new URL(route.request().url()).pathname));
    return file && fs.existsSync(file) ? route.fulfill({ path: file, contentType: 'image/jpeg' })
      : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#c98a4b"/></svg>' });
  });
  await page.addInitScript(({ names, retail, titles }) => {
    const seen = [];
    const read = Response.prototype.json;
    let n = 0;
    const walk = (x) => {
      if (!x || typeof x !== 'object') return;
      // The shared stand-in uses one restaurant catalogue for both business types.
      if (retail && /^sec-/.test(x.id) && x.name) x.name = ({ 'sec-1': 'Denim', 'sec-2': 'Shoes', 'sec-3': 'Accessories', 'sec-4': 'Essentials' })[x.id] || 'More';
      if (!Array.isArray(x) && 'priceGhs' in x) {
        const index = retail ? ({ 'sec-1': 0, 'sec-2': 1, 'sec-3': 2, 'sec-4': 0 })[x.catalogSectionId] : Number(x.id?.slice?.(1)) - 1;
        const i = names[index] ? index : n++ % names.length;
        x.imageUrls = [`https://photos.test/${names[i]}.jpeg`];
        if (!retail && x.id === 'p1') {
          x.name = 'Grilled ribs';
          x.description = 'Charcoal grilled with spices';
        }
        if (retail && x.name) {
          x.name = ['Denim jacket', 'Track low', 'Mono watch'][i];
          x.description = ['Indigo wash', 'Low profile', 'Black dial'][i];
        }
        if (titles.length && x.id && x.name) {
          if (!seen.includes(x.id)) seen.push(x.id);
          x.name = titles[seen.indexOf(x.id) % titles.length];
        }
      }
      Object.values(x).forEach(walk);
    };
    Response.prototype.json = async function json() { const body = await read.call(this); walk(body); return body; };
  }, { names: SAMPLE[type], retail: type === 'RETAIL', titles });
  await page.goto('about:blank');
  await page.goto(url(type, more));
  await expect(editor(page)).toBeVisible({ timeout: 20_000 });
}

for (const [type, presets] of Object.entries(PRESETS)) {
  test(`${type}: each preset and each part fits the phone and opens a real item`, async ({ page }) => {
    test.setTimeout(120_000);
    const faults = [];
    page.on('pageerror', (e) => faults.push(e.message));
    await page.setViewportSize({ width: 1440, height: 1900 });
    await open(page, type);
    await design(page, 'Build from components');
    for (const title of presets) {
      const button = controls(page).getByRole('button', { name: title });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await expect(phone(page).locator('.sfc-card').first()).toBeVisible();
      await phone(page).evaluate((el) => { el.scrollTop = 0; });
      await shot(phone(page), `preset-${title.toLowerCase().replace(/ /g, '-')}`);
      expect(await over(phone(page)), title).toBe(0);
      expect(await phone(page).locator('.sfc-thumb').evaluateAll((all) => all.filter((x) => x.scrollHeight > x.clientHeight || x.scrollWidth > x.clientWidth).length), `${title}: a category picture leaves its tile`).toBe(0);

      const card = phone(page).locator('.sfc-card').nth(1);
      const id = await card.getAttribute('data-item');
      await card.click();
      const back = phone(page).getByRole('button', { name: 'Back to your storefront' });
      await expect(back).toBeFocused();
      await shot(phone(page), `opened-${title.toLowerCase().replace(/ /g, '-')}`);
      await back.click();
      await expect(phone(page).locator('.sfc-card:focus')).toHaveAttribute('data-item', id);
    }
    for (const group of ['Header', 'Banner', 'Lower edge', 'Page colour', 'Section type', 'Categories', 'Header icons', 'Product layout', 'Card action']) {
      const radios = controls(page).getByRole('group', { name: group, exact: true }).getByRole('radio');
      for (let i = await radios.count() - 1; i >= 0; i -= 1) {
        await radios.nth(i).check({ force: true });
        expect(await over(phone(page)), `${group} ${i}`).toBe(0);
      }
      if (group === 'Banner') await part(page, 'Banner', 'Wide').check({ force: true });
    }
    // Every small picture loaded.
    expect(await controls(page).locator('img').evaluateAll((all) => all.filter((x) => !x.naturalWidth).map((x) => x.src))).toEqual([]);
    expect(await controls(page).locator('img').count()).toBe(21);
    expect(faults).toEqual([]);
  });
}

for (const type of Object.keys(PRESETS)) {
  for (const label of ['Swipe stack', 'Swipe mosaic']) {
    for (const width of [1440, 320]) {
      test(`${type}: the arrows of a ${label.toLowerCase()} stay put for short and long names, at ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1900 });
        await open(page, type, undefined, ['Tee', 'Slow smoked chicken with pepper sauce, plantain and garden salad', 'Woven market bag']);
        await design(page, 'Build from components');
        await editor(page).getByRole('button', { name: label, exact: true }).click();
        const banner = phone(page).locator('.sfc-swipe').first();
        await expect(banner).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const next = banner.getByRole('button', { name: 'Next item' });
        // Measured from the banner's own corner: the page may scroll to reach a button.
        const measure = () => banner.evaluate((el) => {
          const from = el.getBoundingClientRect();
          const at = (x) => { const r = x.getBoundingClientRect(); return [r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n * 10) / 10); };
          return { height: Math.round(from.height * 10) / 10, arrows: [...el.querySelectorAll('.sfc-swipe-turn button')].map(at) };
        });
        const words = banner.locator('button.sfc-swipe-words');
        const count = await banner.locator('.sfc-swipe-photo').count();
        const before = await measure();
        const ids = new Set();
        const names = new Set();
        const heights = new Set();
        for (let i = 0; i < count; i += 1) {
          ids.add(await words.getAttribute('data-item'));
          names.add(await words.locator('strong').innerText());
          heights.add(await words.locator('strong').evaluate((el) => el.clientHeight));
          expect(await measure(), await words.innerText()).toEqual(before);
          const [text, arrow] = [await words.boundingBox(), await next.boundingBox()];
          expect(text.y + text.height).toBeLessThanOrEqual(arrow.y);
          await next.click();
        }
        expect(ids.size).toBe(count);
        // The names really did differ in height.
        expect(names.size).toBeGreaterThan(1);
        expect(heights.size).toBeGreaterThan(1);
        await banner.getByRole('button', { name: 'Previous item' }).click();
        expect(await measure()).toEqual(before);
      });
    }
  }
}

test('the header, the categories and the banner work', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1900 });
  await open(page, 'RESTAURANT');
  await design(page, 'Build from components');
  await expect(phone(page).locator('.sfc-card').first()).toBeVisible();
  const all = await phone(page).locator('.sfc-card').count();
  const category = phone(page).getByRole('group', { name: 'Categories' }).getByRole('button').nth(1);
  await category.click();
  await expect(category).toHaveAttribute('aria-pressed', 'true');
  await expect(phone(page).getByRole('heading', { name: await category.innerText() })).toBeVisible();
  expect(await phone(page).locator('.sfc-card').count()).toBeLessThan(all);
  await phone(page).getByRole('button', { name: 'Search products' }).click();
  await phone(page).getByRole('searchbox').fill('sobolo');
  await expect(phone(page).locator('.sfc-card').first()).toContainText('Sobolo');
  await shot(phone(page), 'search');
  await phone(page).getByRole('button', { name: 'Close search' }).click();
  await page.getByLabel('Heading').fill('Sunday table');
  await expect(phone(page).locator('.sfc-banner')).toContainText('Sunday table');
  await phone(page).locator('.sfc-banner').click();
  await expect(phone(page).getByRole('button', { name: 'Back to your storefront' })).toBeFocused();
});

test('a saved mix is there after a reload, and Ready-made layout clears it', async ({ page }) => {
  await open(page, 'RETAIL');
  await editor(page).getByRole('radio', { name: /^Drop/ }).check({ force: true });
  await design(page, 'Build from components');
  await controls(page).getByRole('button', { name: 'Streetwear' }).click();
  await part(page, 'Banner', 'Poster').check({ force: true });
  await part(page, 'Lower edge', 'Wave').check({ force: true });
  await save(page);
  await open(page, 'RETAIL', '');
  await expect(part(page, 'Banner', 'Poster')).toBeChecked();
  await expect(phone(page)).toHaveAttribute('data-body', 'midnight');
  await expect(phone(page).locator('[data-edge="wave"] .sfc-banner')).toBeVisible();
  await design(page, 'Ready-made layout');
  await save(page);
  await open(page, 'RETAIL', '');
  await expect(editor(page).getByRole('radio', { name: /^Drop/ })).toBeChecked();
  await expect(phone(page)).not.toHaveAttribute('data-body', /./);
});

for (const [name, type, more, size] of [['desktop', 'RESTAURANT', '', { width: 1440, height: 2700 }], ['dark', 'RETAIL', '&theme=dark', { width: 1440, height: 2700 }], ['narrow', 'RESTAURANT', '', { width: 390, height: 3600 }], ['320', 'RESTAURANT', '', { width: 320, height: 3600 }]]) {
  test(`the controls, ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, type, `&fresh=1${more}`);
    await design(page, 'Build from components');
    await expect(phone(page).locator('.sfc-card').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(await over(phone(page))).toBe(0);
    for (const target of [...await controls(page).locator('button, label').all(), ...await phone(page).locator('.sfc-icon, .sfc-cats button').all()]) {
      const box = await target.boundingBox();
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
    }
    await shot(editor(page), `components-${name}`);
    if (size.width < 900) {
      await page.setViewportSize({ width: size.width, height: 640 });
      const jump = editor(page).getByRole('button', { name: 'Jump to preview' });
      const back = editor(page).getByRole('button', { name: 'Edit parts' });
      await jump.click();
      await expect(back).toBeFocused();
      await expect(back).toBeInViewport();
      await back.click();
      await expect(jump).toBeFocused();
      await expect(jump).toBeInViewport();
    }
  });
}
