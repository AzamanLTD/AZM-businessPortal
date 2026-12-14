import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FlatShelfMap from './FlatShelfMap';
import { layoutAisles } from './shelfModel';

const base = { isActive: true, catalogSectionId: null };
const products = [
  { ...base, id: 'full', name: 'Rice 5kg', stockQty: 14, priceGhs: '120.50' },
  { ...base, id: 'low', name: 'Palm oil', stockQty: 3, priceGhs: '35.00' },
  { ...base, id: 'gone', name: 'Sugar', stockQty: 0, priceGhs: null },
  { ...base, id: 'blank', name: 'Salt', stockQty: null, priceGhs: undefined },
];
const { aisles } = layoutAisles(products, []);

afterEach(cleanup);
const show = (props = {}) => {
  const onSelect = vi.fn();
  render(<FlatShelfMap aisles={aisles} selectedId={null} onSelect={onSelect} {...props} />);
  return onSelect;
};

describe('the flat shelf map', () => {
  it('shows stock depth from the server figure: bars and the number', () => {
    show();
    expect(screen.getByTestId('bars-full').getAttribute('data-bars')).toBe('4');
    expect(screen.getByTestId('stock-full').textContent).toBe('14');
    expect(screen.getByTestId('bars-low').getAttribute('data-bars')).toBe('2');
  });

  it('shows a dash, no bars and no zero when stock is not tracked', () => {
    show();
    expect(screen.getByTestId('stock-blank').textContent).toBe('—');
    expect(screen.queryByTestId('bars-blank')).toBeNull();
    expect(screen.getByTestId('slot-blank').getAttribute('data-level')).toBe('unknown');
    expect(screen.getByTestId('slot-blank').textContent).not.toMatch(/\b0\b/);
  });

  it('marks low stock with an amber clip and sold out as a gap with its own clip', () => {
    show();
    expect(screen.getByTestId('clip-low').textContent).toBe('Low');
    expect(screen.getByTestId('clip-gone').textContent).toBe('Sold out');
    expect(screen.getByTestId('slot-gone').getAttribute('data-level')).toBe('empty');
    expect(screen.queryByTestId('clip-full')).toBeNull();
    expect(screen.queryByTestId('clip-blank')).toBeNull();
  });

  it('shows the cedi price from the server, or a dash, and never dollars', () => {
    show();
    expect(screen.getByTestId('slot-full').textContent).toContain('GH₵ 120.50');
    expect(screen.getByTestId('slot-gone').textContent).toContain('—');
    expect(screen.getByTestId('shelf-map').textContent).not.toMatch(/\$|USDC/);
  });

  it('opens the product when a slot is tapped, and says which one is chosen', () => {
    const onSelect = show({ selectedId: 'low' });
    fireEvent.click(screen.getByTestId('slot-full'));
    expect(onSelect).toHaveBeenCalledWith('full');
    expect(screen.getByTestId('slot-low').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('slot-full').getAttribute('aria-label')).toBe('Rice 5kg, 14 in stock');
  });

  it('carries the tier so motion is only on Full, and none of it in Still', () => {
    show({ tier: 'still' });
    expect(screen.getByTestId('shelf-map').getAttribute('data-tier')).toBe('still');
  });
});
