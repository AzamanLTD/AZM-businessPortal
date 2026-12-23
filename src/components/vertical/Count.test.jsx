import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import Count, { wholeCount } from './Count';

// The rolling digits are a custom element jsdom cannot run; a stand-in marks where it would be.
vi.mock('@number-flow/react', () => ({ default: ({ value }) => <number-flow-react>{value}</number-flow-react> }));

describe('a count', () => {
  it('knows a whole number from anything else', () => {
    expect(wholeCount('15')).toBe(15);
    expect(wholeCount('1,250')).toBe(1250);
    expect(wholeCount('4.6 of 5')).toBeNull();
    expect(wholeCount('—')).toBeNull();
    expect(wholeCount('None yet')).toBeNull();
    expect(wholeCount('GH₵ 12.00')).toBeNull();
    expect(wholeCount(-1)).toBeNull();
  });

  it('on Lite and Still, and for anything but a count, is the text as it is', () => {
    expect(render(<Count value="15" tier="still" />).container.textContent).toBe('15');
    expect(render(<Count value="15" tier="lite" />).container.textContent).toBe('15');
    expect(render(<Count value="—" tier="full" />).container.textContent).toBe('—');
    expect(render(<Count value="4.6 of 5" tier="full" />).container.textContent).toBe('4.6 of 5');
  });

  it('arrives as plain text, never counted up from 0, and rolls only when the server\'s number changes', async () => {
    const { container, rerender } = render(<Count value="3" tier="full" />);
    expect(container.textContent).toBe('3');
    expect(container.querySelector('number-flow-react')).toBeNull();
    rerender(<Count value="4" tier="full" />);
    await waitFor(() => expect(container.querySelector('number-flow-react')).not.toBeNull());
  });
});
