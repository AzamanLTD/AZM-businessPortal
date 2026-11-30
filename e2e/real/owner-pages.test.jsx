// e2e/real/owner-pages.test.jsx
// Every page of the menu, opened by the owner of each of the three demo
// businesses, against the real server: every request answered, the page
// showing the server's own figures, nothing crashed, nothing invented.

import { beforeAll, describe, it, vi } from 'vitest';
import { enabled, HOTEL, RESTAURANT, TRANSIT } from './accounts.js';
import { COMMON, OWN, FIGURES } from './pages.js';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast, ToastHost: () => null, useToast: () => toast, ToastProvider: ({ children }) => children }));

const { asOwner, openPage, expectHonestPage, expectShown, answered } = await import('./kit.jsx');

const BUSINESSES = [
  [RESTAURANT, [...COMMON, ...OWN[RESTAURANT]]],
  [HOTEL, ['/', '/reservations', '/orders', ...OWN[HOTEL]]],
  [TRANSIT, ['/', '/reservations', '/orders', ...OWN[TRANSIT]]],
];

describe.skipIf(!enabled)('the owner, on every page of the menu', () => {
  for (const [category, pages] of BUSINESSES) {
    describe(`of the ${category} business`, () => {
      let ctx;
      beforeAll(async () => { ctx = await asOwner(category); });

      for (const path of pages) {
        it(path, async () => {
          // A page may write to the business (the server then may answer
          // for another of the owner's businesses): check before each page.
          if (ctx.bizProfile.category !== category) ctx = await asOwner(category);
          await openPage(path, ctx);
          const refused = expectHonestPage(`owner of ${category} at ${path}`);
          if (!refused.length && FIGURES[path]) expectShown(`owner of ${category} at ${path}`, FIGURES[path](answered));
          ctx = await asOwner(category);
        });
      }
    });
  }
});
