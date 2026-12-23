// The editor's side of Studio draft reliability: a template or a magic layout
// is one save (layout and theme together), Ctrl+Z in a text field undoes the
// typing and not the draft, typing into one setting is one undo step, and a
// refused publish keeps the dialog open.
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveDraft: vi.fn(), changeTheme: vi.fn(), updateTile: vi.fn(), publish: vi.fn(), state: null,
  stub: (name) => ({ default: () => <div data-testid={name} /> }),
}));

vi.mock('@/hooks/useStorefront', () => ({ useStorefront: () => mocks.state }));
vi.mock('@/components/storefront/WidgetPalette', () => mocks.stub('palette'));
vi.mock('@/components/storefront/StorefrontCanvas', () => ({
  default: ({ onSelectTile }) => <button type="button" onClick={() => onSelectTile('tile_aaaa')}>select tile</button>,
}));
vi.mock('@/components/storefront/TileConfigPanel', () => ({
  default: ({ onUpdate }) => (
    <div>
      <input aria-label="Tile title" onChange={(e) => onUpdate({ title: e.target.value })} />
      <button type="button" onClick={() => onUpdate({ subtitle: 'Fresh' })}>edit subtitle</button>
    </div>
  ),
}));
vi.mock('@/components/storefront/ThemePicker', () => mocks.stub('themes'));
vi.mock('@/components/storefront/StorefrontPhonePreview', () => mocks.stub('preview'));
vi.mock('@/components/storefront/PublishConfirmModal', () => ({
  default: ({ onConfirm }) => <div data-testid="publish-modal"><button type="button" onClick={onConfirm}>Publish now</button></div>,
}));
vi.mock('@/components/storefront/VersionHistorySidebar', () => mocks.stub('history'));
vi.mock('@/components/storefront/KeyboardTileManager', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('@/components/storefront/MagicLayout', () => ({
  default: ({ onApply }) => (
    <div>
      <button type="button" onClick={() => onApply({ tiles: ['magic'] }, 'theme-magic')}>magic with theme</button>
      <button type="button" onClick={() => onApply({ tiles: ['magic'] }, null)}>magic without theme</button>
    </div>
  ),
}));
vi.mock('@/components/storefront/StorefrontHealthScore', () => mocks.stub('health'));
vi.mock('@/components/storefront/TemplateGallery', () => ({
  default: ({ onApply }) => <button type="button" onClick={() => onApply({ tiles: ['tpl'] }, 'theme-tpl')}>use template</button>,
}));
vi.mock('@/components/QrCodePanel', () => mocks.stub('qr'));

import StorefrontEditor from '@/pages/StorefrontEditor';
import { AuthContext } from '@/lib/AuthContext';

const draft = {
  id: 'draft-1', themeId: 'theme-1', updatedAt: '2026-12-01T10:00:00.000Z',
  layoutJson: { schemaVersion: 1, gridColumns: 4, tiles: [{ id: 'tile_aaaa', widgetType: 'hero_header', position: { row: 0, col: 0, rowSpan: 1, colSpan: 4 }, props: {} }] },
};

const renderEditor = () => render(
  <AuthContext.Provider value={{ bizProfile: { id: 'bp-1', category: 'RETAIL' }, isAdminView: false }}>
    <MemoryRouter><StorefrontEditor /></MemoryRouter>
  </AuthContext.Provider>,
);

beforeEach(() => {
  mocks.saveDraft.mockReset().mockResolvedValue(draft);
  mocks.changeTheme.mockReset();
  mocks.updateTile.mockReset();
  mocks.publish.mockReset();
  mocks.state = {
    draft, published: null, themes: [], widgets: [{ widgetType: 'hero_header' }], loading: false, saving: false, error: null,
    saveDraft: mocks.saveDraft, publish: mocks.publish, changeTheme: mocks.changeTheme, recordEvent: vi.fn(), addTile: vi.fn(),
    updateTile: mocks.updateTile, removeTile: vi.fn(), reorderTiles: vi.fn(), applyTemplate: vi.fn(),
    revertToVersion: vi.fn(), setError: vi.fn(),
  };
});

describe('a template or a magic layout is one save', () => {
  it('a template saves its layout and theme in one request, with no separate theme change', async () => {
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /Browse templates/ }));
    fireEvent.click(screen.getByText('use template'));
    await waitFor(() => expect(mocks.saveDraft).toHaveBeenCalledTimes(1));
    expect(mocks.saveDraft).toHaveBeenCalledWith({ tiles: ['tpl'] }, 'theme-tpl');
    expect(mocks.changeTheme).not.toHaveBeenCalled();
    expect(screen.queryByText('use template')).toBeNull();
  });

  it('a magic layout does the same, and keeps the current theme when it brings none', async () => {
    renderEditor();
    fireEvent.click(screen.getByText('magic with theme'));
    fireEvent.click(screen.getByText('magic without theme'));
    await waitFor(() => expect(mocks.saveDraft).toHaveBeenCalledTimes(2));
    expect(mocks.saveDraft).toHaveBeenNthCalledWith(1, { tiles: ['magic'] }, 'theme-magic');
    expect(mocks.saveDraft).toHaveBeenNthCalledWith(2, { tiles: ['magic'] }, 'theme-1');
    expect(mocks.changeTheme).not.toHaveBeenCalled();
    // Each is one step to undo.
    expect(screen.getByTitle('Undo (Ctrl+Z)')).not.toBeDisabled();
  });
});

describe('undo while typing', () => {
  it('Ctrl+Z in a text field is left to the field; outside one it undoes the draft', () => {
    renderEditor();
    fireEvent.click(screen.getByText('select tile'));
    const field = screen.getByLabelText('Tile title');
    fireEvent.change(field, { target: { value: 'Fresh bread' } });
    expect(mocks.updateTile).toHaveBeenCalledWith('tile_aaaa', { props: { title: 'Fresh bread' } });

    const inField = fireEvent.keyDown(field, { key: 'z', ctrlKey: true });
    expect(inField).toBe(true); // not prevented: the browser undoes the typing
    expect(mocks.saveDraft).not.toHaveBeenCalled();

    const outside = fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(outside).toBe(false);
    expect(mocks.saveDraft).toHaveBeenCalledWith(draft.layoutJson, 'theme-1');
  });

  it('typing into one setting is one undo step; another setting is a new step', () => {
    renderEditor();
    fireEvent.click(screen.getByText('select tile'));
    const field = screen.getByLabelText('Tile title');
    for (const value of ['F', 'Fr', 'Fre', 'Fres', 'Fresh']) fireEvent.change(field, { target: { value } });
    fireEvent.click(screen.getByText('edit subtitle'));
    expect(mocks.updateTile).toHaveBeenCalledTimes(6);

    const undo = screen.getByTitle('Undo (Ctrl+Z)');
    fireEvent.click(undo); // the subtitle step
    expect(undo).not.toBeDisabled();
    fireEvent.click(undo); // all of the typing
    expect(undo).toBeDisabled();
    expect(mocks.saveDraft).toHaveBeenCalledTimes(2);
  });
});

describe('publishing from the editor', () => {
  it('a refused publish keeps the dialog open, and nothing goes unhandled', async () => {
    mocks.publish.mockRejectedValue(new Error('Validation failed'));
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      renderEditor();
      fireEvent.click(screen.getByRole('button', { name: /^Publish$/ }));
      await act(async () => { fireEvent.click(screen.getByText('Publish now')); });
      expect(mocks.publish).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('publish-modal')).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('a publish the server confirms closes the dialog', async () => {
    mocks.publish.mockResolvedValue({ id: 'p1' });
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Publish$/ }));
    await act(async () => { fireEvent.click(screen.getByText('Publish now')); });
    await waitFor(() => expect(screen.queryByTestId('publish-modal')).toBeNull());
  });
});
