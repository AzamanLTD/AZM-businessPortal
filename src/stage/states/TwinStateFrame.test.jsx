import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import TwinStateFrame from './TwinStateFrame';

describe('TwinStateFrame', () => {
  it('shows updating while waiting for the server', () => {
    const { container } = render(<TwinStateFrame serverState="free" pending={{ requested: 'seated' }}>T4</TwinStateFrame>);
    expect(container.firstChild).toHaveAttribute('data-twin-state', 'pending');
    expect(screen.getByRole('status')).toHaveTextContent('updating…');
    expect(container.firstChild).not.toHaveAttribute('data-moving');
  });
  it('shows no label and no motion on first draw when confirmed', () => {
    const { container } = render(<TwinStateFrame serverState="seated">T4</TwinStateFrame>);
    expect(container.firstChild).toHaveAttribute('data-twin-state', 'confirmed');
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.firstChild).not.toHaveAttribute('data-moving');
  });
  it('springs when pending turns confirmed', () => {
    const { container, rerender } = render(<TwinStateFrame serverState="free" pending={{ requested: 'seated' }}>T4</TwinStateFrame>);
    rerender(<TwinStateFrame serverState="seated" pending={{ requested: 'seated' }}>T4</TwinStateFrame>);
    expect(container.firstChild).toHaveAttribute('data-twin-state', 'confirmed');
    expect(container.firstChild).toHaveAttribute('data-moving', 'confirmed');
  });
  it('shakes when rejected', () => {
    const { container, rerender } = render(<TwinStateFrame serverState="free" pending={{ requested: 'seated' }}>T4</TwinStateFrame>);
    rerender(<TwinStateFrame serverState="free" pending={{ requested: 'seated', status: 'rejected' }}>T4</TwinStateFrame>);
    expect(container.firstChild).toHaveAttribute('data-moving', 'rejected');
  });
});
