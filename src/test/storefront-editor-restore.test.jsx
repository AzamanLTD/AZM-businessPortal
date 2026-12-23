// Restoring a published version from the editor: the draft it replaces is kept
// for this visit and can be put back, and nothing is published by restoring.
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveDraft: vi.fn(), revertToVersion: vi.fn(), publish: vi.fn(), state: null,
  stub: (name) => ({ default: () => <div data-testid={name} /> }),
}));

vi.mock('@/hooks/useStorefront', () => ({ useStorefront: () => mocks.state }));
vi.mock('@/components/storefront/WidgetPalette', () => mocks.stub('palette'));
vi.mock('@/components/storefront/StorefrontCanvas', () => mocks.stub('canvas'));
vi.mock('@/components/storefront/TileConfigPanel', () => mocks.stub('config'));
vi.mock('@/components/storefront/ThemePicker', () => mocks.stub('themes'));
vi.mock('@/components/storefront/StorefrontPhonePreview', () => mocks.stub('preview'));
vi.mock('@/components/storefront/PublishConfirmModal', () => mocks.stub('publish-modal'));
vi.mock('@/components/storefront/KeyboardTileManager', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('@/components/storefront/MagicLayout', () => mocks.stub('magic'));
vi.mock('@/components/storefront/StorefrontHealthScore', () => mocks.stub('health'));
vi.mock('@/components/storefront/TemplateGallery', () => mocks.stub('templates'));
vi.mock('@/components/QrCodePanel', () => mocks.stub('qr'));
vi.mock('@/components/storefront/VersionHistorySidebar', () => ({
  default: ({ onRevert, backup, onPutBack }) => (
    <div>
      <button type="button" onClick={() => onRevert('v1').catch(() => {})}>restore v1</button>
      {backup && <button type="button" onClick={() => onPutBack()}>put back</button>}
    </div>
  ),
}));

import StorefrontEditor from '@/pages/StorefrontEditor';
import { AuthContext } from '@/lib/AuthContext';

const draft = { id: 'd', themeId: 'theme-1', updatedAt: '2026-12-01T10:00:00.000Z', layoutJson: { tiles: [{ id: 'mine' }] } };

const renderEditor = () => render(
  <AuthContext.Provider value={{ bizProfile: { id: 'bp-1', category: 'RETAIL' }, isAdminView: false }}>
    <MemoryRouter><StorefrontEditor /></MemoryRouter>
  </AuthContext.Provider>,
);

beforeEach(() => {
  mocks.saveDraft.mockReset().mockResolvedValue(draft);
  mocks.revertToVersion.mockReset();
  mocks.publish.mockReset();
  mocks.state = {
    draft, published: null, themes: [], widgets: [], loading: false, saving: false, error: null,
    saveDraft: mocks.saveDraft, publish: mocks.publish, changeTheme: vi.fn(), recordEvent: vi.fn(), addTile: vi.fn(),
    updateTile: vi.fn(), removeTile: vi.fn(), reorderTiles: vi.fn(), applyTemplate: vi.fn(),
    revertToVersion: mocks.revertToVersion, setError: vi.fn(),
  };
});

describe('restoring a published version', () => {
  it('keeps the draft it replaces, offers it back, and never publishes', async () => {
    mocks.revertToVersion.mockResolvedValue();
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /Version history/ }));
    expect(screen.queryByText('put back')).toBeNull();
    fireEvent.click(screen.getByText('restore v1'));
    await screen.findByText('put back');
    expect(mocks.revertToVersion).toHaveBeenCalledWith('v1');
    fireEvent.click(screen.getByText('put back'));
    await waitFor(() => expect(mocks.saveDraft).toHaveBeenCalledWith(draft.layoutJson, 'theme-1'));
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('keeps nothing when the restore is refused', async () => {
    mocks.revertToVersion.mockRejectedValue(new Error('stale'));
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /Version history/ }));
    fireEvent.click(screen.getByText('restore v1'));
    await waitFor(() => expect(mocks.revertToVersion).toHaveBeenCalled());
    expect(screen.queryByText('put back')).toBeNull();
  });
});
