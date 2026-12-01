// src/hooks/useStorefront.js
// All authenticated API calls use /me/* — no businessId passed to API layer.
// businessId is only used as a React dependency to know WHEN to load.
import { useState, useEffect, useCallback, useRef } from 'react';
import { storefrontApi } from '@/services/storefrontApi';
import { patchLegacyTile } from '@/lib/storefrontStudioModel';
import { resolveTilePosition } from '@/lib/storefrontLayoutCollision';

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

export function useStorefront(businessId) {
  const [draft, setDraft]           = useState(null);
  const [published, setPublished]   = useState(null);
  const [themes, setThemes]         = useState([]);
  const [widgets, setWidgets]       = useState([]);
  const [eligibility, setEligibility] = useState(null);
  const [loading, setLoading]       = useState(true);
  const [saving, setSaving]         = useState(false);
  const [error, setError]           = useState(null);
  // Which reads failed on the last load: { draft?, themes?, widgets?, eligibility?, published? }.
  const [failures, setFailures]     = useState({});
  // The draft did not load: nothing may be saved over it. GET /me/draft gets
  // or creates the draft, so a failure there is never "no draft yet"; and a
  // save without the draft's updatedAt skips the server's conflict check.
  const draftFailed                 = useRef(false);
  const autoSaveTimer               = useRef(null);

  useEffect(() => {
    if (!businessId) { setLoading(false); return; }
    loadAll();
    return () => clearTimeout(autoSaveTimer.current);
  }, [businessId]);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      // Each read that fails is remembered as failed, never as "nothing": a
      // draft that did not load is not an empty storefront, and an empty
      // palette is not "no widgets".
      const failed = {};
      const keep = (name, fallback) => (err) => { failed[name] = err?.message || 'Could not be loaded.'; return fallback; };
      const [draftData, themesData, widgetsData, eligibilityData] = await Promise.all([
        storefrontApi.getDraft().catch(keep('draft', null)),
        storefrontApi.listThemes().catch(keep('themes', [])),
        storefrontApi.listWidgets().catch(keep('widgets', [])),
        storefrontApi.checkEligibility().catch(keep('eligibility', null)),
      ]);
      // getPublishedLayout uses the public endpoint — read from draft if available,
      // otherwise fetch separately using businessId
      let publishedData = null;
      if (businessId) {
        publishedData = await storefrontApi.getPublishedLayout(businessId).catch(keep('published', null));
      }
      draftFailed.current = !!failed.draft;
      setFailures(failed);
      setDraft(draftData);
      setPublished(publishedData);
      setThemes(Array.isArray(themesData) ? themesData : themesData?.themes ?? []);
      setWidgets(Array.isArray(widgetsData) ? widgetsData : widgetsData?.widgets ?? []);
      setEligibility(eligibilityData);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const saveDraft = useCallback(async (layoutJson, themeId) => {
    if (draftFailed.current) {
      const refused = new Error('Your storefront has not loaded, so nothing was saved over it. Load it again first.');
      setError(refused.message);
      throw refused;
    }
    setSaving(true);
    setError(null);
    try {
      const safeLayoutJson = mergeDraftExperience(layoutJson, draft);
      const updated = await storefrontApi.saveDraft(safeLayoutJson, themeId, draft?.updatedAt);
      setDraft(updated);
      return updated;
    } catch (err) {
      if (err.statusCode === 409 || err.code === 'STOREFRONT_DRAFT_CONFLICT' || err.message?.includes('modified by another editor')) {
        setError('Draft was modified by another editor. Refreshing...');
        await loadAll();
      } else {
        setError(err.message);
      }
      throw err;
    } finally {
      setSaving(false);
    }
  }, [draft?.updatedAt, draft]);

  const publish = useCallback(async () => {
    if (draftFailed.current) {
      const refused = new Error('Your storefront has not loaded, so nothing was published. Load it again first.');
      setError(refused.message);
      throw refused;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await storefrontApi.publish(draft?.updatedAt);
      setPublished(result);
      setDraft(null);
      return result;
    } catch (err) {
      if (err.statusCode === 409 || err.code === 'STOREFRONT_DRAFT_CONFLICT' || err.message?.includes('modified by another editor')) {
        setError('The storefront changed before publishing. Refreshing the latest draft...');
        await loadAll();
      } else if (err.statusCode === 402 && err.violations) {
        // PHASE 8: Surface Nitro 402 violations to the UI
        const summary = err.violations.map(v =>
          `${v.type === 'theme' ? 'Theme' : 'Widget'} "${v.key}" requires ${v.requiredTier.replace('NITRO_', '')} tier`
        ).join('; ');
        setError(`Nitro eligibility failed: ${summary}. Stake more AZM to unlock.`);
        err.userMessage = `Nitro eligibility failed: ${summary}`;
      } else {
        setError(err.message);
      }
      throw err;
    } finally {
      setSaving(false);
    }
  }, [draft?.updatedAt]);

  const scheduleAutoSave = useCallback((layoutJson, themeId) => {
    clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      saveDraft(layoutJson, themeId).catch(() => {});
    }, 30000);
  }, [saveDraft]);

  const changeTheme = useCallback((themeId) => {
    if (!draft) return;
    const updated = { ...draft, themeId };
    setDraft(updated);
    saveDraft(draft.layoutJson, themeId).catch(() => {});
  }, [draft, saveDraft]);

  const addTile = useCallback((widgetType, defaultProps = {}) => {
    if (!draft) return;
    const tiles = draft.layoutJson?.tiles ?? [];
    const maxRow = tiles.reduce((max, t) => Math.max(max, (t.position?.row ?? 0) + (t.position?.rowSpan ?? 1)), 0);
    const newTile = {
      id: `tile_${Math.random().toString(36).substring(2, 10)}`,
      widgetType,
      position: { row: maxRow, col: 0, rowSpan: 2, colSpan: 4 },
      props: { ...defaultProps },
    };
    const updated = {
      ...draft,
      layoutJson: { ...draft.layoutJson, tiles: [...tiles, newTile] },
    };
    setDraft(updated);
    scheduleAutoSave(updated.layoutJson, draft.themeId);
  }, [draft, scheduleAutoSave]);

  const updateTile = useCallback((tileId, patch = {}) => {
    if (!draft) return;
    const tiles = draft.layoutJson?.tiles ?? [];
    const target = tiles.find((tile) => tile.id === tileId);
    if (!target) return;

    const resolvedPosition = patch.position
      ? resolveTilePosition(tiles, tileId, patch.position) || target.position
      : undefined;
    const safePatch = patch.position
      ? { ...patch, position: resolvedPosition }
      : patch;

    const updated = {
      ...draft,
      layoutJson: {
        ...draft.layoutJson,
        tiles: tiles.map(t =>
          t.id === tileId ? patchLegacyTile(t, safePatch) : t
        ),
      },
    };
    setDraft(updated);
    scheduleAutoSave(updated.layoutJson, draft.themeId);
  }, [draft, scheduleAutoSave]);

  const removeTile = useCallback((tileId) => {
    if (!draft) return;
    const updated = {
      ...draft,
      layoutJson: {
        ...draft.layoutJson,
        tiles: draft.layoutJson.tiles.filter(t => t.id !== tileId),
      },
    };
    setDraft(updated);
    scheduleAutoSave(updated.layoutJson, draft.themeId);
  }, [draft, scheduleAutoSave]);

  const reorderTiles = useCallback((newTiles) => {
    if (!draft) return;
    const updated = { ...draft, layoutJson: { ...draft.layoutJson, tiles: newTiles } };
    setDraft(updated);
    scheduleAutoSave(updated.layoutJson, draft.themeId);
  }, [draft, scheduleAutoSave]);

  const applyTemplate = useCallback(async (templateId) => {
    if (draftFailed.current) {
      const refused = new Error('Your storefront has not loaded, so no template was applied over it. Load it again first.');
      setError(refused.message);
      throw refused;
    }
    setSaving(true);
    setError(null);
    try {
      const newDraft = await storefrontApi.applyTemplate(templateId, draft?.updatedAt);
      setDraft(newDraft);
    } catch (err) {
      if (err.statusCode === 409 || err.code === 'STOREFRONT_DRAFT_CONFLICT') {
        setError('The storefront changed before the template was applied. Refreshing...');
        await loadAll();
      } else {
        setError(err.message);
      }
      throw err;
    } finally {
      setSaving(false);
    }
  }, [draft?.updatedAt]);

  const revertToVersion = useCallback(async (versionId) => {
    if (draftFailed.current) {
      const refused = new Error('Your storefront has not loaded, so no version was restored over it. Load it again first.');
      setError(refused.message);
      throw refused;
    }
    setSaving(true);
    setError(null);
    try {
      const newDraft = await storefrontApi.revertToVersion(versionId, draft?.updatedAt);
      setDraft(newDraft);
    } catch (err) {
      if (err.statusCode === 409 || err.code === 'STOREFRONT_DRAFT_CONFLICT') {
        setError('The storefront changed before the revert was applied. Refreshing...');
        await loadAll();
      } else {
        setError(err.message);
      }
      throw err;
    } finally {
      setSaving(false);
    }
  }, [draft?.updatedAt]);

  // PHASE 8: Record analytics event (nitro_upsell_clicked, etc.)
  const recordEvent = useCallback(async (eventType, metadata = {}) => {
    try {
      await storefrontApi.recordEvent(eventType, metadata);
    } catch (e) {
      console.warn('[useStorefront] recordEvent error:', e.message);
    }
  }, []);

  return {
    draft, published, themes, widgets, eligibility, loading, saving, error, failures,
    loadAll, saveDraft, publish, changeTheme, recordEvent,
    addTile, updateTile, removeTile, reorderTiles, applyTemplate, revertToVersion, setError,
  };
}