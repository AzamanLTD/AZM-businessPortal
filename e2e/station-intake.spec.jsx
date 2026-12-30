import { test, expect } from '@playwright/test';

test('the cargo desk shows one collection code only after a confirmed walk-in', async ({ page }) => {
  test.setTimeout(90000);
  await page.route('**/*', route => new URL(route.request().url()).origin === 'http://localhost:5188'
    ? route.continue() : route.abort());
  await page.goto('http://localhost:5188/e2e/desk-harness.html?type=TRANSIT&fresh=1#/transit-cargo', { waitUntil: 'commit' });
  const guide = page.getByRole('dialog', { name: 'Business setup guide' });
  const add = page.getByRole('button', { name: 'Add a parcel', exact: true });
  await expect(guide.or(add).first()).toBeVisible({ timeout: 45000 });
  if (await guide.isVisible()) await guide.getByRole('button', { name: 'Skip' }).click();
  await add.click();
  const form = page.getByRole('dialog', { name: 'Add a parcel' });
  const input = name => form.getByLabel(name, { exact: true });
  await input('Trip').selectOption({ index: 1 });
  await input('Sender').fill('Ama');
  await input('Receiver').fill('Esi');
  await input('Receiver phone').fill('0240000001');
  await input('What it is').fill('Books');
  await input('Weight (kg)').fill('3');
  await input('Price (GHS)').fill('20.50');
  const code = page.getByRole('dialog', { name: 'Code for the receiver' });
  await expect(code).toBeHidden();
  await form.getByRole('button', { name: 'Add parcel', exact: true }).click();
  await expect(code).toBeVisible();
  await expect(code.getByLabel('Handover code')).toHaveText(/^\s*(?:\d\s*){6}$/);
  await expect(code).toContainText('Esi');
  await code.getByRole('button', { name: 'I have given it' }).click();
  await expect(code).toBeHidden();
  await expect(page.getByLabel('Handover code')).toHaveCount(0);
  expect(await page.evaluate(() => window.__harnessRequests.filter(row => row.includes('POST /api/business-os/transit/cargo')))).toHaveLength(1);
});
