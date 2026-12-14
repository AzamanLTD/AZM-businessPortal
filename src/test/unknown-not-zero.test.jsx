// A figure the server did not send is drawn as a dash, never as 0. A real 0 the server
// sent stays 0. Each page is mounted against the stand-in servers (e2e/standin), with the
// one figure taken out of (or set to 0 in) the answer.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';

import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { blank, mountBlank, tileOf } from './blankFigures';
import { hotelStandIn } from '../../e2e/standin/hotel.js';
import { restaurantStandIn } from '../../e2e/standin/restaurant.js';
import { peopleStandIn } from '../../e2e/standin/people.js';
import { transitStandIn } from '../../e2e/standin/transit.js';
import { readOverview } from '@/lib/hotelModel';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));

const { barValue } = await import('@/pages/BusinessGroups');
const { deductionsOf } = await import('@/pages/employees/Payroll');
const { default: RetailOverview } = await import('@/components/commerce/RetailOverview');
const { default: ExperienceContentPreview } = await import('@/components/ExperienceContentPreview');
const { default: HotelFrontDesk } = await import('@/pages/HotelFrontDesk');
const { default: RestaurantKitchen } = await import('@/pages/RestaurantKitchen');
const { default: Employees } = await import('@/pages/employees/Employees');
const { default: TransitTrips } = await import('@/pages/TransitTrips');
const { default: AdminMarketplace } = await import('@/pages/AdminMarketplace');

afterEach(() => cleanup());

describe('business groups: a bar', () => {
  it('has no height for a figure the server did not send, and keeps a real 0', () => {
    expect(barValue(undefined, false, 12.5)).toBeNull();
    expect(barValue(null, false, 12.5)).toBeNull();
    expect(barValue('', true, 12.5)).toBeNull();
    expect(barValue(0, false, 12.5)).toBe(0);
    expect(barValue('0', true, 12.5)).toBe(0);
    expect(barValue(4, false, 12.5)).toBe(4);
  });
  it('converts money at the rate, and has no bar without a rate', () => {
    expect(barValue(10, true, 12.5)).toBe(125);
    expect(barValue(10, true, null)).toBeNull();
  });
});

describe('payroll: the money taken off', () => {
  it('is unknown when the server sent none of the three parts, and a real 0 stays 0', () => {
    expect(deductionsOf({})).toBeNull();
    expect(deductionsOf({ taxAmount: null, deductionAmount: undefined, ewaDeduction: '' })).toBeNull();
    expect(deductionsOf({ taxAmount: 0, deductionAmount: 0, ewaDeduction: 0 })).toBe(-0);
    expect(deductionsOf({ taxAmount: '5', deductionAmount: 2 })).toBe(-7);
  });
});

describe('retail low stock: on hand', () => {
  const query = (items) => ({ isPending: false, isError: false, data: { items } });
  const shown = (items) => {
    render(<RetailOverview lowStock={query(items)} catalogue={{ data: [] }} adminView={false} canEdit={false} />);
    return within(screen.getByTestId('retail-low-stock')).getAllByRole('row')[1];
  };
  it('shows a dash for a product whose stock the server did not send', () => {
    const row = shown([{ id: 'p1', name: 'Rice', sku: 'R-1', lowStockThreshold: 5 }]);
    expect(within(row).getAllByRole('cell')[2].textContent).toBe('—');
  });
  it('shows 0 for a product the server says has none', () => {
    const row = shown([{ id: 'p1', name: 'Rice', sku: 'R-1', stockQty: 0, lowStockThreshold: 5 }]);
    expect(within(row).getAllByRole('cell')[2].textContent).toBe('0');
  });
});

describe('experience preview: seats on a trip', () => {
  const seats = (trip) => {
    render(<ExperienceContentPreview category="TRANSIT" trips={[{ id: 't1', origin: 'Accra', destination: 'Kumasi', fareUsdc: 5, ...trip }]} />);
    return screen.getByText('Seats').parentElement.textContent;
  };
  it('is a dash when the server sent no seat count, and 0 when it sent 0', () => {
    expect(seats({})).toBe('Seats—');
    cleanup();
    expect(seats({ availableSeats: 0 })).toBe('Seats0');
  });
});

describe('hotel front desk', () => {
  const areas = (q, who) => { const h = hotelStandIn(q, who); return [...h.shadowed, ...h.routes]; };
  it('shows a dash for a count the server did not send, and the real counts beside it', async () => {
    mountBlank(HotelFrontDesk, {
      areas,
      shape: (routes) => blank(routes, 'GET', '/api/business-os/hotel/front-desk', (b) => { delete b.overview.arrivals; b.overview.departures = 0; return b; }),
    });
    await waitFor(() => expect(within(tileOf(screen, 'Arrivals')).getByText('—')).toBeTruthy());
    expect(within(tileOf(screen, 'Departures')).getByText('0')).toBeTruthy();
    expect(tileOf(screen, 'Arrivals').textContent).not.toMatch(/(^|\D)0(\D|$)/);
  });
  it('reads a missing count as null and a real 0 as 0', () => {
    const read = readOverview({ overview: { date: '2026-12-01', arrivals: 0, inHouse: '3' } });
    expect(read).toMatchObject({ arrivals: 0, inHouse: 3, departures: null, availableRooms: null });
  });
});

describe('restaurant kitchen: rush tickets', () => {
  const areas = (q, who) => restaurantStandIn(q, who).routes;
  const rush = (edit) => mountBlank(RestaurantKitchen, {
    areas,
    shape: (routes) => blank(routes, 'GET', '/api/business-os/restaurant/kds', (b) => { edit(b.board); return b; }),
  });
  it('is a dash when the board does not carry the count', async () => {
    rush((board) => { delete board.rushCount; });
    await waitFor(() => expect(tileOf(screen, 'Rush tickets')).toBeTruthy());
    await waitFor(() => expect(within(tileOf(screen, 'Rush tickets')).getByText('—')).toBeTruthy());
  });
  it('is 0 when the server counted none', async () => {
    rush((board) => { board.rushCount = 0; });
    await waitFor(() => expect(within(tileOf(screen, 'Rush tickets')).getByText('0')).toBeTruthy());
  });
});

describe('employees: shifts and hours worked', () => {
  const areas = (q, who) => peopleStandIn(q, who).routes;
  const list = (edit) => mountBlank(Employees, {
    areas,
    shape: (routes) => blank(routes, 'GET', '/api/business-os/employees', (b) => { b.employees = b.employees.slice(0, 1).map(edit); return b; }),
  });
  it('shows a dash for a figure the server did not send', async () => {
    list((e) => { delete e.totalShifts; delete e.totalHours; return e; });
    await waitFor(() => expect(document.body.textContent).toContain('— shifts · — h'));
  });
  it('shows 0 shifts and 0 hours when the server says so', async () => {
    list((e) => ({ ...e, totalShifts: 0, totalHours: 0 }));
    await waitFor(() => expect(document.body.textContent).toContain('0 shifts · 0 h'));
    expect(document.body.textContent).not.toContain('— shifts');
  });
});

describe('transit trips: seats taken', () => {
  const trips = (count) => ({
    verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: 'trips',
    answer: () => ({
      status: 200,
      body: { success: true, trips: [{ id: 'z1', routeName: 'Accra - Ho', origin: 'Accra', destination: 'Ho', departureAt: new Date(Date.now() + 3_600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '5', vehicle: null, availableSeats: 10, ...(count === undefined ? {} : { _count: count }) }] },
    }),
  });
  const areas = (count) => (q, who) => [trips(count), ...transitStandIn(q, who).routes];
  const seatsCell = async () => {
    const row = (await screen.findByText('Accra - Ho')).closest('tr');
    return within(row).getAllByRole('cell')[3].textContent;
  };
  it('shows a dash when the trip carries no seat count', async () => {
    mountBlank(TransitTrips, { areas: areas(undefined), route: '/transit' });
    expect(await seatsCell()).toBe('—');
  });
  it('shows 0 when the server counted no seats', async () => {
    mountBlank(TransitTrips, { areas: areas({ bookings: 0, seats: 0 }), route: '/transit' });
    expect(await seatsCell()).toBe('0');
  });
});

describe('admin marketplace: total registered', () => {
  const total = (adminBusinesses) => {
    const auth = { user: { id: 1, role: 'ADMIN' }, isAdmin: true, isAdminView: true, adminBusinesses, selectedBusinessId: null, selectBusiness: () => {}, adminContactsHidden: false };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthContext.Provider value={auth}><MemoryRouter><AdminMarketplace /></MemoryRouter></AuthContext.Provider>
      </QueryClientProvider>,
    );
    return tileOf(screen, 'Total registered').querySelector('.i-stat__value').textContent;
  };
  it('is a dash while the list of businesses has not arrived', () => {
    expect(total(undefined)).toBe('—');
  });
  it('is 0 when the server sent an empty list, and the count otherwise', () => {
    expect(total([])).toBe('0');
    cleanup();
    expect(total([{ id: 'b1', name: 'Abby', type: 'RESTAURANT' }])).toBe('1');
  });
});
