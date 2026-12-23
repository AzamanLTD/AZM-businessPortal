// e2e/storefront-styling.spec.jsx
// =============================================================================
// Styling the details of a storefront layout, in a real browser inside the
// signed-in portal, against e2e/standin/experience.js: every layout with every
// price position and photo cut stays inside the phone, and what is saved is
// there after a reload. The stand-in's items are given photos here.
//
// SHOTS=<folder> also writes the pictures. PHOTOS=<folder> uses its files.
// =============================================================================
import fs from 'node:fs';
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
const FIGURE = { RETAIL: 'Price', RESTAURANT: 'Price', HOTEL: 'Nightly rate', TRANSIT: 'Fare', FUEL: 'Hours' };
const SAMPLE = { RETAIL: ['i0', 'i2'], RESTAURANT: ['ijollof', 'isobolo'], HOTEL: ['i5'], TRANSIT: ['i8'], FUEL: ['i11'] };
const editor = (page) => page.getByTestId('layout-editor');
const controls = (page) => page.getByTestId('style-controls');
const phone = (page) => page.getByTestId('layout-preview').first();
const pick = (page, title) => editor(page).getByRole('radio', { name: new RegExp(`^${title}`) }).check({ force: true });
const choose = (page, group, name) => controls(page).getByRole('group', { name: group, exact: true }).getByRole('radio', { name, exact: true }).check({ force: true });
const shot = async (target, name) => { if (process.env.SHOTS) await target.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };

test.beforeEach(({ page }) => { page.on('dialog', (dialog) => dialog.accept()); });
async function open(page, type, more) {
  await page.route('https://photos.test/**', (route) => {
    const file = process.env.PHOTOS && path.join(process.env.PHOTOS, path.basename(new URL(route.request().url()).pathname));
    return file && fs.existsSync(file) ? route.fulfill({ path: file, contentType: 'image/jpeg' })
      : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#c98a4b"/></svg>' });
  });
  await page.addInitScript((names) => {
    const read = Response.prototype.json;
    let n = 0;
    const next = () => `https://photos.test/${names[n++ % names.length]}.jpeg`;
    const walk = (x) => {
      if (!x || typeof x !== 'object') return;
      if (!Array.isArray(x)) {
        if ('priceGhs' in x || 'roomNumber' in x) x.imageUrls = [next()];
        if ('licensePlate' in x) x.imageUrl = next();
      }
      Object.values(x).forEach(walk);
    };
    Response.prototype.json = async function json() { const body = await read.call(this); walk(body); return body; };
  }, SAMPLE[type]);
  await page.goto('about:blank');
  await page.goto(url(type, more));
  await expect(editor(page)).toBeVisible({ timeout: 20_000 });
}

// The earlier Fuel layouts are no longer offered: a business only has one if it saved it before.
async function store(page, type, template) {
  const status = await page.evaluate(async (name) => {
    const endpoint = '/api/storefront/me/experience';
    const { data } = await (await fetch(endpoint)).json();
    const presentation = { version: 1, template: name, palette: 'brand', heading: '', selection: [], media: 'square', density: 'airy', showDescription: true };
    return (await fetch(endpoint, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data.blueprint, presentation, styling: null, expectedUpdatedAt: data.draftUpdatedAt }),
    })).status;
  }, template);
  expect(status).toBe(200);
  await open(page, type, '');
}
const show = (page, type, key, title) => (type === 'FUEL' ? store(page, type, key) : pick(page, title));

for (const [type, layouts] of Object.entries(LAYOUTS)) {
  test(`${type}: every styling of each layout fits the phone`, async ({ page }) => {
    test.setTimeout(150_000);
    const faults = [];
    page.on('pageerror', (e) => faults.push(e.message));
    await page.setViewportSize({ width: 1440, height: 1900 });
    await open(page, type);
    for (const [key, title] of Object.entries(layouts)) {
      await show(page, type, key, title);
      await choose(page, 'Details', 'Style them myself');
      await expect(phone(page)).toHaveAttribute('data-heading', /./);
      await page.waitForTimeout(300);
      await shot(phone(page), `${type.toLowerCase()}-${key}-start`);
      const groups = controls(page).getByRole('group');
      const legends = await groups.locator('legend').allTextContents();
      expect(legends[1]).toBe(FIGURE[type]);
      for (const legend of legends.slice(1)) {
        const names = await controls(page).getByRole('group', { name: legend, exact: true }).locator('label').allTextContents();
        expect(names.length, `${key} ${legend}`).toBeGreaterThan(1);
        for (const name of names) {
          await choose(page, legend, name);
          expect(await phone(page).evaluate((el) => el.scrollWidth - el.clientWidth), `${key} ${legend} ${name}`).toBe(0);
          await shot(phone(page), `${type.toLowerCase()}-${key}-${legend}-${name}`.replace(/ /g, '_'));
        }
        if (legend === 'Photos') await choose(page, 'Photos', 'Original');
      }
      await choose(page, 'Details', 'The layout’s own');
    }
    expect(faults).toEqual([]);
  });
}

test('whole item keeps the price off the picture after reopening', async ({ page }) => {
  await open(page, 'RETAIL');
  await pick(page, 'Lookbook');
  await choose(page, 'Details', 'Style them myself');
  await choose(page, 'Price', 'Photo label');
  await choose(page, 'Photos', 'Show whole item');
  await page.getByRole('button', { name: 'Save experience' }).click();
  await expect(page.getByText(/Saved as a storefront draft/).first()).toBeVisible();
  await open(page, 'RETAIL', '');
  await expect(phone(page)).toHaveAttribute('data-photo', 'whole');
  await expect(phone(page).locator('.sfl-price-overlay, .sfl-price-tag')).toHaveCount(0);
  await expect(phone(page).locator('img.sfl-pic').first()).toHaveCSS('object-fit', 'contain');
  // Measure both edges in the same frame while the preview moves into place.
  await expect.poll(() => phone(page).locator('.sfl-cover').evaluate((cover) =>
    cover.querySelector('.sfl-legend').getBoundingClientRect().top >=
    cover.querySelector('img.sfl-pic').getBoundingClientRect().bottom,
  )).toBe(true);
  await shot(phone(page), 'whole-item');
  const caption = phone(page).locator('.sfl-legend').first();
  await caption.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(caption).toBeInViewport({ ratio: 0.95 });
  await shot(phone(page), 'whole-caption');
});

test('a saved styling is there after a reload, and the layout’s own clears it', async ({ page }) => {
  await open(page, 'RETAIL');
  await pick(page, 'Lookbook');
  await choose(page, 'Details', 'Style them myself');
  await choose(page, 'Price', 'Photo label');
  await choose(page, 'Photos', 'Soft edges');
  await page.getByRole('button', { name: 'Save experience' }).click();
  await expect(page.getByText(/Saved as a storefront draft/).first()).toBeVisible();
  await open(page, 'RETAIL', '');
  await expect(phone(page).locator('.sfl-price-overlay').first()).toBeVisible();
  await expect(phone(page)).toHaveAttribute('data-photo', 'soft');
  await choose(page, 'Details', 'The layout’s own');
  await page.getByRole('button', { name: 'Save experience' }).click();
  await expect(page.getByText(/Saved as a storefront draft/).first()).toBeVisible();
  await open(page, 'RETAIL', '');
  await expect(controls(page).getByRole('radio', { name: 'The layout’s own' })).toBeChecked();
  await expect(phone(page)).not.toHaveAttribute('data-photo', /./);
});

for (const [name, more, size] of [['narrow', '', { width: 390, height: 3600 }], ['dark', '&theme=dark', { width: 1440, height: 2200 }]]) {
  test(`the controls, ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, 'RETAIL', `&fresh=1${more}`);
    await pick(page, 'Boutique');
    await choose(page, 'Details', 'Style them myself');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.waitForTimeout(300);
    await shot(editor(page), `styling-editor-${name}`);
  });
}

test('narrow cards move the price below the photo and restore it when space returns', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, 'RETAIL');
  await pick(page, 'Boutique');
  await choose(page, 'Details', 'Style them myself');
  await choose(page, 'Price', 'Paper tag');
  const item = phone(page).locator('.sfl-board .sfl-item').first();
  const fallback = item.locator('.sfl-price-fallback');
  const tag = item.locator('.sfl-price-tag');
  await expect(fallback).toBeVisible();
  await expect(tag).toBeHidden();
  await expect(fallback).toHaveText(await tag.textContent());
  await expect(fallback.locator('.sfl-sum')).toHaveCSS('white-space', 'nowrap');
  await shot(phone(page), 'boutique-320-fixed');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(tag).toBeVisible();
  await expect(fallback).toBeHidden();
});
