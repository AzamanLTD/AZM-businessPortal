// e2e/storefront-layouts.spec.jsx
// =============================================================================
// The storefront layouts in Experience Studio, in a real browser inside the
// signed-in portal, against e2e/standin/experience.js.
//
//   - each of the 21 opens a real item, comes back, and fits the phone;
//   - what is saved is there after a reload, and "No layout" clears it;
//   - a competing layout is shown before either is kept.
//
// SHOTS=<folder> also writes the pictures.
// =============================================================================
import path from 'node:path';
import { test, expect } from '@playwright/test';

const url = (type, more = '&fresh=1') => `http://localhost:5188/e2e/desk-harness.html?type=${type}${more}#/storefront/experience`;
const LAYOUTS = {
  RETAIL: { lookbook: 'Lookbook', drop: 'Drop', aisles: 'Aisles', catalogue: 'Catalogue', spotlight: 'Spotlight', boutique: 'Boutique' },
  RESTAURANT: { dishbook: 'Dishbook', counter: 'Quick counter', tasting: 'Tasting menu', combos: 'Pairings', cafe: 'Café', market: 'Market stalls' },
  HOTEL: { tower: 'By floor', villas: 'Independent stays', retreat: 'Retreat' },
  TRANSIT: { departures: 'Departure board', route: 'Route guide', fleet: 'Vehicle first' },
  FUEL: { station: 'Station board', services: 'Services', finder: 'Find a branch' },
};
const editor = (page) => page.getByTestId('layout-editor');
const phone = (page) => page.getByTestId('layout-preview').first();
const pick = (page, title) => editor(page).getByRole('radio', { name: new RegExp(`^${title}`) }).check({ force: true });
const shot = async (target, name) => { if (process.env.SHOTS) await target.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };

test.beforeEach(({ page }) => { page.on('dialog', (dialog) => dialog.accept()); });
async function open(page, type, more) {
  await page.goto('about:blank');
  await page.goto(url(type, more));
  await expect(editor(page)).toBeVisible({ timeout: 20_000 });
}

for (const [type, layouts] of Object.entries(LAYOUTS)) {
  test(`${type}: each layout opens an item, comes back, and fits`, async ({ page }) => {
    test.setTimeout(90_000);
    const faults = [];
    page.on('pageerror', (e) => faults.push(e.message));
    await page.setViewportSize({ width: 1440, height: 1700 });
    await open(page, type);
    for (const [key, title] of Object.entries(layouts)) {
      await pick(page, title);
      await expect(phone(page)).toHaveAttribute('data-template', key);
      const item = phone(page).locator('[data-item]').first();
      await expect(item).toBeVisible();
      await page.waitForTimeout(300);
      await shot(phone(page), `${type.toLowerCase()}-${key}`);
      for (const side of ['square', 'portrait', 'landscape']) {
        await editor(page).getByRole('radio', { name: side, exact: false }).check({ force: true });
        expect(await phone(page).evaluate((el) => el.scrollWidth - el.clientWidth), `${key} ${side} is wider than the phone`).toBe(0);
      }
      await editor(page).getByRole('radio', { name: 'Square' }).check({ force: true });
      const id = await item.getAttribute('data-item');
      await item.click();
      const back = phone(page).getByRole('button', { name: `Back to ${title}` });
      await expect(back).toBeFocused();
      await page.waitForTimeout(300);
      if (key === Object.keys(layouts)[0]) await shot(phone(page), `${type.toLowerCase()}-opened`);
      await back.click();
      await expect(phone(page).locator('[data-item]:focus')).toHaveAttribute('data-item', id);
    }
    expect(faults).toEqual([]);
  });
}

test('a saved layout is there after a reload, and No layout clears it', async ({ page }) => {
  await open(page, 'RESTAURANT');
  await pick(page, 'Tasting menu');
  await page.getByLabel('Heading').fill('Sunday table');
  await editor(page).getByRole('radio', { name: 'Clay' }).check({ force: true });
  await page.getByRole('button', { name: 'Choose dishes' }).click();
  await page.getByRole('button', { name: 'Put Sobolo first' }).click();
  await expect(phone(page).locator('[data-item]').first()).toContainText('Sobolo');
  await page.getByRole('button', { name: 'Save experience' }).click();
  await expect(page.getByText(/Saved as a storefront draft/).first()).toBeVisible();
  await open(page, 'RESTAURANT', '');
  await expect(phone(page).getByRole('heading', { name: 'Sunday table' })).toBeVisible();
  await expect(phone(page).locator('[data-item]').first()).toContainText('Sobolo');
  await shot(page, 'page-saved');
  await pick(page, 'No layout');
  await page.getByRole('button', { name: 'Save experience' }).click();
  await expect(page.getByText(/Saved as a storefront draft/).first()).toBeVisible();
  await open(page, 'RESTAURANT', '');
  await expect(editor(page).getByRole('radio', { name: /^No layout/ })).toBeChecked();
});

test('fuel services: a need leads to the stations that meet it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1700 });
  await open(page, 'FUEL');
  await pick(page, 'Services');
  await phone(page).getByRole('button', { name: /^Buy in store/ }).click();
  await expect(phone(page).getByText('Cocoa powder 500g')).toBeVisible();
  await expect(phone(page).getByText('Raffia market basket')).toHaveCount(0);
  await page.waitForTimeout(300);
  await shot(phone(page), 'fuel-services-products');
});

test('two layouts side by side, then one taken', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1300 });
  await open(page, 'RETAIL');
  await pick(page, 'Lookbook');
  await page.getByLabel('Compare with').selectOption('drop');
  await expect(page.getByTestId('layout-preview')).toHaveCount(2);
  await page.waitForTimeout(300);
  await shot(page, 'page-compare');
  await page.getByRole('button', { name: 'Use this one' }).click();
  await expect(editor(page).getByRole('radio', { name: /^Drop/ })).toBeChecked();
});

test('a competing layout is shown before either is kept', async ({ page }) => {
  await open(page, 'RETAIL');
  await pick(page, 'Aisles');
  const status = await page.evaluate(async () => {
    const endpoint = '/api/storefront/me/experience';
    const { data } = await (await fetch(endpoint)).json();
    const presentation = { version: 1, template: 'drop', palette: 'plum', heading: '', selection: ['p1'], media: 'square', density: 'airy', showDescription: true };
    return (await fetch(endpoint, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data.blueprint, presentation, expectedUpdatedAt: data.draftUpdatedAt }),
    })).status;
  });
  expect(status).toBe(200);
  await page.getByRole('button', { name: 'Save experience' }).click();
  const notice = page.getByTestId('experience-conflict');
  await expect(notice).toContainText('Storefront layout: Drop in the newer version, Aisles in yours');
  await expect(notice).toContainText('First in the layout: Jollof rice with grilled chicken in the newer version, No choice in yours');
  await shot(notice, 'conflict');
  await notice.getByRole('button', { name: /Discard mine/ }).click();
  await expect(editor(page).getByRole('radio', { name: /^Drop/ })).toBeChecked();
});

// A row can fit the phone and still be unreadable: a name squeezed beside its
// figure breaks inside its words, and a figure that drops to its own line must
// start where the name does.
for (const width of [390, 320]) {
  test(`names and figures stay readable at ${width}`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height: 844 });
    for (const [type, layouts] of Object.entries(LAYOUTS)) {
      await open(page, type);
      for (const [key, title] of Object.entries(layouts)) {
        await pick(page, title);
        for (const details of ['The layout’s own', 'Style them myself']) {
          await editor(page).getByRole('radio', { name: details }).check({ force: true });
          await expect(phone(page).locator('[data-item]').first()).toBeVisible();
          const faults = await phone(page).evaluate((root) => {
            const found = [];
            const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            for (let node = texts.nextNode(); node; node = texts.nextNode()) {
              if (!node.parentElement.closest('strong, b, h3, h4, .sfl-sum') || node.parentElement.closest('.sr-only')) continue;
              for (const word of node.data.matchAll(/\S+/g)) {
                const range = document.createRange();
                range.setStart(node, word.index);
                range.setEnd(node, word.index + word[0].length);
                if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) found.push(`broken word: ${word[0]}`);
              }
            }
            for (const figure of root.querySelectorAll('.sfl-name > .sfl-cost')) {
              const name = figure.previousElementSibling.getBoundingClientRect();
              const at = figure.getBoundingClientRect();
              if (at.top >= name.bottom - 1 && at.left > name.left + 2) found.push(`figure away from its name: ${figure.textContent}`);
            }
            return found;
          });
          expect(faults, `${key}, ${details}`).toEqual([]);
        }
        await editor(page).getByRole('radio', { name: 'The layout’s own' }).check({ force: true });
      }
    }
  });
}

for (const [name, more, size] of [['narrow', '', { width: 390, height: 844 }], ['dark', '&theme=dark', { width: 1440, height: 1000 }]]) {
  test(`the page itself, ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, 'RETAIL', `&fresh=1${more}`);
    await pick(page, 'Boutique');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await editor(page).evaluate((el) => el.scrollIntoView());
    await shot(page, `page-${name}`);
    await page.setViewportSize({ ...size, height: 3400 });
    await page.waitForTimeout(300);
    await shot(editor(page), `editor-${name}`);
  });
}
