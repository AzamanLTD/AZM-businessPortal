import { test, expect } from '@playwright/test';

test('offline sign-out clears the real desk and a reload cannot reuse the old cookie', async ({ page, context }) => {
  test.setTimeout(90000);
  const portal = 'http://localhost:5188';
  let restores = 0;
  let logouts = 0;
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === portal) return route.continue();
    if (!url.pathname.startsWith('/api/')) return route.abort();
    const headers = {
      'access-control-allow-origin': portal,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'content-type,authorization',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname === '/api/auth/business-session/logout') {
      logouts++;
      return route.abort();
    }
    if (url.pathname === '/api/auth/business-session') {
      restores++;
      return route.fulfill({ headers, json: { accessToken: 'test-only', user: { id: 7, username: 'owner', role: 'BUSINESS' } } });
    }
    if (url.pathname === '/api/business/me') {
      return route.fulfill({ headers, json: { business: {
        id: 'shop', userId: 7, businessName: 'Old shop', businessType: 'RETAIL', category: 'RETAIL', kybStatus: 'VERIFIED',
      } } });
    }
    return route.fulfill({ status: 404, headers, json: {} });
  });
  await page.goto(portal, { waitUntil: 'commit' });
  // Dismiss the setup guide as the owner would. Its completion must survive
  // opening another tab without either tab rewriting the stored tour state.
  const guide = page.getByRole('dialog', { name: 'Business setup guide' });
  await expect(guide).toBeVisible({ timeout: 45000 });
  await guide.getByRole('button', { name: 'Skip' }).click();
  await expect(guide).toBeHidden();
  const account = page.getByRole('button', { name: 'Your account' });
  await expect(account).toBeVisible({ timeout: 45000 });
  const sibling = await context.newPage();
  await sibling.goto(portal, { waitUntil: 'commit' });
  await expect(sibling.getByRole('button', { name: 'Your account' })).toBeVisible({ timeout: 30000 });
  await expect(sibling.getByRole('dialog', { name: 'Business setup guide' })).toHaveCount(0);
  await page.bringToFront();
  await account.click();
  const before = restores;
  expect(before).toBeGreaterThan(0);
  await page.getByText('Sign out', { exact: true }).click();
  await expect(page.getByText('Signed out on this device')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(sibling.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(logouts).toBe(1);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(restores).toBe(before);
  await expect(account).toHaveCount(0);
});
