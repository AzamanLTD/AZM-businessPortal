import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FlatBuildingPlan from './FlatBuildingPlan';
import { buildingOf } from './stayTwinModel';

const rooms = [
  { id: 'a', roomNumber: '101', floor: 1, status: 'AVAILABLE' },
  { id: 'b', roomNumber: '102', floor: 1, status: 'WHO_KNOWS' },
  { id: 'c', roomNumber: '103', floor: 1, status: 'OCCUPIED' },
  { id: 'd', roomNumber: '201', floor: 2, status: 'MAINTENANCE' },
  { id: 'e', roomNumber: '202', floor: 2, status: 'DIRTY' },
];

function plan(props = {}) {
  const onSelect = vi.fn();
  render(<FlatBuildingPlan building={buildingOf(rooms)} selectedId={null} pendingOf={() => null} onSelect={onSelect} {...props} />);
  return { onSelect };
}

afterEach(cleanup);

describe('the flat building plan', () => {
  it('stacks the floors top first and puts each room on its floor', () => {
    plan();
    const floors = screen.getAllByRole('region');
    expect(floors.map((f) => f.getAttribute('aria-label'))).toEqual(['Floor 2', 'Floor 1']);
    expect(floors[1].querySelectorAll('button')).toHaveLength(3);
  });

  it('shows an unknown status as a dash and says it is unknown, never vacant', () => {
    plan();
    const b = screen.getByTestId('room-tile-b');
    expect(b.getAttribute('aria-label')).toBe('Room 102, status unknown');
    expect(b.getAttribute('data-known')).toBe('false');
    expect(b.textContent).toContain('—');
    expect(b.textContent).not.toMatch(/Vacant/);
    expect(screen.getByTestId('room-tile-a').getAttribute('aria-label')).toBe('Room 101, vacant');
    expect(screen.getByTestId('room-tile-d').getAttribute('aria-label')).toBe('Room 201, out of service');
  });

  it('says "updating…" and marks the room busy while the server has not confirmed a change', () => {
    plan({ pendingOf: (id) => (id === 'e' ? { requested: 'AVAILABLE' } : null) });
    const frame = screen.getByTestId('room-tile-e').closest('.az-twin');
    expect(frame.getAttribute('data-twin-state')).toBe('pending');
    expect(frame.textContent).toContain('updating…');
    expect(screen.getByTestId('room-tile-a').closest('.az-twin').getAttribute('data-twin-state')).toBe('confirmed');
  });

  it('shows a refused change as not saved', () => {
    plan({ pendingOf: (id) => (id === 'e' ? { status: 'rejected' } : null) });
    const frame = screen.getByTestId('room-tile-e').closest('.az-twin');
    expect(frame.getAttribute('data-twin-state')).toBe('rejected');
    expect(frame.textContent).toContain('not saved');
  });

  it('does not call a room confirmed when the server shows the old status', () => {
    plan({ pendingOf: (id) => (id === 'e' ? { requested: 'AVAILABLE' } : null) });
    // The room is still DIRTY in the list: the tile says so, and is not confirmed.
    expect(screen.getByTestId('room-tile-e').getAttribute('data-state')).toBe('dirty');
    expect(screen.getByTestId('room-tile-e').closest('.az-twin').getAttribute('data-twin-state')).not.toBe('confirmed');
  });

  it('selects a room on click, and marks the selected one', () => {
    const { onSelect } = plan({ selectedId: 'c' });
    fireEvent.click(screen.getByTestId('room-tile-a'));
    expect(onSelect).toHaveBeenCalledWith('a');
    expect(screen.getByTestId('room-tile-c').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('room-tile-a').getAttribute('aria-pressed')).toBe('false');
  });

  it('is reached with one Tab stop and moved around with the arrow keys', () => {
    plan();
    const stops = screen.getAllByRole('button').filter((b) => b.tabIndex === 0);
    expect(stops).toHaveLength(1);
    // The first room of the top floor holds the stop.
    expect(stops[0].getAttribute('data-room-id')).toBe('d');
    stops[0].focus();
    fireEvent.keyDown(stops[0], { key: 'ArrowRight' });
    expect(document.activeElement.getAttribute('data-room-id')).toBe('e');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement.getAttribute('data-room-id')).toBe('b');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' });
    expect(document.activeElement.getAttribute('data-room-id')).toBe('a');
    expect(screen.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1);
  });

  it('marks the chosen floor', () => {
    plan({ selectedFloor: '2' });
    expect(screen.getByTestId('flat-floor-2').style.border).toContain('var(--accent-edge)');
    expect(screen.getByTestId('flat-floor-1').style.border).not.toContain('var(--accent-edge)');
  });
});
