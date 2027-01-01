// src/pages/StorefrontEditor.jsx
import { useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { getTypeConfig, getWidgetDefaults } from '@/lib/businessTypes';
import { useStorefront } from '@/hooks/useStorefront';
import { useUndoRedo } from '@/hooks/useUndoRedo';
import { Button, Card, Empty, Failed, Skel, Tag } from '@/components/instrument';
import WidgetPalette from '@/components/storefront/WidgetPalette';
import StorefrontCanvas from '@/components/storefront/StorefrontCanvas';
import TileConfigPanel from '@/components/storefront/TileConfigPanel';
import ThemePicker from '@/components/storefront/ThemePicker';
import StorefrontPhonePreview from '@/components/storefront/StorefrontPhonePreview';
import PublishConfirmModal from '@/components/storefront/PublishConfirmModal';
import BrandKitPanel from '@/components/storefront/BrandKitPanel';
import VersionHistorySidebar from '@/components/storefront/VersionHistorySidebar';
import KeyboardTileManager from '@/components/storefront/KeyboardTileManager';
import MagicLayout from '@/components/storefront/MagicLayout';
import StorefrontHealthScore from '@/components/storefront/StorefrontHealthScore';
import TemplateGallery from '@/components/storefront/TemplateGallery';
import QrCodePanel from '@/components/QrCodePanel';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, History, Save, Rocket, AlertCircle, X, Layout, LayoutTemplate, QrCode, ExternalLink, Undo2, Redo2, ChevronRight } from '@/components/icons';
import { usePaneActive } from '@/lib/paneActive';
import { openSafe } from '@/lib/safeUrl';

// Edits to the same tile fields closer together than this are one undo step.
const TYPING_RUN_MS = 1500;

// Ctrl+Z inside a text field undoes the typing, never the draft.
function isTypingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = (target.getAttribute?.('type') || 'text').toLowerCase();
  return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image'].includes(type);
}

export default function StorefrontEditor() {
  const { bizProfile, user } = useAuth();
  return <BusinessEditor key={JSON.stringify([user?.id, bizProfile?.id])} editorId={user?.id} bizProfile={bizProfile} />;
}

function BusinessEditor({ bizProfile, editorId }) {
  const inUse = usePaneActive();
  const businessId = bizProfile?.id;

  const {
    draft, published, themes, widgets, loading, saving, dirty, saved, error, failures = {}, revision, loadAll, loadCatalog,
    saveDraft, saveNow, publish, changeTheme, addTile, updateTile, removeTile, reorderTiles,
    applyTemplate, revertToVersion, setError, setAside, restoreMine, dropMine,
  } = useStorefront(businessId, editorId);

  const { pushSnapshot, undo, redo, canUndo, canRedo, clear: clearHistory } = useUndoRedo();

  const [selectedTileId, setSelectedTileId]       = useState(null);
  // Read below as showPublishModal; it was declared as showPublishDialog, so
  // the editor threw a ReferenceError as soon as it rendered.
  const [showPublishModal, setShowPublishModal]     = useState(false);
  const [showHistory, setShowHistory]               = useState(false);
  const navigate = useNavigate();
  const [showPreview, setShowPreview]               = useState(true);
  const [showTemplates, setShowTemplates]             = useState(false);
  const [showQR, setShowQR]                           = useState(false);
  const [showBrandKit, setShowBrandKit]               = useState(false);

  const selectedTile   = useMemo(() => draft?.layoutJson?.tiles?.find(t => t.id === selectedTileId) ?? null, [draft, selectedTileId]);
  const selectedWidget = useMemo(() => selectedTile ? widgets.find(w => w.widgetType === selectedTile.widgetType) : null, [selectedTile, widgets]);
  const theme          = useMemo(() => themes.find(t => t.id === draft?.themeId) ?? null, [draft?.themeId, themes]);
  const bizType        = useMemo(() => bizProfile ? getTypeConfig(bizProfile).type : 'GENERAL', [bizProfile]);

  // Wrapped mutations with undo/redo. Typing into one tile setting is one
  // step to undo, not one per keystroke: a run of edits to the same fields of
  // the same tile, each within TYPING_RUN_MS of the last, shares a snapshot.
  const typingRun = useRef(null);
  // The draft as last rendered: an upload that finishes late calls back into
  // an older render, whose draft must not become an undo step.
  const draftNow = useRef(draft);
  draftNow.current = draft;
  // Undo steps from before the server's draft took the screen would put an
  // older page over it. Before the page is painted: a section chosen the
  // moment the editor appears must not be let go of again.
  useLayoutEffect(() => {
    typingRun.current = null;
    clearHistory?.();
    setSelectedTileId(null);
  }, [loading, revision, clearHistory]);
  const snapshot = useCallback((runKey = null) => {
    if (!draftNow.current) return;
    const now = Date.now();
    const run = typingRun.current;
    const sameRun = runKey && run && run.key === runKey && now - run.at < TYPING_RUN_MS;
    typingRun.current = runKey ? { key: runKey, at: now } : null;
    if (!sameRun) pushSnapshot(draftNow.current);
  }, [pushSnapshot]);

  const handleAddTile = useCallback((widgetType, defaultProps = {}) => {
    snapshot();
    addTile(widgetType, defaultProps);
  }, [snapshot, addTile]);

  const handleUpdateTile = useCallback((tileId, patch) => {
    const onlyProps = patch && typeof patch === 'object' && Object.keys(patch).length === 1 && patch.props;
    snapshot(onlyProps ? `${tileId}:${Object.keys(patch.props).sort().join(',')}` : null);
    return updateTile(tileId, patch);
  }, [snapshot, updateTile]);

  const handleRemoveTile = useCallback((tileId) => {
    snapshot();
    removeTile(tileId);
  }, [snapshot, removeTile]);

  const handleReorderTiles = useCallback((newTiles) => {
    snapshot();
    reorderTiles(newTiles);
  }, [snapshot, reorderTiles]);

  const handleChangeTheme = useCallback((themeId) => {
    snapshot();
    changeTheme(themeId);
  }, [snapshot, changeTheme]);

  // A template or a magic layout brings a layout and a theme: they are one
  // save (one PUT with the draft's version). They used to be two (a theme
  // change saving the old layout, then the layout), sent side by side with
  // the same updatedAt, so the second was refused as a conflict.
  // Resolves whether the server took it; a refusal is told in the error banner.
  const replaceLayout = useCallback((layoutJson, themeId) => {
    snapshot();
    return saveDraft(layoutJson, themeId || draft?.themeId).then(() => true, () => false);
  }, [snapshot, saveDraft, draft?.themeId]);

  const handleApplyTemplate = useCallback((layoutJson, themeId) => {
    setShowTemplates(false);
    return replaceLayout(layoutJson, themeId);
  }, [replaceLayout]);

  // The version of mine that a newer draft replaced on screen: the newer one
  // stays one undo away.
  const handleRestoreMine = useCallback(() => {
    snapshot();
    restoreMine().catch(() => {});
  }, [snapshot, restoreMine]);

  // Restoring a published version replaces the draft on the server. The draft
  // as it was is kept for this visit (and on the undo stack), so it can be put back.
  const [draftBackup, setDraftBackup] = useState(null);
  const handleRevertVersion = useCallback(async (versionId) => {
    const before = draft ? { layoutJson: draft.layoutJson, themeId: draft.themeId } : null;
    await revertToVersion(versionId);
    if (draft) pushSnapshot(draft);
    setDraftBackup(before);
  }, [draft, revertToVersion, pushSnapshot]);
  const handlePutBack = useCallback(async () => {
    if (!draftBackup) return;
    snapshot();
    await saveDraft(draftBackup.layoutJson, draftBackup.themeId);
    setDraftBackup(null);
  }, [draftBackup, saveDraft, snapshot]);

  // Undo/redo restore a snapshot by saving it as the draft.
  const applySnapshot = useCallback((snapshot) => {
    if (!snapshot?.layoutJson) return;
    saveDraft(snapshot.layoutJson, snapshot.themeId ?? draft?.themeId).catch(() => {});
  }, [saveDraft, draft?.themeId]);
  const handleUndo = useCallback(() => { typingRun.current = null; if (draft) applySnapshot(undo(draft)); }, [draft, undo, applySnapshot]);
  const handleRedo = useCallback(() => { typingRun.current = null; if (draft) applySnapshot(redo(draft)); }, [draft, redo, applySnapshot]);

  // Keyboard shortcuts: Ctrl+Z (undo), Ctrl+Shift+Z / Ctrl+Y (redo). Declared
  // before the early returns below, so the hook order never changes when the
  // business profile arrives.
  useEffect(() => {
    const handler = (e) => {
      // In a text field Ctrl+Z belongs to the field: it undoes the typing,
      // not the whole draft (which would also save over what is being typed).
      if (isTypingTarget(e.target)) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (canUndo) handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        if (canRedo) handleRedo();
      }
    };
    // Folded on the desk, the editor hears no keys: undo pressed on another
    // page must not undo an edit here.
    if (!inUse) return undefined;
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [canUndo, canRedo, handleUndo, handleRedo, inUse]);

  if (!businessId) return (
    <Card>
      <Empty icon={Layout} title="No business profile found" body="Connect a business profile to start editing your storefront." />
    </Card>
  );

  // Still while it loads: blocks the size of the toolbar and the three panes.
  if (loading) return (
    <div className="i-card flex flex-col h-full overflow-hidden" role="status" aria-label="Loading storefront editor…">
      <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
        <Skel w={160} h={20} />
        <div className="ml-auto flex gap-2"><Skel w={96} h={32} /><Skel w={96} h={32} /></div>
      </div>
      <div className="flex flex-1 min-h-[420px]">
        <div className="hidden md:grid w-56 xl:w-64 flex-shrink-0 p-4 content-start gap-3" style={{ borderRight: '1px solid var(--line)' }}>
          <Skel h={56} /><Skel h={52} /><Skel h={52} /><Skel h={52} />
        </div>
        <div className="flex-1 p-4 md:p-6"><Skel h={320} /></div>
        <div className="hidden md:grid w-72 xl:w-80 flex-shrink-0 p-4 content-start gap-3" style={{ borderLeft: '1px solid var(--line)' }}>
          <Skel h={200} /><Skel h={120} />
        </div>
      </div>
    </div>
  );

  // The draft did not load: the editor is not shown, so nothing can be saved
  // over a storefront it never read (see useStorefront).
  if (failures.draft) return (
    <Card>
      <Failed
        testId="storefront-draft-failed"
        title="Your storefront could not be loaded"
        body={`${setAside ? 'Your unsaved changes are kept. ' : ''}Editing waits until it loads, so what you have saved is never written over. (${failures.draft})`}
        onRetry={loadAll}
      />
    </Card>
  );

  return (
    <div className="i-card flex flex-col h-full overflow-hidden">

      {/* ── Toolbar: the title and the two main actions, then the tools ── */}
      <div className="flex-shrink-0" style={{ borderBottom: '1px solid var(--line)' }}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4 pb-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h1 className="i-h3">Storefront editor</h1>
            {published && <Tag tone="go">Published</Tag>}
            <span role="status" className="i-small">{saving ? 'Saving\u2026' : dirty ? 'Unsaved changes' : saved ? 'Draft saved' : ''}</span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" icon={Save} onClick={() => (saveNow ? saveNow() : saveDraft(draft?.layoutJson, draft?.themeId)).catch(() => {})} disabled={saving}>
              Save draft
            </Button>
            <Button size="sm" variant="primary" icon={Rocket} onClick={() => setShowPublishModal(true)} disabled={saving}>
              Publish
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 px-3 pb-2">
          <Button size="sm" variant="ghost" iconOnly icon={Undo2} aria-label="Undo"
            onClick={() => { if (canUndo) handleUndo(); }}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)" />
          <Button size="sm" variant="ghost" iconOnly icon={Redo2} aria-label="Redo"
            onClick={() => { if (canRedo) handleRedo(); }}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)" />
          <span aria-hidden className="mx-1 self-stretch my-1.5" style={{ width: 1, background: 'var(--line)' }} />
          <Button size="sm" variant="ghost" icon={showPreview ? EyeOff : Eye} aria-pressed={showPreview}
            onClick={() => setShowPreview(p => !p)}>
            {showPreview ? 'Hide preview' : 'Show preview'}
          </Button>
          <Button size="sm" variant="ghost" icon={LayoutTemplate} onClick={() => setShowTemplates(true)}>Browse templates</Button>
          <Button size="sm" variant="ghost" onClick={() => setShowBrandKit(true)}>Brand kit</Button>
          <Button size="sm" variant="ghost" icon={History} aria-pressed={showHistory} onClick={() => setShowHistory(h => !h)}>Version history</Button>
          {published && (
            <Button size="sm" variant="ghost" icon={QrCode} aria-pressed={showQR} onClick={() => setShowQR(q => !q)}>
              {showQR ? 'Hide QR code' : 'Show QR code'}
            </Button>
          )}
          {published && (
            <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => {
              const url = `https://azaman.tech/storefront/${bizProfile?.id}`;
              navigator.clipboard.writeText(url);
              openSafe(url);
            }}>
              View live
            </Button>
          )}
          {/* How the store behaves in the app is set in Experience Studio.
              Studio V2 (a freeform page designer) is parked: it saved into
              the same layout slot, its saves never persisted, and the app
              has no renderer for its pages (decided 28 Nov). Visits are
              reached from the frame's side bar. */}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => navigate('/storefront/experience')}>
            Experience studio<ChevronRight size={16} strokeWidth={1.75} />
          </Button>
        </div>
      </div>

      {/* ── QR Code Panel ── */}
      {showQR && published && (
        <div className="px-4 pt-4">
          <QrCodePanel
            label={`${bizProfile?.businessName || 'Storefront'} — live preview`}
            url={`${window.location.origin}/api/storefront/${bizProfile?.id}/render`}
          />
        </div>
      )}

      {/* ── Error Banner ── */}
      {error && (
        <div className="px-4 pt-4">
          <div className="i-banner i-banner--stop" role="alert">
            <AlertCircle size={18} strokeWidth={1.75} />
            <div className="i-banner__body">{error}</div>
            <Button size="xs" variant="ghost" iconOnly icon={X} aria-label="Dismiss" onClick={() => setError(null)} />
          </div>
        </div>
      )}

      {/* ── A version of this person's that a newer draft replaced ── */}
      {setAside && (
        <div className="px-4 pt-4">
          <div className="i-banner i-banner--hold" role="status" data-testid="storefront-set-aside">
            <AlertCircle size={18} strokeWidth={1.75} />
            <div className="i-banner__body">
              You are looking at the draft as it is saved now. A version of yours that was not saved is kept until this window is closed.
              <div className="flex flex-wrap gap-2" style={{ marginTop: 8 }}>
                <Button size="sm" onClick={handleRestoreMine} disabled={saving}>Use my version</Button>
                <Button size="sm" variant="ghost" onClick={dropMine}>Discard my version</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Main Layout: three panes side by side; on a phone, one under another ── */}
      <div className="flex flex-col md:flex-row flex-1 min-h-0 overflow-y-auto md:overflow-hidden">

        {/* Left: Widget Palette */}
        <div className="w-full md:w-56 xl:w-64 flex-shrink-0 md:overflow-y-auto border-b md:border-b-0 md:border-r border-[color:var(--line)]">
          <div className="p-4" style={{ borderBottom: '1px solid var(--line)' }}>
            <MagicLayout businessType={bizType} widgets={widgets} themes={themes} draft={draft} onApply={replaceLayout} disabled={loading} />
          </div>
          <WidgetPalette widgets={widgets} businessType={bizType} failed={failures.widgets || null} onRetry={loadCatalog} onAdd={(widgetType, defaultProps) => {
              const typeDefaults = getWidgetDefaults(widgetType, bizType);
              handleAddTile(widgetType, { ...defaultProps, ...typeDefaults });
            }} />
        </div>

        {/* Center: Canvas */}
        <div className="md:flex-1 min-w-0 md:overflow-y-auto p-4 md:p-6">
          <KeyboardTileManager
            tiles={draft?.layoutJson?.tiles || []}
            selectedTileId={selectedTileId}
            onSelectTile={setSelectedTileId}
            onUpdateTile={handleUpdateTile}
            onRemoveTile={handleRemoveTile}
            onReorderTiles={handleReorderTiles}
            onOpenConfig={() => {}}
          >
            <StorefrontCanvas
              draft={draft}
              theme={theme}
              selectedTileId={selectedTileId}
              onSelectTile={setSelectedTileId}
              onUpdateTile={handleUpdateTile}
              onRemoveTile={handleRemoveTile}
              onReorderTiles={handleReorderTiles}
            />
          </KeyboardTileManager>
        </div>

        {/* Right: Config + Preview */}
        <div className="w-full md:w-72 xl:w-80 flex-shrink-0 md:overflow-y-auto border-t md:border-t-0 md:border-l border-[color:var(--line)]">
          {selectedTile && selectedWidget ? (
            <TileConfigPanel
              key={selectedTile.id}
              businessId={businessId}
              tile={selectedTile}
              widget={selectedWidget}
              collectionScope={inUse && !saving && published
                ? { profile: bizProfile, layout: draft.layoutJson, published } : null}
              // The panel sends changed fields ({ title: '…' }); they belong
              // in the tile's props (updateTile patches the tile itself, so
              // they used to land beside props and be dropped on save).
              onUpdate={(changed) => handleUpdateTile(selectedTileId, { props: changed })}
              onRemove={() => { handleRemoveTile(selectedTileId); setSelectedTileId(null); }}
            />
          ) : (
            <div className="p-4 space-y-6">
              <StorefrontHealthScore draft={draft} businessType={bizType} />
              {failures.themes
                ? <Failed inline title="The themes could not be loaded just now." onRetry={loadCatalog} testId="themes-failed" />
                : <ThemePicker themes={themes} currentThemeId={draft?.themeId} onThemeChange={handleChangeTheme} businessType={bizType} />}
            </div>
          )}

          {/* Phone Preview inline in right panel */}
          {showPreview && (
            <div className="p-4" style={{ borderTop: '1px solid var(--line)' }}>
              <StorefrontPhonePreview draft={draft} theme={theme} widgets={widgets} business={bizProfile} businessType={bizType} />
            </div>
          )}
        </div>
      </div>

      {/* ── Modals & Overlays ── */}
      {showBrandKit && <BrandKitPanel onClose={() => setShowBrandKit(false)} />}
      {showHistory && (
        <VersionHistorySidebar businessId={businessId} onRevert={handleRevertVersion} backup={draftBackup} onPutBack={handlePutBack} onClose={() => setShowHistory(false)} />
      )}
      {showPublishModal && (
        <PublishConfirmModal
          draft={draft}
          published={published}
          // Pending edits are saved first. A refusal keeps the dialog open and
          // is told there, unless another draft has taken the screen: that one
          // is looked at before it is published.
          onConfirm={async () => {
            try { await publish(); } catch (err) {
              if (!err?.draftReplaced) return err?.message || 'Azaman did not accept it.';
            }
            setShowPublishModal(false);
            return null;
          }}
          onCancel={() => setShowPublishModal(false)}
        />
      )}
      {showTemplates && (
        <TemplateGallery
          businessType={bizType}
          widgets={widgets}
          themes={themes}
          onApply={handleApplyTemplate}
          onClose={() => setShowTemplates(false)}
        />
      )}
    </div>
  );
}
