// e2e/experience-studio.spec.jsx
// =============================================================================
// Experience Studio in a real browser, inside the whole signed-in portal
// (e2e/desk-harness.html), against the stand-in for
// routes/storefrontExperienceRoutes.js (e2e/standin/experience.js).
//
//   - every switch, list and choice a business is offered changes its preview;
//   - what is saved is there after a reload;
//   - a refused save says so and keeps the changes.
// =============================================================================

import { test, expect } from '@playwright/test';

const url = (type, more = '') => `http://localhost:5188/e2e/desk-harness.html?type=${type}${more}#/storefront/experience`;
const stage = (page) => page.getByTestId('experience-preview-stage');
const preview = (page) => page.locator('section.i-card', { has: stage(page) });
const COMMIT = /^(Tear into tray|Add to tray|Lift into bag|Add to bag|Reserve room|Choose seat)$/;

// The browser asks before unsaved changes are dropped: the answer here is yes.
test.beforeEach(({ page }) => { page.on('dialog', (dialog) => dialog.accept()); });

async function open(page, type, more = '&fresh=1') {
  // By way of a blank page: only the part after the '#' would change otherwise, which loads nothing.
  await page.goto('about:blank');
  await page.goto(url(type, more));
  await expect(preview(page).getByText('Interactive preview')).toBeVisible();
  await expect(stage(page).getByText(/live records available/)).toBeVisible();
}

// Everything a merchant can see of the preview: its words, the names of its
// controls, its pictures and how long the stage takes to arrive.
const seen = (page) => preview(page).evaluate((el) => JSON.stringify([
  el.innerText,
  [...el.querySelectorAll('[aria-label]')].map((x) => x.getAttribute('aria-label')),
  el.querySelectorAll('img').length,
  getComputedStyle(el.querySelector('[data-testid="experience-preview-stage"]')).animationDuration,
]));

/** The preview at each of its three stages, then back to the first. */
async function walk(page, item) {
  const states = [await seen(page)];
  await stage(page).getByRole('button', { name: item }).first().click();
  states.push(await seen(page));
  await stage(page).getByRole('button', { name: COMMIT }).click();
  states.push(await seen(page));
  await stage(page).getByRole('button', { name: 'Replay preview' }).click();
  return states;
}

const tick = (name) => [name, (page) => page.getByRole('checkbox', { name, exact: true }).click()];
const choose = (label, value) => [`${label}: ${value}`, (page) => page.getByLabel(label).selectOption(value)];
const press = (name) => [String(name), (page) => page.getByRole('button', { name }).click()];

const EVERYWHERE = [tick('Show progress / navigation context'), choose('Detail presentation', 'MORPH'), tick('Specifications'), press('Relaxed'), press('Quick')];
const VERTICALS = [
  { type: 'RESTAURANT', item: /Jollof rice/, controls: [
    tick('Use contextual information when available'), tick('Offer table number for dine-in customers'), tick('Remember service mode (dine-in / takeaway)'),
    tick('Gallery'), tick('Options / variants'), tick('Quantity'), press(/Material commit/), tick('Keep a persistent customer tray / bag')] },
  { type: 'RETAIL', item: /Kente|Shea|Hibiscus|Bofrot/i, controls: [
    choose('Navigation mode', 'CONTEXTUAL'), tick('Gallery'), tick('Quantity'), press(/Material commit/), tick('Keep a persistent customer tray / bag')] },
  { type: 'HOTEL', item: /^.*Room \d+/, controls: [choose('Navigation mode', 'CONTEXTUAL'), tick('Gallery')] },
  { type: 'TRANSIT', item: /→/, controls: [
    choose('Navigation mode', 'CONTEXTUAL'), tick('Gallery'), tick('Use contextual information when available'), tick('Attach passenger context to the journey')] },
];

for (const { type, item, controls } of VERTICALS) {
  test(`${type}: every control offered changes the preview`, async ({ page }) => {
    test.setTimeout(120_000);
    for (const [name, change] of [...EVERYWHERE, ...controls]) {
      await open(page, type);
      await findItem(page, item);
      const before = await walk(page, item);
      await change(page);
      await findItem(page, item);
      expect(await walk(page, item), `${name} changed nothing in the preview`).not.toEqual(before);
    }
  });
}

/** Turns the preview's pages until the item is on show. */
async function findItem(page, item) {
  const next = stage(page).getByRole('button', { name: 'Next preview page' });
  while (!(await stage(page).getByRole('button', { name: item }).count())) await next.click();
}

test('controls that mean nothing to a business are not offered to it', async ({ page }) => {
  for (const type of ['HOTEL', 'TRANSIT']) {
    await open(page, type);
    await expect(page.getByLabel('Options / variants')).toHaveCount(0);
    await expect(page.getByLabel('Quantity', { exact: true })).toHaveCount(0);
  }
  await open(page, 'HOTEL');
  await expect(page.getByText('Customer context')).toHaveCount(0);
});

test('a trip is named by its route and its real vehicle', async ({ page }) => {
  await open(page, 'TRANSIT');
  await stage(page).getByRole('button', { name: /→/ }).first().click();
  await expect(stage(page).getByRole('heading')).toContainText('→');
  await expect(stage(page).getByText('Vehicle', { exact: true }).locator('xpath=following-sibling::p')).not.toHaveText(/^(Vehicle|—)$/);
  await expect(stage(page)).not.toContainText(/Room \S/);
});

for (const type of ['RESTAURANT', 'RETAIL', 'HOTEL', 'TRANSIT', 'FUEL']) {
  test(`${type}: a saved change is there after a reload`, async ({ page }) => {
    await page.goto(url(type, '&fresh=1'));
    const specifications = page.getByLabel('Specifications');
    await expect(specifications).toBeChecked();
    await expect(page.getByText('Unsaved changes')).toHaveCount(0);
    await specifications.click();
    await page.getByRole('button', { name: 'Quick' }).click();
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await page.getByRole('button', { name: 'Save experience' }).click();
    await expect(page.getByText(/Saved as a storefront draft/)).toBeVisible();
    await expect(page.getByText('Unsaved changes')).toHaveCount(0);

    await page.goto('about:blank');
    await page.goto(url(type));
    await expect(specifications).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Quick' })).toHaveAttribute('aria-pressed', 'true');
  });
}

test('a refused save says so, keeps the change, and is not there after a reload', async ({ page }) => {
  await page.goto(url('RESTAURANT', '&fresh=1&fail=experience-save'));
  await page.getByRole('button', { name: 'Quick' }).click();
  await page.getByRole('button', { name: 'Save experience' }).click();
  await expect(page.getByRole('alert')).toContainText('Internal error');
  await expect(page.getByText(/Saved as a storefront draft/)).toHaveCount(0);
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Quick' })).toHaveAttribute('aria-pressed', 'true');

  await page.goto('about:blank');
  await page.goto(url('RESTAURANT'));
  await expect(page.getByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
});

test('reduced motion stills the preview at every tempo', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'RESTAURANT');
  for (const tempo of ['Relaxed', 'Quick']) {
    await page.getByRole('button', { name: tempo }).click();
    await expect(stage(page)).toHaveCSS('animation-duration', '0.001s');
  }
});

test('a hotel editor can review and adopt a competing gallery change', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'HOTEL');
  await page.getByLabel('Specifications').click();
  const status = await page.evaluate(async () => {
    const endpoint = '/api/storefront/me/experience';
    const { data } = await (await fetch(endpoint)).json();
    data.blueprint.navigation.mode = 'CONTEXTUAL';
    const saved = await fetch(endpoint, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data.blueprint, expectedUpdatedAt: data.draftUpdatedAt }),
    });
    return saved.status;
  });
  expect(status).toBe(200);
  await page.getByRole('button', { name: 'Save experience' }).click();
  const notice = page.getByTestId('experience-conflict');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Room gallery');
  await expect(page.getByLabel('Specifications')).not.toBeChecked();
  for (const button of await notice.getByRole('button').all()) {
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(48);
  }
  expect(await notice.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await notice.scrollIntoViewIfNeeded();
  await notice.screenshot({ path: testInfo.outputPath('hotel-conflict.png') });
  await notice.getByRole('button', { name: /Discard mine/ }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByLabel('Navigation mode')).toHaveValue('CONTEXTUAL');
  await expect(page.getByLabel('Specifications')).toBeChecked();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);
});

for (const type of ['RESTAURANT', 'RETAIL', 'HOTEL', 'TRANSIT', 'FUEL']) {
  test(`${type} always has a welcome and keeps style changes across reloads`, async ({ page }, testInfo) => {
    const width = ['RESTAURANT', 'HOTEL'].includes(type) ? 390 : 1440;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url(type, '&fresh=1'));
    const enabled = page.getByRole('checkbox', { name: 'Show welcome' });
    await expect(enabled).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Entrance', exact: true })).toHaveValue('signature');
    await expect(page.getByText('Unsaved changes')).toHaveCount(0);
    const phone = page.getByRole('region', { name: 'Business welcome preview' });
    await expect(phone).toBeVisible();
    const placement = page.getByRole('combobox', { name: 'Logo placement', exact: true });
    await expect(placement).toHaveValue('center');
    if (type === 'RESTAURANT') {
      const ahead = phone.getByRole('button', { name: /^Order ahead/ });
      await expect(ahead).toBeEnabled();
      await page.getByLabel('Dine-in only in preview').check();
      await expect(ahead).toBeDisabled();
      await phone.getByRole('button', { name: /^Dine in/ }).click();
      await expect(phone.getByText('Scan a table code')).toBeVisible();
      await phone.getByRole('button', { name: 'Back to welcome' }).click();
    } else if (type === 'RETAIL') {
      await expect(phone.getByRole('button', { name: /^Collect in store/ })).toBeEnabled();
      await expect(phone.getByRole('button', { name: /^Delivery/ })).toBeDisabled();
    }
    await page.getByRole('combobox', { name: 'Entrance', exact: true }).selectOption('curtain');
    await page.getByRole('combobox', { name: 'Logo motion', exact: true }).selectOption('reveal');
    await page.getByRole('combobox', { name: 'Customer motion', exact: true }).selectOption('still');
    await expect(phone).toHaveAttribute('data-tier', 'still');
    expect(await phone.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await phone.screenshot({ path: testInfo.outputPath('welcome.png'), animations: 'disabled' });
    await phone.locator('.bw-browse').click();
    await placement.selectOption('left');
    await expect(phone).toHaveAttribute('data-placement', 'left');
    await expect(phone.locator('.bw-mast')).toHaveCSS('text-align', 'left');
    await expect(phone.locator('.bw-mark')).toHaveCount(1);
    await phone.screenshot({ path: testInfo.outputPath('banner.png'), animations: 'disabled' });
    const scroll = phone.locator('.bw-feed');
    await scroll.evaluate((node) => { node.scrollTop = 240; });
    await expect(phone).toHaveAttribute('data-compact', 'true');
    await expect(phone.locator('.bw-pill')).toHaveCSS('opacity', '1');
    await phone.screenshot({ path: testInfo.outputPath('compact.png'), animations: 'disabled' });
    await scroll.evaluate((node) => { node.scrollTop = 0; });
    await expect(phone).toHaveAttribute('data-compact', 'false');
    await phone.getByRole('button', { name: 'Back to welcome' }).click();
    await page.getByRole('button', { name: 'Save experience' }).click();
    await expect(page.getByText(/Saved as a storefront draft/)).toBeVisible();
    await page.goto('about:blank');
    await page.goto(url(type));
    await expect(enabled).toHaveCount(0);
    await expect(placement).toHaveValue('left');
    if (type === 'RESTAURANT') {
      await expect(page.getByLabel('Dine-in only in preview')).not.toBeChecked();
      await expect(phone.getByRole('button', { name: /^Order ahead/ })).toBeEnabled();
    }
    await expect(page.getByRole('combobox', { name: 'Entrance', exact: true })).toHaveValue('curtain');
    await expect(page.getByRole('combobox', { name: 'Logo motion', exact: true })).toHaveValue('reveal');
    await expect(phone).toHaveAttribute('data-tier', 'full');
    await page.getByRole('combobox', { name: 'Entrance', exact: true }).selectOption('signature');
    await page.getByRole('button', { name: 'Save experience' }).click();
    await expect(page.getByText(/Saved as a storefront draft/)).toBeVisible();
    await page.reload();
    await expect(enabled).toHaveCount(0);
    await expect(phone).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Entrance', exact: true })).toHaveValue('signature');
    await expect(placement).toHaveValue('left');
  });
}
