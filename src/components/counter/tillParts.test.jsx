// The till's shared parts: how much room it has, and one item's card.

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { roomFor } from './useRoom';
import ItemTile, { initials, productPhoto } from './ItemTile';
import TicketLine from './TicketLine';

describe('room on the sheet', () => {
  it('is narrow on a phone, mid beside the ticket, wide with a rail; mid when it cannot be measured', () => {
    expect(roomFor(390)).toBe('narrow');
    expect(roomFor(640)).toBe('mid');
    expect(roomFor(1050)).toBe('wide');
    expect(roomFor(0)).toBe('mid');
    expect(roomFor(undefined)).toBe('mid');
  });
});

describe('an item\'s picture', () => {
  it('is the Photo Studio cut-out first, then the first photo, never an unsafe address', () => {
    expect(productPhoto({ media: { cutoutUrl: 'https://res.cloudinary.com/x/cut.png' }, imageUrls: ['https://res.cloudinary.com/x/a.jpg'] }))
      .toEqual({ src: 'https://res.cloudinary.com/x/cut.png', cutout: true });
    expect(productPhoto({ media: null, imageUrls: ['https://res.cloudinary.com/x/a.jpg'] })).toEqual({ src: 'https://res.cloudinary.com/x/a.jpg', cutout: false });
    expect(productPhoto({ imageUrls: ['javascript:alert(1)'] })).toBeNull();
    // The till once read `imageUrl`, which the server never sends.
    expect(productPhoto({ imageUrl: 'https://res.cloudinary.com/x/a.jpg' })).toBeNull();
    expect(initials('Jollof rice with chicken')).toBe('JR');
    expect(initials('Bofrot (3 pieces)')).toBe('B3');
    expect(initials('')).toBe('·');
  });
});

describe('an item\'s card', () => {
  const product = { id: 'p1', name: 'Kelewele', imageUrls: [] };

  it('is one button that adds one, and a second that takes one away once there is one', () => {
    const onAdd = vi.fn(); const onLess = vi.fn();
    const { rerender } = render(<ItemTile product={product} price="GH₵ 25.50" quantity={0} why={null} onAdd={onAdd} onLess={onLess} />);
    expect(screen.queryByRole('button', { name: 'One fewer Kelewele' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Kelewele' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    rerender(<ItemTile product={product} price="GH₵ 25.50" quantity={2} why={null} onAdd={onAdd} onLess={onLess} />);
    expect(screen.getByLabelText('2 on this round')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'One fewer Kelewele' }));
    expect(onLess).toHaveBeenCalledTimes(1);
  });

  it('its corner is a plus until there is one, then a cross that takes every one of it off', () => {
    const onNone = vi.fn();
    const { rerender } = render(<ItemTile product={product} price="x" quantity={0} why={null} onAdd={() => {}} onLess={() => {}} onNone={onNone} />);
    expect(screen.queryByRole('button', { name: 'Take Kelewele off' })).toBeNull();
    rerender(<ItemTile product={product} price="x" quantity={3} why={null} onAdd={() => {}} onLess={() => {}} onNone={onNone} />);
    fireEvent.click(screen.getByRole('button', { name: 'Take Kelewele off' }));
    expect(onNone).toHaveBeenCalledTimes(1);
  });

  it('cannot be added past the most a round may hold, or while locked', () => {
    const { rerender } = render(<ItemTile product={product} price="x" quantity={50} why={null} onAdd={() => {}} onLess={() => {}} />);
    expect(screen.getByRole('button', { name: 'Add Kelewele' })).toBeDisabled();
    rerender(<ItemTile product={product} price="x" quantity={0} why={null} locked onAdd={() => {}} onLess={() => {}} />);
    expect(screen.getByRole('button', { name: 'Add Kelewele' })).toBeDisabled();
  });

  it('an item that cannot be sold has no button, and says why', () => {
    render(<ItemTile product={product} testId="t" price="" quantity={0} why="No cedi price set" onAdd={() => {}} onLess={() => {}} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('t-why')).toHaveTextContent('No cedi price set');
  });
});

describe('a line of the order', () => {
  it('counts one up or down, and its cross takes the line off', () => {
    const onQuantity = vi.fn();
    render(<TicketLine name="Azonto tee" choices="M" quantity={2} most={2} amount="GH₵ 60.00" onQuantity={onQuantity} />);
    expect(screen.getByRole('button', { name: 'One more Azonto tee, M' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'One fewer Azonto tee, M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Take Azonto tee, M off' }));
    expect(onQuantity.mock.calls).toEqual([[1], [0]]);
  });
});
