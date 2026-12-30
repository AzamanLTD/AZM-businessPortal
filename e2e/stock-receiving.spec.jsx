import { test, expect } from '@playwright/test';

test('a handheld scan counts one unit and waits for explicit confirmation before receiving stock', async ({ page }) => {
  test.setTimeout(90000);
  await page.route('**/*', route => new URL(route.request().url()).origin === 'http://localhost:5188'
    ? route.continue() : route.abort());
  await page.goto('http://localhost:5188/e2e/desk-harness.html?type=RETAIL&fresh=1#/retail-inventory', { waitUntil: 'commit' });
  const guide = page.getByRole('dialog', { name: 'Business setup guide' });
  const tab = page.getByRole('tab', { name: /Purchase orders/ });
  await expect(guide.or(tab).first()).toBeVisible({ timeout: 45000 });
  if (await guide.isVisible()) await guide.getByRole('button', { name: 'Skip' }).click();
  await tab.click();
  await page.getByRole('button', { name: 'Receive PO-00001' }).click();
  const dialog = page.getByRole('dialog', { name: 'Purchase order PO-00001' });
  const action = name => dialog.getByRole('button', { name, exact: true });
  await action('Count by barcode').click();
  const field = dialog.getByLabel('Unit barcode');
  await expect(field).toBeFocused();
  await page.keyboard.type('6291003040017');
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
  await page.keyboard.type('6291003040017');
  await page.keyboard.press('Enter');
  await action('Review count').click();
  await expect(dialog.getByLabel('Units of Shea butter 250g that came')).toHaveValue('2');
  await expect(dialog.getByLabel('Units of Black soap that came')).toHaveValue('0');
  await expect(action('Receive and add to stock')).toBeEnabled();
  const writes = () => page.evaluate(() => window.__harnessRequests.filter(row => row.includes('PATCH /api/business-os/retail/purchase-orders/')));
  expect(await writes()).toEqual([]);
  await action('Receive and add to stock').click();
  await expect(dialog).toBeHidden();
  expect(await writes()).toHaveLength(1);
  await page.getByRole('button', { name: 'PO-00001', exact: true }).click();
  await expect(dialog.getByText('2 came', { exact: true })).toBeVisible();
  await expect(dialog.getByText('None came', { exact: true })).toBeVisible();
});
