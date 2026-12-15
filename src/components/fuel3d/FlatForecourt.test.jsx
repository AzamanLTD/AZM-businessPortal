import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FlatForecourt from './FlatForecourt';
import { forecourtOf, pumpsFrom, tanksFrom } from './fuelModel';

const NOW = new Date('2026-12-15T12:00:00Z').getTime();
const ago = (n) => new Date(NOW - n * 60000).toISOString();
const forecourt = () => forecourtOf({
  pumps: pumpsFrom({ pumps: [
    { pumpId: 'p1', number: 1, state: 'DISPENSING', attendant: { name: 'Kofi Mensah' } },
    { pumpId: 'p2', number: 2, state: 'IDLE' },
    { pumpId: 'p3', number: 3 },
  ] }),
  tanks: tanksFrom({ tanks: [
    { tankId: 't1', label: 'Tank 1', grade: 'Diesel', capacityL: 10000, lastDipL: 1500, lastDipAt: ago(14), reorderLevelL: 2000 },
    { tankId: 't2', label: 'Tank 2', grade: 'Petrol', capacityL: 10000 },
  ] }, NOW),
});
afterEach(cleanup);
const show = (props = {}) => {
  const onSelect = vi.fn();
  render(<FlatForecourt forecourt={forecourt()} onSelect={onSelect} {...props} />);
  return onSelect;
};

describe('the flat forecourt', () => {
  it('shows a pump with its state word and attendant', () => {
    show();
    const p = screen.getByTestId('fuel-pump-p1');
    expect(p).toHaveTextContent('Pump 1');
    expect(p).toHaveTextContent('Pumping');
    expect(p).toHaveTextContent('KM');
  });
  it('shows a pump with no state as not known, dashed, never idle', () => {
    show();
    const p = screen.getByTestId('fuel-pump-p3');
    expect(p.getAttribute('data-tone')).toBe('unknown');
    expect(p).toHaveTextContent('State not known');
    expect(p).not.toHaveTextContent('Idle');
  });
  it('shows a tank level in litres with when it was read, and a low tank as low', () => {
    show();
    expect(screen.getByTestId('fuel-level-t1').textContent).toMatch(/^1[,.\s]?500 L$/);
    const t = screen.getByTestId('fuel-tank-t1');
    expect(t).toHaveTextContent('dip 14 min ago');
    expect(t).toHaveTextContent('low');
    expect(t.getAttribute('data-low')).toBe('true');
  });
  it('shows a tank with no reading as a dash with no gauge fill, never 0 L or empty', () => {
    show();
    const t = screen.getByTestId('fuel-tank-t2');
    expect(t.getAttribute('data-known')).toBe('false');
    expect(screen.getByTestId('fuel-level-t2').textContent).toBe('—');
    expect(t).toHaveTextContent('no reading');
    expect(t.querySelector('.fuel-gauge i')).toBeNull();
    expect(t).not.toHaveTextContent(/\b0 L\b|empty/i);
  });
  it('selects with a click and marks the selected one', () => {
    const onSelect = show({ selectedId: 'p2' });
    expect(screen.getByTestId('fuel-pump-p2').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('fuel-tank-t1'));
    expect(onSelect).toHaveBeenCalledWith('t1');
  });
});
