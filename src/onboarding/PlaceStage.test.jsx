import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/stage/useAzTier', () => ({ useAzTier: () => [window.__tier, vi.fn()] }));

const { default: PlaceStage } = await import('./PlaceStage');
const { default: PlaceScene3D } = await import('./PlaceScene3D');

describe('PlaceStage', () => {
  it('shows the flat 2D place on the Still tier (reduced motion, no WebGL2 or a chosen Still)', () => {
    window.__tier = 'still';
    render(<PlaceStage label="Kofi, as it looks so far" scene={{ vertical: 'RETAIL', name: 'Kofi', colour: '#1F2328', saved: {} }} />);
    expect(screen.getByTestId('stage-flat2d')).toHaveAttribute('data-reason', 'still');
    expect(screen.getByTestId('place-scene-2d')).toHaveAttribute('data-vertical', 'RETAIL');
  });

  it('has a 3D piece for every one of the five verticals and for the empty plot', () => {
    for (const v of ['', 'FOOD_BEVERAGE', 'RETAIL', 'HOSPITALITY', 'LOGISTICS', 'FUEL']) {
      expect(typeof PlaceScene3D).toBe('function');
      expect(() => PlaceScene3D({ vertical: v, colour: '#1F2328', saved: {} })).not.toThrow();
    }
  });
});
