import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import TwinList from './TwinList';
import TwinBoundary from './TwinBoundary';

const items = [
  { id: 'a', label: 'Table 1', spoken: 'Table 1, free', known: true },
  { id: 'b', label: 'Table 2', spoken: 'Table 2, status unknown', known: false },
];

describe('TwinList', () => {
  it('lists every item as a real button a keyboard and a screen reader can use', () => {
    const onSelect = vi.fn();
    render(<TwinList label="The floor" items={items} selectedId="a" onSelect={onSelect} />);
    const a = screen.getByRole('button', { name: 'Table 1, free', hidden: true });
    expect(a).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Table 2, status unknown', hidden: true }));
    expect(onSelect).toHaveBeenCalledWith('b');
    cleanup();
  });
  it('draws an unknown state as a dash, never as a value', () => {
    render(<TwinList label="The floor" items={items} />);
    expect(screen.getByText('Table 2 —')).toBeInTheDocument();
    expect(screen.getByText('Table 2 —').closest('button')).toHaveAttribute('data-known', 'false');
    cleanup();
  });
  it('renders nothing for nothing', () => {
    const { container } = render(<TwinList label="x" items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('TwinBoundary', () => {
  it('says so, with a way to retry, when the 3D view throws', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    let boom = true;
    function Bomb() { if (boom) throw new Error('no webgl'); return <div>scene</div>; }
    render(<TwinBoundary><Bomb /></TwinBoundary>);
    expect(screen.getByTestId('twin-failed')).toHaveTextContent('could not start');
    boom = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('scene')).toBeInTheDocument();
    quiet.mockRestore();
    cleanup();
  });
});
