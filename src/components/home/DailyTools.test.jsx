// The Home shortcuts: each person is given the work they may do, the most
// pressing first, and never a link to a page that would refuse them.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DAILY_TOOLS, DailyTools, dailyToolsFor } from './DailyTools';
import { tilesFor } from './ActionTiles';
import { pageAvailable } from '@/lib/capabilities';
import { gateFor } from '@/lib/routeGates';

const all = () => true;
/** As usePermission: no key is open, and a list means any of its keys. */
const only = (...held) => (keys) => !keys || [keys].flat().some((key) => held.includes(key));
const labels = (...args) => dailyToolsFor(...args).map((tool) => tool.label);

afterEach(cleanup);

describe('the owner of each kind of business', () => {
  it.each([
    ['RESTAURANT', ['Counter and tabs', 'Takeaway till', 'Kitchen tickets', 'Table bookings', 'Customer orders', 'Business setup']],
    ['RETAIL', ['Open point of sale', 'Customer orders', 'Products and stock', 'Low stock and suppliers', 'Business setup']],
    ['HOTEL', ['Open front desk', 'Check in a guest', 'Room bookings', 'Housekeeping', 'Business setup']],
    ['TRANSIT', ['Ticket counter', 'Board passengers', 'Open trips', 'Parcels', 'Business setup']],
    ['FUEL', ['Fuel and prices', 'Station details and hours', 'Attendant shifts', 'Customer orders', 'Business setup']],
    ['GENERAL', ['Business setup']],
  ])('%s: the daily work first, setup last', (type, expected) => {
    expect(labels(type, all, { till: true, owner: true })).toEqual(expected);
  });

  it('is offered a till only once the server confirmed one, and never at a fuel station', () => {
    for (const type of ['RESTAURANT', 'RETAIL']) {
      expect(dailyToolsFor(type, all).map((tool) => tool.to)).not.toContain('/pos');
    }
    expect(dailyToolsFor('FUEL', all, { till: true }).map((tool) => tool.to)).not.toContain('/pos');
  });
});

describe('someone on the team', () => {
  it.each([
    ['a waiter', 'RESTAURANT', ['restaurant.dinein.manage', 'restaurant.kitchen.view', 'orders.view'], ['Counter and tabs', 'Kitchen tickets', 'Customer orders']],
    ['a cook', 'RESTAURANT', ['restaurant.kitchen.view', 'restaurant.kitchen.manage'], ['Kitchen tickets']],
    ['a stock clerk', 'RETAIL', ['retail.view'], ['Products and stock', 'Low stock and suppliers']],
    ['a receptionist', 'HOTEL', ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'], ['Open front desk', 'Check in a guest', 'Room bookings']],
    ['a housekeeper', 'HOTEL', ['hotel.rooms.view', 'hotel.housekeeping.manage'], ['Housekeeping']],
    ['a driver', 'TRANSIT', ['transit.trips.view', 'transit.manifests.view', 'transit.manifests.manage'], ['Board passengers', 'Open trips']],
    ['a ticket seller', 'TRANSIT', ['transit.counter.sell'], ['Ticket counter']],
    ['a station supervisor', 'FUEL', ['shifts.view', 'shifts.create'], ['Attendant shifts']],
    ['a pump attendant', 'FUEL', ['shifts.view'], []],
  ])('%s sees their own work and no owner setup', (_, type, rights, expected) => {
    expect(labels(type, only(...rights))).toEqual(expected);
  });

  it('is promised boarding only with the right to board', () => {
    expect(labels('TRANSIT', only('transit.trips.view', 'transit.manifests.view'))).toEqual(['Passenger lists', 'Open trips']);
  });

  it('is not sent to passenger lists without the right that lists the trips', () => {
    expect(labels('TRANSIT', only('transit.trips.manage', 'transit.manifests.view'))).toEqual(['Open trips']);
  });

  it('is not sent to a page whose own gate refuses them', () => {
    // retail.manage reads the products, but the stock page is retail.view's.
    expect(labels('RETAIL', only('retail.manage'))).toEqual(['Products and stock']);
  });
});

it('every shortcut is a page of that kind of business, behind a named right, listed once', () => {
  for (const [type, tools] of Object.entries(DAILY_TOOLS)) {
    expect(new Set(tools.map((tool) => tool.to)).size, type).toBe(tools.length);
    for (const { to } of tools) {
      expect(pageAvailable(type, to), `${type} ${to}`).toBe(true);
      expect(gateFor(to)?.permission, to).toBeTruthy();
      expect(gateFor(to).ownerOnly, to).toBeFalsy();
    }
  }
});

it('draws the first shortcut as the main button, and nothing when there are none', () => {
  const show = (shortcuts) => <MemoryRouter><DailyTools shortcuts={shortcuts} /></MemoryRouter>;
  const { container, rerender } = render(show(dailyToolsFor('HOTEL', all)));
  const links = screen.getAllByRole('link');
  expect(links[0]).toHaveAttribute('href', '/hotel-front-desk');
  expect(links.map((link) => link.classList.contains('i-btn--primary'))).toEqual([true, false, false, false]);
  rerender(show([]));
  expect(container).toBeEmptyDOMElement();
});

it('routes Ride boarding to the passenger manifest and never to guest check-in', () => {
  const shortcuts = dailyToolsFor('TRANSIT', all, { owner: true });
  expect(shortcuts.find(tool => tool.label === 'Board passengers')?.to).toBe('/transit-manifests');
  expect(tilesFor('TRANSIT', all, true).map(tile => tile.to)).not.toContain('/checkin');
});
