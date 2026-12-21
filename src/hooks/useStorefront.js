// src/hooks/useStorefront.js
// All authenticated API calls use /me/* — no businessId passed to API layer.
// businessId is only used as a React dependency to know WHEN to load.
//
// Every write to the draft (save, theme, template, revert, publish) goes
// through one queue, so only one request is ever in flight and each carries
// the draft's updatedAt as the server last confirmed it. Two writes sent side
// by side used to carry the same updatedAt, and the server refused the second
// as written by "another editor" (409 STOREFRONT_DRAFT_STALE).
import { useState, useEffect, useCallback, useRef } from 'react';
import { storefrontApi } from '@/services/storefrontApi';
import { patchLegacyTile } from '@/lib/storefrontStudioModel';
import { resolveTilePosition } from '@/lib/storefrontLayoutCollision';

export const AUTO_SAVE_MS = 2500;

/**
 * Preserve an already-published/editor Experience Blueprint when a generic
 * layout operation sends an older/partial layout shape. The backend also
 * protects this boundary, but keeping the editor payload intact prevents an
 * avoidable destructive round trip from this client.
 *
 * Explicit `experience` values (including null) are left untouched so callers
 * can intentionally replace the snapshot.
 */
export function mergeDraftExperience(layoutJson, currentDraft) {
  const incoming = layoutJson && typeof layoutJson === 'object'
    ? { ...layoutJson }
    : {};
  const currentLayout = currentDraft?.layoutJson;
  const hasIncomingExperience = Object.prototype.hasOwnProperty.call(incoming, 'experience');
  const hasCurrentExperience = currentLayout && typeof currentLayout === 'object'
    ? Object.prototype.hasOwnProperty.call(currentLayout, 'experience')
    : false;

  if (!hasIncomingExperience && hasCurrentExperience) {
    incoming.experience = currentLayout.experience;
  }

  return incoming;
}

// The server's optimistic-concurrency refusals: the safe routes answer 409
// STOREFRONT_DRAFT_STALE; the legacy service threw a plain "modified by
// another editor" error.
export function isDraftConflict(err) {
  return err?.statusCode === 409
    || err?.code === 'STOREFRONT_DRAFT_CONFLICT'
    || err?.code === 'STOREFRONT_DRAFT_STALE'
    || Boolean(err?.message?.includes('modified by another editor'));
}

const REFRESHED = 'Your storefront was refreshed before this change was sent, so it was not saved. Make it again.';

export function useStorefront(businessId) {
  const [draft, setDraft]           = useState(null);
  const [published, setPublished]   = useState(null);
  const [themes, setThemes]         = useState([]);
  const [widgets, setWidgets]       = useState([]);
  const [loading, setLoading]       = useState(true);
  const [saving, setSaving]         = useState(false);
  const [dirty, setDirty]           = useState(false);
  const [error, setError]           = useState(null);
  // Which reads failed on the last load: { draft?, themes?, widgets?, published? }.
  const [failures, setFailures]     = useState({});
  // The draft did not load: nothing may be saved over it. GET /me/draft gets
  // or creates the draft, so a failure there is never "no draft yet"; and a
  // save without the draft's updatedAt skips the server's conflict check.
  const draftFailed                 = useRef(false);
  const autoSaveTimer               = useRef(null);
  const businessIdRef               = useRef(businessId);
  businessIdRef.current = businessId;

  // The draft as the editor shows it (local edits included). Writes read it
  // when they run, never from a render's closure, so a queued save carries
  // the updatedAt of the save before it.
  const draftRef   = useRef(null);
  // editSeq bumps on every local edit; savedSeq is the edit the server holds.
  const editSeq    = useRef(0);
  const savedSeq   = useRef(0);
  const queueRef   = useRef(Promise.resolve());
  const pendingOps = useRef(0);
  // A reload (or a conflict refresh) starts a new epoch: writes queued before
  // it were made against a draft that is no longer shown, so they are dropped.
  const epochRef   = useRef(0);

  const showDraft = (next) => { draftRef.current = next; setDraft(next); };
  const syncDirty = () => setDirty(editSeq.current !== savedSeq.current);
  const isDirty = () => editSeq.current !== savedSeq.current;

  // Take the server's draft. For a save of local edits, edits made while it
  // was in flight are kept on top of the new version (and stay unsaved);
  // for a replacement (template, revert, undo, publish) the server's wins.
  const adoptServerDraft = (updated, startSeq = null) => {
    if (startSeq !== null && editSeq.current !== startSeq && draftRef.current) {
      showDraft({ ...draftRef.current, id: updated?.id ?? draftRef.current.id, updatedAt: updated?.updatedAt });
      savedSeq.current = startSeq;
    } else {
      showDraft(updated);
      savedSeq.current = editSeq.current;
    }
    syncDirty();
  };

  useEffect(() => {
    if (!businessId) { setLoading(false); return; }
    loadAll();
    return () => {
      epochRef.current += 1;
      clearTimeout(autoSaveTimer.current);
    };
  }, [businessId]);

  const loadAll = async ({ keepError = false } = {}) => {
    const epoch = ++epochRef.current;
    clearTimeout(autoSaveTimer.current);
    setLoading(true);
    if (!keepError) setError(null);
    try {
      // Each read that fails is remembered as failed, never as "nothing": a
      // draft that did not load is not an empty storefront, and an empty
      // palette is not "no widgets".
      const failed = {};
      const keep = (name, fallback) => (err) => { failed[name] = err?.message || 'Could not be loaded.'; return fallback; };
      const [draftData, themesData, widgetsData] = await Promise.all([
        storefrontApi.getDraft().catch(keep('draft', null)),
        storefrontApi.listThemes().catch(keep('themes', [])),
        storefrontApi.listWidgets().catch(keep('widgets', [])),
      ]);
      // getPublishedLayout uses the public endpoint — read from draft if available,
      // otherwise fetch separately using businessId
      let publishedData = null;
      if (businessIdRef.current) {
        publishedData = await storefrontApi.getPublishedLayout(businessIdRef.current).catch(keep('published', null));
      }
      if (epoch !== epochRef.current) return;
      draftFailed.current = !!failed.draft;
      setFailures(failed);
      showDraft(draftData);
      editSeq.current = 0;
      savedSeq.current = 0;
      syncDirty();
      setPublished(publishedData);
      setThemes(Array.isArray(themesData) ? themesData : themesData?.themes ?? []);
      setWidgets(Array.isArray(widgetsData) ? widgetsData : widgetsData?.widgets ?? []);
    } catch (err) {
      setError(err.message);
    } finally {
      if (epoch === epochRef.current) setLoading(false);
    }
  };
  const loadAllRef = useRef(loadAll);
  loadAllRef.current = loadAll;

  useEffect(() => {
    if (!dirty && !saving) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  // Run one write after every write before it has settled.
  const enqueue = useCallback((op) => {
    const epoch = epochRef.current;
    pendingOps.current += 1;
    setSaving(true);
    const run = async () => {
      if (epoch !== epochRef.current) throw new Error(REFRESHED);
      return op();
    };
    const result = queueRef.current.then(run, run);
    const settled = result.then(() => {}, () => {});
    queueRef.current = settled;
    settled.then(() => {
      pendingOps.current -= 1;
      if (pendingOps.current === 0) setSaving(false);
    });
    return result;
  }, []);

  // The refusal when the draft has not loaded (null when it has).
  const notLoaded = (what) => {
    if (!draftFailed.current) return null;
    const refused = new Error(`Your storefront has not loaded, so ${what}. Load it again first.`);
    setError(refused.message);
    return refused;
  };
  const refuseIfNotLoaded = (what) => {
    const refused = notLoaded(what);
    if (refused) throw refused;
  };

  const failWith = async (err, conflictMessage) => {
    if (isDraftConflict(err)) {
      setError(conflictMessage);
      await loadAllRef.current({ keepError: true });
    } else {
      setError(err.message);
    }
  };

  // PUT the draft. `layoutJson`/`themeId` null means "what the editor shows
  // now"; startSeq null means the result replaces the editor's draft.
  const putDraft = async (layoutJson, themeId, startSeq) => {
    refuseIfNotLoaded('nothing was saved over it');
    const epoch = epochRef.current;
    const base = draftRef.current;
    const layout = layoutJson ?? base?.layoutJson;
    const theme = themeId ?? base?.themeId;
    try {
      const updated = await storefrontApi.saveDraft(mergeDraftExperience(layout, base), theme, base?.updatedAt);
      if (epoch !== epochRef.current) throw new Error(REFRESHED);
      adoptServerDraft(updated, startSeq);
      return updated;
    } catch (err) {
      await failWith(err, 'Draft was modified by another editor. Refreshing...');
      throw err;
    }
  };

  // Save what the editor shows now (Save draft, auto-save, theme change).
  const saveLocal = () => putDraft(null, null, editSeq.current);

  const saveDraft = useCallback((layoutJson, themeId) => {
    const refused = notLoaded('nothing was saved over it');
    if (refused) return Promise.reject(refused);
    setError(null);
    return enqueue(() => putDraft(layoutJson, themeId, null));
  }, [enqueue]);

  const saveNow = useCallback(() => {
    const refused = notLoaded('nothing was saved over it');
    if (refused) return Promise.reject(refused);
    clearTimeout(autoSaveTimer.current);
    setError(null);
    return enqueue(saveLocal);
  }, [enqueue]);

  const publish = useCallback(() => {
    const refused = notLoaded('nothing was published');
    if (refused) return Promise.reject(refused);
    clearTimeout(autoSaveTimer.current);
    setError(null);
    return enqueue(async () => {
      // Edits not yet on the server are saved first, with the draft's
      // version; if that save is refused, nothing is published.
      const epoch = epochRef.current;
      if (isDirty()) await saveLocal();
      if (epoch !== epochRef.current || isDirty()) throw new Error(REFRESHED);
      let result;
      try {
        result = await storefrontApi.publish(draftRef.current?.updatedAt);
      } catch (err) {
        await failWith(err, 'The storefront changed before publishing. Refreshing the latest draft...');
        throw err;
      }
      if (epoch !== epochRef.current) return result;
      setPublished(result);
      // The server deleted the draft: reopen an editable one from what was
      // published, so the editor never sits on a draft that no longer exists.
      try {
        // Only the server may seed the new draft. A collaborator may have
        // already started editing it since publication.
        const reopened = await storefrontApi.getDraft();
        if (!reopened?.updatedAt) throw new Error('The draft has no saved version.');
        if (epoch === epochRef.current) adoptServerDraft(reopened, null);
      } catch (err) {
        draftFailed.current = true;
        showDraft(null);
        editSeq.current = 0;
        savedSeq.current = 0;
        syncDirty();
        const message = `Published. The draft to keep editing could not be opened (${err?.message || 'unknown error'}).`;
        setFailures((f) => ({ ...f, draft: message }));
        setError(message);
      }
      return result;
    });
  }, [enqueue]);

  const scheduleAutoSave = useCallback(() => {
    clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      if (!isDirty() || draftFailed.current) return;
      enqueue(saveLocal).catch(() => {});
    }, AUTO_SAVE_MS);
  }, [enqueue]);

  // A local edit: shown at once, saved by the auto-save (or Save/Publish).
  const editDraft = (mutate) => {
    const current = draftRef.current;
    if (!current) return null;
    const next = mutate(current);
    if (!next || next === current) return null;
    editSeq.current += 1;
    showDraft(next);
    syncDirty();
    return next;
  };

  const changeTheme = useCallback((themeId) => {
    if (!editDraft((d) => ({ ...d, themeId }))) return;
    clearTimeout(autoSaveTimer.current);
    enqueue(saveLocal).catch(() => {});
  }, [enqueue]);

  const addTile = useCallback((widgetType, defaultProps = {}) => {
    const next = editDraft((d) => {
      const tiles = d.layoutJson?.tiles ?? [];
      const maxRow = tiles.reduce((max, t) => Math.max(max, (t.position?.row ?? 0) + (t.position?.rowSpan ?? 1)), 0);
      const newTile = {
        id: `tile_${Math.random().toString(36).substring(2, 10)}`,
        widgetType,
        position: { row: maxRow, col: 0, rowSpan: 2, colSpan: 4 },
        props: { ...defaultProps },
      };
      return { ...d, layoutJson: { ...d.layoutJson, tiles: [...tiles, newTile] } };
    });
    if (next) scheduleAutoSave();
  }, [scheduleAutoSave]);

  const updateTile = useCallback((tileId, patch = {}) => {
    const next = editDraft((d) => {
      const tiles = d.layoutJson?.tiles ?? [];
      const target = tiles.find((tile) => tile.id === tileId);
      if (!target) return null;
      const resolvedPosition = patch.position
        ? resolveTilePosition(tiles, tileId, patch.position) || target.position
        : undefined;
      const safePatch = patch.position ? { ...patch, position: resolvedPosition } : patch;
      return {
        ...d,
        layoutJson: {
          ...d.layoutJson,
          tiles: tiles.map((t) => (t.id === tileId ? patchLegacyTile(t, safePatch) : t)),
        },
      };
    });
    if (next) scheduleAutoSave();
  }, [scheduleAutoSave]);

  const removeTile = useCallback((tileId) => {
    const next = editDraft((d) => ({
      ...d,
      layoutJson: { ...d.layoutJson, tiles: (d.layoutJson?.tiles ?? []).filter((t) => t.id !== tileId) },
    }));
    if (next) scheduleAutoSave();
  }, [scheduleAutoSave]);

  const reorderTiles = useCallback((newTiles) => {
    const next = editDraft((d) => ({ ...d, layoutJson: { ...d.layoutJson, tiles: newTiles } }));
    if (next) scheduleAutoSave();
  }, [scheduleAutoSave]);

  // A server-side replacement of the draft (template, version restore).
  const replaceOnServer = (call, refusedWhat, conflictMessage) => {
    const refused = notLoaded(refusedWhat);
    if (refused) return Promise.reject(refused);
    setError(null);
    return enqueue(async () => {
      refuseIfNotLoaded(refusedWhat);
      try {
        const newDraft = await call(draftRef.current?.updatedAt);
        adoptServerDraft(newDraft, null);
        return newDraft;
      } catch (err) {
        await failWith(err, conflictMessage);
        throw err;
      }
    });
  };

  const applyTemplate = useCallback((templateId) => replaceOnServer(
    (expected) => storefrontApi.applyTemplate(templateId, expected),
    'no template was applied over it',
    'The storefront changed before the template was applied. Refreshing...',
  ), [enqueue]);

  const revertToVersion = useCallback((versionId) => replaceOnServer(
    (expected) => storefrontApi.revertToVersion(versionId, expected),
    'no version was restored over it',
    'The storefront changed before the revert was applied. Refreshing...',
  ), [enqueue]);

  // Record a storefront analytics event.
  const recordEvent = useCallback(async (eventType, metadata = {}) => {
    try {
      await storefrontApi.recordEvent(eventType, metadata);
    } catch (e) {
      console.warn('[useStorefront] recordEvent error:', e.message);
    }
  }, []);

  return {
    draft, published, themes, widgets, loading, saving, dirty, error, failures,
    loadAll, saveDraft, saveNow, publish, changeTheme, recordEvent,
    addTile, updateTile, removeTile, reorderTiles, applyTemplate, revertToVersion, setError,
  };
}
