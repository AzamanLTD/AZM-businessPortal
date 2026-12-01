// e2e/real/admin-pages.test.jsx
// An admin looking in on each business (x-admin-business-id), against the
// real server, page by page, checked against the portal's own record of what
// the server answers an admin (src/lib/adminContract.js):
//   supported  → no request of the page is refused;
//   mixed      → only owner-only parts are refused, and the page says which;
//   owner-only → the page is refused by name and asks the server nothing.

import { describe, expect, it, vi } from 'vitest';
import { ADMIN, enabled, HOTEL, RESTAURANT, TRANSIT } from './accounts.js';
import { COMMON, OWN, FIGURES } from './pages.js';
import { adminContractFor } from '@/lib/adminContract';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast, ToastHost: () => null, useToast: () => toast, ToastProvider: ({ children }) => children }));

const { asAdmin, openPage, expectHonestPage, expectShown, answered, pageText, requests } = await import('./kit.jsx');

const BUSINESSES = [
  [RESTAURANT, [...COMMON, ...OWN[RESTAURANT]]],
  [HOTEL, ['/', ...OWN[HOTEL]]],
  [TRANSIT, ['/', ...OWN[TRANSIT]]],
];

describe.skipIf(!enabled || !ADMIN)('an admin looking in', () => {
  for (const [category, pages] of BUSINESSES) {
    describe(`on the ${category} business`, () => {
      for (const path of pages) {
        const contract = adminContractFor(path);
        it(`${path} (${contract.level})`, async () => {
          const ctx = await asAdmin(category);
          await openPage(path, ctx);
          const refused = expectHonestPage(`admin on ${category} at ${path}`);
          const text = pageText();
          if (contract.level === 'supported' || contract.level === 'mixed') {
            // The admin banner (components/AdminContextBanner.jsx) says whose business this is.
            const banner = document.querySelector('[data-testid="admin-context-banner"]')?.textContent || '';
            expect(banner, `admin at ${path}: the admin banner`).toMatch(/Admin view/);
            expect(banner, `admin at ${path}: the admin banner names the business`).toContain(ctx.bizProfile.businessName);
          }
          if (contract.level === 'supported') {
            expect(refused.map((r) => `${r.status} ${r.method} ${r.path}`), `admin at ${path} is marked supported`).toEqual([]);
            if (FIGURES[path]) expectShown(`admin on ${category} at ${path}`, FIGURES[path](answered));
          } else if (contract.level === 'mixed') {
            expect(text).toMatch(/Admin view limitation/);
          } else {
            expect(text).toMatch(/Not available in admin view|preview only|Not yet certified/);
            expect(requests().filter((r) => !/^\/api\/business-os\/employees\/me$/.test(r.path))).toEqual([]);
          }
        });
      }
    });
  }
});
