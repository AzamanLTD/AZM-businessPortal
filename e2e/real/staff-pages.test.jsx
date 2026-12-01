// e2e/real/staff-pages.test.jsx
// Staff, against the real server: those holding a right see the server's
// figures on its pages; those without it are refused by name, and no page
// draws a refused figure as 0.

import { describe, expect, it, vi } from 'vitest';
import { enabled, STAFF, WITHOUT } from './accounts.js';
import { FIGURES } from './pages.js';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast, ToastHost: () => null, useToast: () => toast, ToastProvider: ({ children }) => children }));

const { asStaff, openPage, expectHonestPage, expectShown, answered, pageText } = await import('./kit.jsx');

/** [person, pages they hold the right for, pages they do not]. */
const CASES = [
  [STAFF.frontDesk, ['/hotel-front-desk', '/checkin', '/hotel-housekeeping', '/hotel-rooms', '/reservations'], ['/orders', '/finance', '/employees', '/payroll']],
  [STAFF.manager, ['/employees', '/scheduling', '/time-off'], ['/payroll', '/finance', '/hotel-front-desk', '/orders']],
  [STAFF.kitchen, ['/restaurant-kitchen', '/orders', '/products', '/dine-in', '/pos', '/restaurant-inventory'], ['/finance', '/invoices', '/employees', '/reviews']],
  [STAFF.transitOps, ['/transit', '/transit-fleet', '/transit-manifests', '/transit-drivers', '/transit-cargo'], ['/orders', '/finance', '/employees']],
  [STAFF.money, ['/invoices', '/finance', '/finance/pnl', '/analytics', '/retail-inventory'], ['/orders', '/restaurant-kitchen', '/employees']],
  [WITHOUT.hotel, ['/scheduling', '/time-off'], ['/hotel-front-desk', '/checkin', '/reservations', '/finance', '/employees', '/settings/stays']],
  [WITHOUT.restaurant, ['/scheduling'], ['/restaurant-kitchen', '/pos', '/dine-in', '/orders', '/products', '/invoices']],
  [WITHOUT.transit, ['/scheduling'], ['/transit', '/transit-fleet', '/transit-manifests', '/orders']],
];

// The page for a right the person lacks: the route gate's refusal, or the
// page's own named refusal; never the page's figures as zeros.
const REFUSED = /No access to|is not open to you|not open to you|You do not have|needs the|Not open to you/i;

describe.skipIf(!enabled)('staff, with and without the rights a page needs', () => {
  for (const [person, allowed, refused] of CASES) {
    describe(person.key, () => {
      for (const path of allowed) {
        it(`holds the right for ${path}: the server's figures`, async () => {
          await openPage(path, await asStaff(person));
          const refusedFeeds = expectHonestPage(`${person.key} at ${path}`);
          if (!refusedFeeds.length && FIGURES[path]) expectShown(`${person.key} at ${path}`, FIGURES[path](answered));
          // The route gate (PermissionGate) lets them in.
          expect(pageText(), `${person.key} at ${path}`).not.toMatch(/No access to \//);
        });
      }
      for (const path of refused) {
        it(`does not hold the right for ${path}: a named refusal`, async () => {
          await openPage(path, await asStaff(person));
          expectHonestPage(`${person.key} at ${path}`);
          expect(pageText(), `${person.key} at ${path}`).toMatch(REFUSED);
        });
      }
    });
  }
});
