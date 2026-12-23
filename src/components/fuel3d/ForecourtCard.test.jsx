import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { pumpsFrom, tanksFrom } from './fuelModel';

const NOW = new Date('2026-12-15T12:00:00Z').getTime();
const feedReady = (over = {}) => ({
  status: 'ready',
  pumps: pumpsFrom({ pumps: [{ pumpId: 'p1', number: 1, state: 'IDLE' }, { pumpId: 'p2', number: 2, state: 'DISPENSING' }, { pumpId: 'p3', number: 3 }] }),
  tanks: tanksFrom({ tanks: [{ tankId: 't1', label: 'Tank 1', capacityL: 100, lastDipL: 10, lastDipAt: new Date(NOW - 60000).toISOString(), reorderLevelL: 20 }, { tankId: 't2', label: 'Tank 2', capacityL: 100 }] }, NOW),
  ...over,
});

async function load({ enabled = true, blocker = null, tier = 'full' } = {}) {
  vi.resetModules();
  vi.doMock('./fuelSupport', async (orig) => ({ ...(await orig()), FUEL_3D_ENABLED: enabled }));
  vi.doMock('@/stage/useTwinGate', () => ({ useTwinGate: () => ({ tier, blocker }) }));
  vi.doMock('./FuelTwin', () => ({ default: ({ forecourt }) => <div data-testid="fuel-twin-stub">{forecourt.tanks.length} tanks in 3D</div> }));
  return (await import('./ForecourtCard')).default;
}

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.doUnmock('./fuelSupport'); vi.doUnmock('@/stage/useTwinGate'); vi.doUnmock('./FuelTwin'); });

describe('the Forecourt card', () => {
  it('shows nothing while the build switch is off', async () => {
    const Card = await load({ enabled: false });
    const { container } = render(<Card feed={feedReady()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says honestly that pumps and tanks are not reported when the server has none, and offers no 3D', async () => {
    const Card = await load();
    render(<Card />);
    expect(screen.getByTestId('forecourt-not-served')).toHaveTextContent('not reported to Azaman yet');
    expect(screen.queryByRole('button', { name: '3D' })).toBeNull();
    expect(screen.queryByTestId('fuel-board')).toBeNull();
    expect(screen.queryByTestId('fuel-twin-stub')).toBeNull();
  });

  it('shows a failure as a failure, not as an empty station', async () => {
    const Card = await load();
    const retry = vi.fn();
    render(<Card feed={{ status: 'failed', retry }} />);
    expect(screen.getByText('The forecourt could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText(/No pumps or tanks set up yet/)).toBeNull();
  });

  it('says a station with no pumps and no tanks has none set up', async () => {
    const Card = await load();
    render(<Card feed={feedReady({ pumps: [], tanks: [] })} />);
    expect(screen.getByText('No pumps or tanks set up yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '3D' })).toBeNull();
  });

  it('shows the flat forecourt by default with honest counts', async () => {
    const Card = await load();
    render(<Card feed={feedReady()} />);
    expect(screen.getByTestId('fuel-board')).toBeInTheDocument();
    const counts = screen.getByTestId('forecourt-counts');
    expect(counts).toHaveTextContent('1 of 3 pumps in use');
    expect(counts).toHaveTextContent('1 with a state not known');
    expect(within(counts).getByText('1 low tank')).toBeInTheDocument();
    expect(counts).toHaveTextContent('1 with no reading');
  });

  it('says which read could not be made and still draws the other', async () => {
    const Card = await load();
    render(<Card feed={feedReady({ pumps: null })} />);
    expect(screen.getByTestId('forecourt-partial')).toHaveTextContent('The pumps could not be read');
    expect(screen.getByTestId('fuel-tanks')).toBeInTheDocument();
    expect(screen.getByTestId('forecourt-counts')).not.toHaveTextContent('pumps in use');
  });

  it('does not call a station empty when one of its reads could not be made', async () => {
    const Card = await load();
    render(<Card feed={feedReady({ pumps: null, tanks: [] })} />);
    expect(screen.getByTestId('forecourt-partial')).toHaveTextContent('The pumps could not be read');
    expect(screen.queryByText('No pumps or tanks set up yet')).toBeNull();
  });

  it('opens in 3D only for a person who chose 3D, and remembers it', async () => {
    const Card = await load();
    render(<Card feed={feedReady()} />);
    fireEvent.click(screen.getByRole('button', { name: '3D' }));
    await waitFor(() => expect(screen.getByTestId('fuel-twin-stub')).toBeInTheDocument());
    expect(window.localStorage.getItem('azaman.fuel-view.anon')).toBe('3d');
  });

  it('stays flat where 3D cannot run, even when 3D was saved, and says why', async () => {
    window.localStorage.setItem('azaman.fuel-view.anon', '3d');
    const Card = await load({ blocker: 'no-webgl', tier: 'still' });
    render(<Card feed={feedReady()} />);
    expect(screen.getByTestId('fuel-board')).toBeInTheDocument();
    expect(screen.queryByTestId('fuel-twin-stub')).toBeNull();
    const three = screen.getByRole('button', { name: '3D' });
    expect(three).toBeDisabled();
    expect(three).toHaveAttribute('title', 'This browser cannot draw the 3D view.');
  });
});
