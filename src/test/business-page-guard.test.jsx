import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BusinessPageGuard } from '@/components/TypeGuardedRoute';
import { KINDS, PAGES, pageAvailable } from '@/lib/capabilities';

// A direct address of another kind's page says so in words and draws none of
// its tools; the platform's pages and the kind's own are drawn as always.

const mockAuth = vi.hoisted(() => ({ bizProfile: null }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => mockAuth }));

const CATEGORY = { RESTAURANT: 'FOOD_BEVERAGE', RETAIL: 'RETAIL', HOTEL: 'HOSPITALITY', TRANSIT: 'LOGISTICS', FUEL: 'FUEL', SERVICES: 'FREELANCE_SERVICES', GENERAL: 'OTHER' };

function show(route) {
  return render(
    <MemoryRouter>
      <BusinessPageGuard route={route}><div data-testid="the-page">page</div></BusinessPageGuard>
    </MemoryRouter>,
  );
}

describe('the page guard', () => {
  beforeEach(() => { mockAuth.bizProfile = null; });

  for (const kind of KINDS) {
    it(`${kind}: every page is drawn or refused exactly as the capability map says`, () => {
      mockAuth.bizProfile = { category: CATEGORY[kind] };
      for (const route of Object.keys(PAGES)) {
        const { unmount } = show(route);
        const drawn = Boolean(screen.queryByTestId('the-page'));
        expect(drawn, `${kind} at ${route}`).toBe(pageAvailable(kind, route));
        expect(Boolean(screen.queryByTestId('page-not-for-business')), `${kind} at ${route}`).toBe(!drawn);
        unmount();
      }
    });
  }

  it('a restaurant that types a hotel, shop or ride address gets a clear state, not that page', () => {
    mockAuth.bizProfile = { category: 'FOOD_BEVERAGE' };
    for (const route of ['/hotel-rooms', '/retail-inventory', '/transit', '/transit-cargo', '/settings/stays']) {
      const { unmount } = show(route);
      expect(screen.queryByTestId('the-page'), route).toBeNull();
      expect(screen.getByText('Not available for your business')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to Today' })).toHaveAttribute('href', '/');
      unmount();
    }
  });

  it('judges the address inside a page too', () => {
    mockAuth.bizProfile = { category: 'RETAIL' };
    show('/restaurant-kitchen/ticket-4');
    expect(screen.queryByTestId('the-page')).toBeNull();
  });

  it('draws the page while the business is not known yet', () => {
    show('/hotel-rooms');
    expect(screen.getByTestId('the-page')).toBeInTheDocument();
  });
});
