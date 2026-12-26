// The home page's first card and its tiles: what each person is shown, and
// that nothing is ever shown as a number when it is not known.

import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';

import MoneyHero, { earnedChange, readMoney } from './MoneyHero';
import { CediRateProvider } from '@/lib/CediRate';
import ActionTiles, { HOME_TILES, tilesFor } from './ActionTiles';

const show = (props, rate = 10) => render(
  <MemoryRouter>
    <CediRateProvider rate={rate}>
    <MoneyHero
      view="figures"
      loading={false}
      failed={false}
      money={{ earned: 12450.5, earnedBefore: 10000, held: 320, heldOrders: 4 }}
      unpaidInvoices={2}
      actions={[{ to: '/pos', label: 'Take a payment' }, { to: '/finance', label: 'Money' }]}
      businessName="Chef Abby"
      {...props}
    />
    </CediRateProvider>
  </MemoryRouter>,
);

describe('earned against the 30 days before', () => {
  it('says how much more or less, and nothing when there is nothing to compare with', () => {
    expect(earnedChange(1245, 1000)).toEqual({ label: '+25% on the 30 days before', direction: 'up' });
    expect(earnedChange(900, 1000)).toEqual({ label: '−10% on the 30 days before', direction: 'down' });
    expect(earnedChange(1035, 1000)).toEqual({ label: '+3.5% on the 30 days before', direction: 'up' });
    expect(earnedChange(1000, 1000)).toEqual({ label: 'Level with the 30 days before', direction: 'flat' });
    // A first month has no "before": no percentage is invented.
    expect(earnedChange(500, 0)).toBeNull();
    expect(earnedChange(500, undefined)).toBeNull();
  });
});

describe('reading the figures', () => {
  it('takes them bare or wrapped', () => {
    expect(readMoney({ data: { revenue: 50, revenuePrevious: 40 } }, { data: { totalHeld: '12.5', escrowCount: 3 } }))
      .toEqual({ earned: 50, earnedBefore: 40, earnedGhs: null, earnedGhsBefore: null, held: 12.5, heldOrders: 3 });
    expect(readMoney({ revenue: 7 }, { totalHeld: 0, escrowCount: 0 }))
      .toEqual({ earned: 7, earnedBefore: 0, earnedGhs: null, earnedGhsBefore: null, held: 0, heldOrders: 0 });
  });

  it('reads the cedi entries apart, and the card adds them to the converted rest', () => {
    const money = readMoney({ data: { revenue: 10, revenuePrevious: 0, nativeGhs: { revenue: { current: '250.00', previous: '0.00' } } } }, null);
    expect(money).toMatchObject({ earned: 10, earnedGhs: 250, earnedGhsBefore: 0 });
    show({ money: { ...money, held: null } });
    // GH₵ 250.00 + 10 at 10 = ≈ GH₵ 350.00
    expect(screen.getByTestId('money-hero-earned').textContent).toBe('≈ GH₵ 350.00');
  });

  it('only cedi entries: exact, no ≈ and no note', () => {
    show({ money: { earned: 0, earnedBefore: 0, earnedGhs: 480, earnedGhsBefore: 0, held: null, heldOrders: 0 } }, null);
    expect(screen.getByTestId('money-hero-earned').textContent).toBe('GH₵ 480.00');
    expect(screen.queryByTestId('money-hero-cedis')).toBeNull();
  });

  it('with no rate, a figure that needs converting is a dash with "Rate unavailable", never 0 and never USDC', () => {
    show({}, null);
    expect(screen.getByTestId('money-hero-earned').textContent).toBe('—');
    expect(screen.getByTestId('money-hero-cedis').textContent).toMatch(/Rate unavailable/);
    expect(screen.getByTestId('money-hero-held').textContent).toContain('—');
    expect(screen.getByTestId('money-hero').textContent).not.toMatch(/USDC|\$|GH₵ 0\.00/);
  });

  it('held money that was never answered is unknown, not zero', () => {
    expect(readMoney({ revenue: 7 }, null)).toEqual({ earned: 7, earnedBefore: 0, earnedGhs: null, earnedGhsBefore: null, held: null, heldOrders: 0 });
    expect(readMoney(undefined, undefined)).toEqual({ earned: 0, earnedBefore: 0, earnedGhs: null, earnedGhsBefore: null, held: null, heldOrders: 0 });
  });
});

describe('the money card', () => {
  it('shows someone with the finance right the figures and their actions', () => {
    show();
    // The older USDC entries converted at the rate (10): ≈, and never the dollar figure.
    expect(screen.getByText('Earned in the last 30 days')).toBeInTheDocument();
    expect(screen.getByTestId('money-hero-earned').textContent).toBe('≈ GH₵ 124,505.00');
    expect(screen.getByTestId('money-hero-cedis').textContent).toMatch(/converted to cedis at the current rate/);
    expect(screen.getByTestId('money-hero-change').textContent).toContain('+25% on the 30 days before');
    const held = screen.getByTestId('money-hero-held');
    expect(held.textContent).toContain('≈ GH₵ 3,200.00');
    expect(screen.getByTestId('money-hero').textContent).not.toMatch(/USDC|\$/);
    expect(held.textContent).toContain('4 orders. Released as each is completed.');
    expect(screen.getByTestId('money-hero-invoices').textContent).toContain('2');
    expect(screen.getByRole('link', { name: /Take a payment/ })).toHaveAttribute('href', '/pos');
    expect(screen.getByRole('link', { name: /Money/ })).toHaveAttribute('href', '/finance');
  });

  it('is a box in the colour of money, not an ink slab, with the change beside the figure and which way it went', () => {
    show();
    const card = screen.getByTestId('money-hero');
    expect(card).toHaveClass('bd-box');
    expect(card).toHaveAttribute('data-tone', 'money');
    expect(card.className).not.toMatch(/i-ink/);
    expect(card.style.background).toBe('');
    const tag = screen.getByTestId('money-hero-change');
    expect(tag).toHaveAttribute('data-way', 'up');
    expect(tag.querySelector('svg')).not.toBeNull();
    expect(tag.textContent).toContain('+25% on the 30 days before');
    expect(screen.getByRole('link', { name: /Take a payment/ })).toHaveClass('td-act--first');
    expect(screen.getByRole('link', { name: /Money/ })).not.toHaveClass('td-act--first');
  });

  it('says a fall is a fall, and no change as nothing', () => {
    show({ money: { earned: 8000, earnedBefore: 10000, held: 0, heldOrders: 0 } });
    expect(screen.getByTestId('money-hero-change')).toHaveAttribute('data-way', 'down');
    expect(screen.getByTestId('money-hero-change').textContent).toContain('−20%');
  });

  it('says plainly that nothing is unpaid, and does not speak of held money when none is held', () => {
    show({ money: { earned: 80, earnedBefore: 0, held: 0, heldOrders: 0 }, unpaidInvoices: 0 });
    expect(screen.queryByTestId('money-hero-held')).toBeNull();
    expect(screen.getByTestId('money-hero').textContent).not.toMatch(/held/i);
    expect(screen.getByText('All paid, or none sent.')).toBeInTheDocument();
    expect(screen.queryByTestId('money-hero-change')).toBeNull();
  });

  it('draws no figure for what it has not heard: no "0 unpaid", no "$0.00 held"', () => {
    show({ money: { earned: 80, earnedBefore: 0, held: null, heldOrders: 0 }, unpaidInvoices: null });
    expect(screen.getByTestId('money-hero-earned').textContent).toContain('80');
    expect(screen.queryByTestId('money-hero-held')).toBeNull();
    expect(screen.queryByTestId('money-hero-invoices')).toBeNull();
    expect(screen.queryByText('All paid, or none sent.')).toBeNull();
    expect(screen.queryByText('Nothing waiting on an order.')).toBeNull();
  });

  it('shows no number while loading', () => {
    show({ loading: true });
    expect(screen.queryByTestId('money-hero-earned')).toBeNull();
    expect(screen.queryByTestId('money-hero-held')).toBeNull();
  });

  it('shows a sentence, not zeros, when the figures could not be loaded', () => {
    show({ failed: true });
    expect(screen.getByTestId('money-hero-failed').textContent).toContain('could not be loaded');
    expect(screen.queryByTestId('money-hero-earned')).toBeNull();
    expect(screen.queryByTestId('money-hero-held')).toBeNull();
    // The way to try again is still there.
    expect(screen.getByRole('link', { name: /Money/ })).toBeInTheDocument();
  });

  it('shows staff without the finance right no figures at all', () => {
    show({ view: 'staff', actions: [{ to: '/orders', label: 'Orders' }] });
    expect(screen.getByTestId('money-hero-staff')).toBeInTheDocument();
    expect(screen.getByText('Chef Abby')).toBeInTheDocument();
    expect(screen.queryByText('Earned in the last 30 days')).toBeNull();
    expect(screen.queryByTestId('money-hero-earned')).toBeNull();
    expect(screen.queryByTestId('money-hero-held')).toBeNull();
    expect(within(screen.getByTestId('money-hero')).getByRole('link', { name: /Orders/ })).toBeInTheDocument();
  });

  it('an answer without the held figure draws no held figure, not "nothing held"', () => {
    const money = readMoney({ revenue: 120, revenuePrevious: 100 }, { escrowCount: 2 });
    expect(money.held).toBeNull();
    expect(readMoney({ revenue: 1 }, { totalHeld: 0, escrowCount: 0 }).held).toBe(0);
  });
});

describe('the tiles', () => {
  const none = () => false;
  const only = (...held) => (keys) => [].concat(keys || []).some((k) => held.includes(k));

  it('gives the owner their business type first, then the general ones', () => {
    const tiles = tilesFor('RESTAURANT', none, true).map((t) => t.to);
    expect(tiles.slice(0, 3)).toEqual(['/dine-in', '/restaurant-kitchen', '/restaurant-tables']);
    expect(tiles).toHaveLength(6);
  });

  it('does not offer the till, which the server cannot complete a sale on', () => {
    for (const type of Object.keys(HOME_TILES)) {
      expect(tilesFor(type, () => true, true, undefined, 50).map((t) => t.to)).not.toContain('/pos');
    }
  });

  it('offers the counter for its own right, the one its page is gated on', () => {
    expect(tilesFor('RESTAURANT', only('restaurant.dinein.manage'), false).map((t) => t.to)).toEqual(['/dine-in']);
    // Managing orders does not open the counter page, so it does not show the tile.
    expect(tilesFor('RESTAURANT', only('orders.manage'), false).map((t) => t.to)).not.toContain('/dine-in');
  });

  it('gives staff only what they may open', () => {
    expect(tilesFor('RESTAURANT', only('restaurant.kitchen.view'), false).map((t) => t.to))
      .toEqual(['/restaurant-kitchen']);
    expect(tilesFor('HOTEL', only('hotel.front_desk.manage', 'reservations.manage'), false).map((t) => t.to))
      .toEqual(['/hotel-front-desk', '/reservations?new=true']);
    expect(tilesFor('RESTAURANT', none, false)).toEqual([]);
  });

  it('shows no tile whose page would answer "No access" (the page gate and the server)', () => {
    // A driver with the manifest rights: the check-in page is gated on reservations.manage,
    // and the server checks in for the business only with it.
    const driver = tilesFor('TRANSIT', only('transit.manifests.view', 'transit.manifests.manage'), false, undefined, 20).map((t) => t.to);
    expect(driver).toEqual(['/transit-manifests']);
    // A concierge with hotel.guests.view: the guest book is the counter's (restaurant.dinein.manage).
    const concierge = tilesFor('HOTEL', only('hotel.guests.view'), false, undefined, 20).map((t) => t.to);
    expect(concierge).not.toContain('/guests');
    // The trips list answers either trip right (the server's listMyTransitTrips), so
    // someone who may only manage trips is sent to it, and someone with neither is not.
    expect(tilesFor('TRANSIT', only('transit.trips.manage'), false, undefined, 20).map((t) => t.to)).toContain('/transit');
    expect(tilesFor('TRANSIT', only('transit.fleet.view'), false, undefined, 20).map((t) => t.to)).not.toContain('/transit');
    // Every tile shown to anyone with every right passes its page's gate.
    // The guest book is Eat's only: a hotel has no dining pages (a hotel with a restaurant is a second Eat business).
    expect(tilesFor('RESTAURANT', only('restaurant.dinein.manage'), false, undefined, 20).map((t) => t.to)).toContain('/dine-in');
    expect(tilesFor('HOTEL', only('restaurant.dinein.manage'), false, undefined, 20).map((t) => t.to)).toEqual([]);
  });

  it('keeps owner-only pages from staff whatever else they hold', () => {
    const everything = () => true;
    expect(tilesFor('SERVICES', everything, false, undefined, 20).map((t) => t.to)).not.toContain('/invoices');
    expect(tilesFor('SERVICES', none, true, undefined, 20).map((t) => t.to)).toContain('/invoices');
  });

  it('leaves out a page this business does not have', () => {
    const tiles = tilesFor('RESTAURANT', none, true, (path) => path !== '/restaurant-kitchen', 20).map((t) => t.to);
    expect(tiles).not.toContain('/restaurant-kitchen');
    expect(tiles).toContain('/dine-in');
  });

  it('an unknown business type still gets the general tiles', () => {
    expect(tilesFor('SOMETHING_NEW', none, true).length).toBeGreaterThan(0);
  });

  it('every tile names a right or is owner-only: none is open to everyone by accident', () => {
    for (const tile of Object.values(HOME_TILES).flat()) {
      expect(Boolean(tile.ownerOnly) || (Array.isArray(tile.perm) && tile.perm.length > 0), tile.to).toBe(true);
    }
  });

  it('renders each tile as a link, and nothing when there are none', () => {
    const { container, rerender } = render(
      <MemoryRouter><ActionTiles tiles={tilesFor('HOTEL', none, true)} /></MemoryRouter>,
    );
    expect(screen.getByTestId('home-tile-hotel-front-desk')).toHaveAttribute('href', '/hotel-front-desk');
    expect(screen.getByText('Arrivals, departures and keys')).toBeInTheDocument();
    rerender(<MemoryRouter><ActionTiles tiles={[]} /></MemoryRouter>);
    expect(container.querySelector('[data-testid="home-tiles"]')).toBeNull();
  });
});
