import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const NOW = new Date('2026-12-15T10:00:00').getTime();
const trip = (id, extra = {}) => ({
  id, routeName: 'Express', origin: 'Accra', destination: 'Kumasi', departureAt: '2026-12-15T14:00:00',
  status: 'SCHEDULED', vehicle: { licensePlate: `GR-${id}`, capacity: 40 }, _count: { seats: 10 }, ...extra,
});

// The switch and the gate are module constants and hooks: load the component fresh with each set.
async function load({ enabled = true, blocker = null, tier = 'full' } = {}) {
  vi.resetModules();
  vi.doMock('./rideSupport', async (orig) => ({ ...(await orig()), RIDE_3D_ENABLED: enabled }));
  vi.doMock('@/stage/useTwinGate', () => ({ useTwinGate: () => ({ tier, blocker }) }));
  vi.doMock('./RideTwin', () => ({ default: ({ board }) => <div data-testid="ride-twin-stub">{board.shown} vehicles in 3D</div> }));
  return (await import('./RideRouteBoard')).default;
}

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.doUnmock('./rideSupport'); vi.doUnmock('@/stage/useTwinGate'); vi.doUnmock('./RideTwin'); });

describe('the route board on the Trips page', () => {
  it('shows nothing at all while the build switch is off', async () => {
    const Board = await load({ enabled: false });
    const { container } = render(<Board trips={[trip('a')]} now={NOW} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the flat board by default, with a 2D/3D choice', async () => {
    const Board = await load();
    render(<Board trips={[trip('a')]} now={NOW} />);
    expect(screen.getByTestId('ride-board')).toBeInTheDocument();
    expect(screen.queryByTestId('ride-twin-stub')).toBeNull();
    expect(screen.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says plainly when there is nothing on the board, and does not draw an empty map', async () => {
    const Board = await load();
    render(<Board trips={[]} now={NOW} />);
    expect(screen.getByText('No vehicles at a stop or on the road')).toBeInTheDocument();
    expect(screen.queryByTestId('ride-board')).toBeNull();
  });

  it('shows a loading panel, not an empty board, when the trips are not readable', async () => {
    const Board = await load();
    render(<Board trips={null} now={NOW} />);
    expect(screen.queryByText('No vehicles at a stop or on the road')).toBeNull();
  });

  it('opens in 3D only for a person who chose 3D, and remembers it per person', async () => {
    const Board = await load();
    render(<Board trips={[trip('a')]} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: '3D' }));
    await waitFor(() => expect(screen.getByTestId('ride-twin-stub')).toBeInTheDocument());
    expect(window.localStorage.getItem('azaman.ride-view.anon')).toBe('3d');
    cleanup();
    render(<Board trips={[trip('a')]} now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('ride-twin-stub')).toBeInTheDocument());
  });

  it('stays on the flat board when the device cannot run 3D, even if 3D was saved, and says why', async () => {
    window.localStorage.setItem('azaman.ride-view.anon', '3d');
    const Board = await load({ blocker: 'reduced-motion', tier: 'still' });
    render(<Board trips={[trip('a')]} now={NOW} />);
    expect(screen.getByTestId('ride-board')).toBeInTheDocument();
    expect(screen.queryByTestId('ride-twin-stub')).toBeNull();
    const three = screen.getByRole('button', { name: '3D' });
    expect(three).toBeDisabled();
    expect(three).toHaveAttribute('title', 'The 3D view is off because this device asks for reduced motion.');
  });

  it('counts a vehicle on the road as position not shared, and opens its trip with dashes', async () => {
    const Board = await load();
    render(<Board trips={[trip('a', { status: 'DEPARTED', _count: undefined })]} now={NOW} />);
    expect(screen.getByTestId('ride-counts')).toHaveTextContent('1 on the road, position not shared');
    fireEvent.click(screen.getByTestId('ride-chip-a'));
    const detail = screen.getByTestId('ride-detail');
    expect(detail).toHaveTextContent('Position—');
    expect(detail).toHaveTextContent('Seats taken— / 40');
    expect(screen.getByText(/does not receive where this vehicle is/)).toBeInTheDocument();
  });

  it('says when the server sent a full list or the board left trips out', async () => {
    const Board = await load();
    render(<Board trips={[trip('a')]} capped now={NOW} />);
    expect(screen.getByTestId('ride-board-partial')).toHaveTextContent('first 100 trips');
  });
});
