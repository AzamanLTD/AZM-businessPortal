import { render, fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import KeyboardTileManager from './KeyboardTileManager';

it('leaves Tab and nested controls alone and gives the canvas one arrow action', () => {
  const select = vi.fn(), remove = vi.fn(), nudge = vi.fn();
  render(<KeyboardTileManager tiles={[{ id: 'one' }, { id: 'two' }]} selectedTileId="one"
    onSelectTile={select} onRemoveTile={remove}>
    <div tabIndex={0} role="application" onKeyDown={nudge} />
    <input aria-label="Title" />
  </KeyboardTileManager>);
  const manager = screen.getByRole('group');
  manager.focus();
  expect(fireEvent.keyDown(manager, { key: 'Tab' })).toBe(true);
  expect(fireEvent.keyDown(manager, { key: 'Tab', shiftKey: true })).toBe(true);
  fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowDown' });
  expect(nudge).toHaveBeenCalledOnce();
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Backspace' });
  expect(remove).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  fireEvent.keyDown(manager, { key: 'ArrowDown' });
  expect(select).toHaveBeenCalledWith('two');
});
