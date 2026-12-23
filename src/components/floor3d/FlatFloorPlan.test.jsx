import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import FlatFloorPlan from './FlatFloorPlan';

const tables = [
  { id: 'a', label: 'Table A', currentTab: null },
  { id: 'b', label: 'Table B', currentTab: { status: 'WHO_KNOWS' } },
  { id: 'c', label: 'Table C', currentTab: { status: 'PAID' } },
];
const spotOf = (t, i) => ({ x: 40 + i * 140, y: 40, w: 100, h: 100, shape: 'rectangle', size: null, seats: 4, rotation: 0 });
const statusOf = (id) => ({ a: 'FREE', b: 'WHO_KNOWS', c: 'PAID' }[id]);

function plan(props = {}) {
  const onCommit = vi.fn();
  const onSelect = vi.fn();
  render(<FlatFloorPlan tables={tables} spotOf={spotOf} selectedId={null} statusOf={statusOf} pendingOf={() => null} onSelect={onSelect} onCommit={onCommit} {...props} />);
  return { onCommit, onSelect };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the flat floor plan', () => {
  it('shows an unknown status as a dash and says it is unknown, never free or paid', () => {
    plan();
    const b = screen.getByTestId('table-b');
    expect(b.getAttribute('aria-label')).toBe('Table B, status unknown');
    expect(b.getAttribute('data-known')).toBe('false');
    expect(b.textContent).toContain('—');
    expect(screen.getByTestId('table-a').getAttribute('aria-label')).toBe('Table A, Free');
    expect(screen.getByTestId('table-c').getAttribute('aria-label')).toBe('Table C, Paid');
  });

  it('shows a request the server has not confirmed as updating, and keeps the old state on the table', () => {
    plan({ pendingOf: (id) => (id === 'a' ? { requested: 'PAID' } : null) });
    const frame = screen.getByTestId('table-a').closest('.az-twin');
    expect(frame.getAttribute('data-twin-state')).toBe('pending');
    expect(frame.textContent).toContain('updating…');
    expect(screen.getByTestId('table-a').getAttribute('aria-label')).toBe('Table A, Free');
    expect(screen.getByTestId('table-c').closest('.az-twin').getAttribute('data-twin-state')).toBe('confirmed');
  });

  it('shows a refused change as not saved', () => {
    plan({ pendingOf: (id) => (id === 'c' ? { status: 'rejected' } : null) });
    expect(screen.getByTestId('table-c').closest('.az-twin').getAttribute('data-twin-state')).toBe('rejected');
  });

  it('is a pending table while the server has not reported its status', () => {
    plan({ statusOf: () => undefined });
    expect(screen.getByTestId('table-a').closest('.az-twin').getAttribute('data-twin-state')).toBe('pending');
  });

  it('does not move on the keyboard unless the floor is being arranged', () => {
    const { onCommit } = plan({ editing: false });
    fireEvent.keyDown(screen.getByTestId('table-a'), { key: 'ArrowRight' });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('moves one 10 cm step per arrow key, a metre with Shift, and saves once when you stop', () => {
    const { onCommit } = plan({ editing: true });
    const a = screen.getByTestId('table-a');
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    fireEvent.keyDown(a, { key: 'ArrowDown', shiftKey: true });
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/Table A: 120 cm across, 200 cm down/);
    act(() => { vi.advanceTimersByTime(900); });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0][0].id).toBe('a');
    expect(onCommit.mock.calls[0][1]).toMatchObject({ x: 48, y: 80, rotation: 0 });
  });

  it('turns 15 degrees with R (Shift+R the other way) and saves on Enter', () => {
    const { onCommit } = plan({ editing: true });
    const a = screen.getByTestId('table-a');
    fireEvent.keyDown(a, { key: 'r' });
    fireEvent.keyDown(a, { key: 'r' });
    fireEvent.keyDown(a, { key: 'R', shiftKey: true });
    expect(a.textContent).toContain('15°');
    fireEvent.keyDown(a, { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0][1]).toMatchObject({ x: 40, y: 40, rotation: 15 });
  });

  it('puts the table back on Escape and saves nothing', () => {
    const { onCommit } = plan({ editing: true });
    const a = screen.getByTestId('table-a');
    fireEvent.keyDown(a, { key: 'ArrowLeft' });
    fireEvent.keyDown(a, { key: 'Escape' });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(onCommit).not.toHaveBeenCalled();
    expect(a.closest('.flat-floor-slot').style.left).toBe('40px');
  });

  it('saves a keyboard move when focus leaves the table', () => {
    const { onCommit } = plan({ editing: true });
    const a = screen.getByTestId('table-a');
    fireEvent.keyDown(a, { key: 'ArrowUp' });
    fireEvent.blur(a);
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), expect.objectContaining({ y: 36 }));
  });

  it('opens the table in arrange mode and selects it on a click', () => {
    const onConfigure = vi.fn();
    const { onSelect } = plan({ editing: true, onConfigure });
    fireEvent.click(screen.getByTestId('table-c'));
    expect(onConfigure).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }), expect.objectContaining({ x: 320 }));
    expect(onSelect).toHaveBeenCalledWith('c');
  });
});
