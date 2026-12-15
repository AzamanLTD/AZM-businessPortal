import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FlatRouteBoard from './FlatRouteBoard';
import { routeBoard } from './rideModel';

const NOW = new Date('2026-12-15T10:00:00').getTime();
const trip = (id, extra = {}) => ({
  id, routeName: 'Express', origin: 'Accra', destination: 'Kumasi', departureAt: '2026-12-15T14:00:00',
  status: 'SCHEDULED', vehicle: { licensePlate: `GR-${id}`, capacity: 40 }, _count: { seats: 10 }, ...extra,
});
afterEach(cleanup);
const show = (trips, props = {}) => {
  const onSelect = vi.fn();
  render(<FlatRouteBoard board={routeBoard(trips, NOW)} onSelect={onSelect} {...props} />);
  return onSelect;
};

describe('the flat route board', () => {
  it('shows seats from the server figures', () => {
    show([trip('a')]);
    expect(screen.getByTestId('ride-seats-a').textContent).toBe('10 / 40');
    expect(screen.getByText('Accra to Kumasi')).toBeInTheDocument();
  });
  it('shows a dash, never 0, for seats the server did not send', () => {
    show([trip('a', { _count: undefined, vehicle: { licensePlate: 'GR-a' } })]);
    expect(screen.getByTestId('ride-seats-a').textContent).toBe('— / —');
  });
  it('draws a vehicle on the road as a dashed chip with no position', () => {
    show([trip('a', { status: 'DEPARTED' })]);
    const chip = screen.getByTestId('ride-chip-a');
    expect(chip.getAttribute('data-known')).toBe('false');
    expect(chip.textContent).toContain('position —');
  });
  it('puts an arrival on the end side and a waiting vehicle on the start side', () => {
    show([trip('wait'), trip('done', { status: 'ARRIVED' })]);
    const start = document.querySelector('[data-side="start"]');
    const end = document.querySelector('[data-side="end"]');
    expect(start.querySelector('[data-testid="ride-chip-wait"]')).not.toBeNull();
    expect(end.querySelector('[data-testid="ride-chip-done"]')).not.toBeNull();
  });
  it('selects with a click and marks the selected chip', () => {
    const onSelect = show([trip('a')], { selectedId: 'a' });
    expect(screen.getByTestId('ride-chip-a').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('ride-chip-a'));
    expect(onSelect).toHaveBeenCalledWith('a');
  });
});
