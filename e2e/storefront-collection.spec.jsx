// e2e/storefront-collection.spec.jsx
// A product collection in the real editor (e2e/collection-harness.html): what
// a business chooses is what is published, and it is there after a reload.
// With COLLECTION_SHOTS set to a folder, pictures and the published page are
// written there; the app's capture of the same page reads that file.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const PAGE = '/e2e/collection-harness.html';
const origin = process.env.COLLECTION_ORIGIN || 'http://localhost:5188';
const SHOTS = process.env.COLLECTION_SHOTS;
const collection = (page) => page.getByTestId('collection-preview');
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function shot(target, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await target.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
});

async function open(page, more = '') {
  await page.goto(`${origin}${PAGE}${more}`);
  const canvas = page.getByRole('group', { name: /Select a section/ });
  await canvas.focus();
  await page.keyboard.press('ArrowDown');
  if (!(await page.getByLabel('Collection heading').count())) await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel('Collection heading')).toBeVisible();
}

test('a collection is chosen, published and still there after a reload', async ({ page }) => {
  await open(page, '?fresh=1');
  await expect(collection(page).getByTestId('collection-card')).toHaveCount(6);
  await shot(page, 'portal-1-before');

  await page.getByLabel('Collection heading').fill('The weekend edit');
  await button(page, 'Clay').click();
  await button(page, 'Feature').click();
  for (const name of ['Raffia market bag', 'Everyday cotton tee', 'Canvas cap']) await button(page, `Recommend ${name}`).click();
  await button(page, 'Move Everyday cotton tee up').click();
  await expect(collection(page)).toHaveAttribute('data-palette', 'clay');
  await expect(collection(page).getByTestId('collection-card')).toHaveText([/Everyday cotton teeGH₵ 85\.00/, /Raffia market bagGH₵ 240\.00/, /Canvas cap.*Sold out/]);
  await shot(page, 'portal-2-clay-feature');
  await shot(collection(page), 'preview-clay-feature');

  await button(page, 'Publish').first().click();
  const confirm = page.getByRole('dialog').getByRole('button', { name: /publish/i });
  if (await confirm.count()) await confirm.last().click();
  await expect.poll(() => page.evaluate(() => window.__shop().published?.layout.tiles[1].props)).toEqual({
    title: 'The weekend edit', maxItems: 6, columns: 2, showPrice: true, palette: 'clay', cardStyle: 'feature', productIds: ['tee-rust', 'bag', 'cap'],
  });
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'published.json'), JSON.stringify(await page.evaluate(() => window.__shop()), null, 2));

  await open(page);
  await expect(page.getByLabel('Collection heading')).toHaveValue('The weekend edit');
  await expect(button(page, 'Feature')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('list', { name: 'Chosen picks' }).getByRole('listitem')).toHaveCount(3);
});

test('each layout and palette draws, wide and narrow', async ({ page }) => {
  await open(page, '?fresh=1');
  for (const palette of ['Store', 'Forest', 'Clay']) {
    await button(page, palette).click();
    for (const layout of ['Grid', 'Feature', 'Compact']) {
      await button(page, layout).click();
      await expect(collection(page)).toHaveAttribute('data-card-style', layout.toLowerCase());
      await shot(collection(page), `preview-${palette.toLowerCase()}-${layout.toLowerCase()}`);
    }
  }
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByLabel('Collection heading').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (const name of ['Store', 'Clay', 'Grid', 'Compact', 'Recommend Black soap']) {
    expect((await button(page, name).boundingBox()).height).toBeGreaterThanOrEqual(48);
  }
  await shot(page, 'portal-3-phone');
});

test('the settings read well in the dark', async ({ page }) => {
  await open(page, '?fresh=1&theme=dark');
  await button(page, 'Forest').click();
  await button(page, 'Recommend Raffia market bag').click();
  await shot(page, 'portal-4-dark');
});
