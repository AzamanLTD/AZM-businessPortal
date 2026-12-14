import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import React, { Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/pages/TodayHome', () => ({ default: () => <div data-testid="page-today">Today</div> }));
vi.mock('@/pages/Dashboard', () => ({ default: () => <div data-testid="page-classic">Classic</div> }));
import Home from '@/pages/Home';

const open = (path = '/') => render(
  <MemoryRouter initialEntries={[path]}><Suspense fallback={<div>loading</div>}><Home /></Suspense></MemoryRouter>,
);

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('the home route', () => {
  it('shows the new today page by default', async () => {
    open();
    expect(await screen.findByTestId('page-today')).toBeTruthy();
    expect(screen.queryByTestId('page-classic')).toBeNull();
  });

  it('keeps the classic dashboard reachable for rollback, and remembers the choice', async () => {
    open('/?home=classic');
    expect(await screen.findByTestId('page-classic')).toBeTruthy();
    cleanup();
    open('/');
    expect(await screen.findByTestId('page-classic')).toBeTruthy();
    cleanup();
    open('/?home=today');
    expect(await screen.findByTestId('page-today')).toBeTruthy();
  });
});
