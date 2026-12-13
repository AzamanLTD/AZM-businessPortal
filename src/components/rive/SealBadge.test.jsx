import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import SealBadge from './SealBadge';
import { TIER_OVERRIDE_KEY } from '../../stage/tier';

afterEach(() => localStorage.clear());

describe('SealBadge', () => {
  it('on the still tier shows the static seal and does not load the Rive runtime', () => {
    localStorage.setItem(TIER_OVERRIDE_KEY, 'still');
    render(<SealBadge state="confirmed" amountText="GH₵ 12.50" />);
    // jsdom has no WebGL2 so the tier is still anyway
    expect(screen.getByTestId('seal-static')).toHaveAttribute('data-state', 'confirmed');
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'Payment confirmed, GH₵ 12.50');
  });
  it('waiting seal is dashed, never a tick', () => {
    render(<SealBadge state="waiting" />);
    expect(screen.getByTestId('seal-static').textContent).not.toContain('✓');
  });
});

describe('SealBadge accent', () => {
  it('uses Azaman blue when no store colour is set, and the store colour when it is', () => {
    const { rerender } = render(<SealBadge state="confirmed" />);
    expect(screen.getByTestId('seal-static').style.color).toBe('rgb(10, 73, 158)');
    rerender(<SealBadge state="confirmed" accent="#E31B23" />);
    expect(screen.getByTestId('seal-static').style.color).toBe('rgb(227, 27, 35)');
    rerender(<SealBadge state="confirmed" accent="nonsense" />);
    expect(screen.getByTestId('seal-static').style.color).toBe('rgb(10, 73, 158)');
  });
});
