import { test, expect } from '@playwright/test';

for (const width of [320, 390, 1280]) {
  test(`the till shows the assigned branch first and keeps touches on screen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('http://localhost:5188/e2e/counter-harness.html?as=staff&outletTill=1');
    const picker = page.getByLabel('Till outlet');
    await expect(picker).toBeEnabled();
    await expect(page.getByLabel('Search items')).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: 'Cart' })).toHaveCount(0);
    await picker.selectOption('loc-2');
    await expect(page.getByText('Canvas tote', { exact: true })).toBeVisible();
    await page.getByText('Weekend bag', { exact: true }).click();
    await expect(picker).toBeDisabled();
    await expect(picker).toHaveValue('loc-2');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const touch = await page.locator('.pos-notch__button').first().evaluate(button => {
      const after = getComputedStyle(button, '::after');
      return [parseFloat(after.width), parseFloat(after.height)];
    });
    expect(Math.min(...touch)).toBeGreaterThanOrEqual(48);
  });
}
