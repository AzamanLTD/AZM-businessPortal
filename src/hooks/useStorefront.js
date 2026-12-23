// src/hooks/useStorefront.js
// The storefront draft of ONE business: the one the hook was first given. The
// editor is keyed by business, so another business is another instance, and an
// edit can never be sent to a business it was not made in.
//
// Every write to the draft (save, theme, template, revert, publish) goes
// through one queue, so only one request is ever in flight and each carries
// the draft's updatedAt as the server last confirmed it. Two writes sent side
// by side used to carry the same updatedAt, and the server refused the second
// as written by "another editor" (409 STOREFRONT_DRAFT_STALE).
//
// An edit is on screen at once and is "saved" only once the server says so. It
// is never thrown away: when somebody else's newer draft has to be shown, the
// edits are set aside (`setAside`) and can be brought back.
import { useState, useEffect, useCallback, useRef } from 'react';
import { patchLegacyTile } from '@/lib/storefrontStudioModel';
import { resolveTilePosition } from '@/lib/storefrontLayoutCollision';
import { layoutForServer, newTileId, sameDesign } from '@/lib/storefrontLayout';
import { stableJson } from '@/lib/storefrontVersions';
import { storefrontAt } from '@/lib/storefrontWorkplace';
import { toast } from '@/lib/toast';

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
const CHANGED_ELSEWHERE = 'The storefront was changed elsewhere, so it was not published. Look it over, then press Publish again.';

// What outlives an editor that was left, by business: the save of its last
// edits while it is on its way, and edits that could not be saved. Kept in
// memory only, until this window is closed.
const leaving = new Map();
const leftBehind = new Map();

const listOf = (answer, name) => (Array.isArray(answer) ? answer : answer?.[name] ?? []);
const experienceOf = (draft) => stableJson(draft?.layoutJson?.experience ?? null);

// `draft`'s page on top of `server`'s version and Experience settings.
function onVersionOf(server, draft) {
  // eslint-disable-next-line no-unused-vars
  const { experience, ...page } = draft.layoutJson || {};
  return {
    ...draft, id: server?.id ?? draft.id, updatedAt: server?.updatedAt,
    layoutJson: mergeDraftExperience(page, server),
  };
}

export function useStorefront(givenBusinessId, editorId) {
  // Shared drafts belong to the shop. A rejected local edit belongs only to
  // its author. Without an identity, never offer it to a later visitor.
  const [recoveryKey] = useState(() => editorId == null ? null : JSON.stringify([editorId, givenBusinessId]));
  const [businessId] = useState(givenBusinessId);
  const [api] = useState(() => storefrontAt(givenBusinessId));

  const [draft, setDraft]           = useState(null);
  const [published, setPublished]   = useState(null);
  const [themes, setThemes]         = useState([]);
  const [widgets, setWidgets]       = useState([]);
  const [loading, setLoading]       = useState(true);
  const [saving, setSaving]         = useState(false);
  const [dirty, setDirty]           = useState(false);
  // The server has confirmed a save of the draft as it is now.
  const [saved, setSaved]           = useState(false);
  const [error, setError]           = useState(null);
  // Bumps when the draft on screen was replaced by another one from the
  // server: undo steps from before it belong to a page that is gone.
  const [revision, setRevision]     = useState(0);
  // Unsaved versions of this person's that the server's draft replaced on
  // screen, oldest first: { layoutJson, themeId }.
  const [aside, setAside]           = useState([]);
  // Which reads failed on the last load: { draft?, themes?, widgets?, published? }.
  const [failures, setFailures]     = useState({});
  // The draft did not load: nothing may be saved over it. GET /me/draft gets
  // or creates the draft, so a failure there is never "no draft yet"; and a
  // save without the draft's updatedAt skips the server's conflict check.
  const draftFailed                 = useRef(false);
  const autoSaveTimer               = useRef(null);
  const left                        = useRef(false);

  // The draft as the editor shows it (local edits included). Writes read it
  // when they run, never from a render's closure, so a queued save carries
  // the updatedAt of the save before it.
  const draftRef   = useRef(null);
  // The draft as the server last confirmed it, before local edits.
  const serverRef  = useRef(null);
  // editSeq bumps on every local edit; savedSeq is the edit the server holds.
  const editSeq    = useRef(0);
  const savedSeq   = useRef(0);
  const queueRef   = useRef(Promise.resolve());
  const pendingOps = useRef(0);
  // A reload (or a conflict refresh) starts a new epoch: writes queued before
  // it were made against a draft that is no longer shown, so they are dropped.
  const epochRef   = useRef(0);

  const showDraft = (next) => { draftRef.current = next; setDraft(next); };
  const isDirty = () => editSeq.current !== savedSeq.current;
  const syncDirty = () => setDirty(isDirty());

  const showServerDraft = (server) => {
    serverRef.current = server;
    showDraft(server);
    savedSeq.current = editSeq.current;
    syncDirty();
  };

  // The server holds the edits up to `seq`. Edits made since are kept on top
  // of the new version, and stay unsaved.
  const adoptSaved = (updated, seq) => {
    if (editSeq.current === seq || !draftRef.current) { showServerDraft(updated); return; }
    serverRef.current = updated;
    showDraft(onVersionOf(updated, draftRef.current));
    savedSeq.current = seq;
    syncDirty();
  };

  const keepAside = () => {
    if (!isDirty() || !draftRef.current) return;
    const { layoutJson, themeId } = draftRef.current;
    if (left.current) {
      if (recoveryKey) leftBehind.set(recoveryKey, [...(leftBehind.get(recoveryKey) || []), { layoutJson, themeId }]);
    } else setAside((all) => [...all, { layoutJson, themeId }]);
  };

  // Another draft of the server's takes the screen; unsaved edits are set
  // aside, and writes still queued for the old draft are dropped.
  const giveWayTo = (server) => {
    keepAside();
    epochRef.current += 1;
    clearTimeout(autoSaveTimer.current);
    showServerDraft(server);
    setRevision((n) => n + 1);
  };

  // The draft is not known any more: nothing can be edited until it loads.
  const closeDraft = (message) => {
    giveWayTo(null);
    draftFailed.current = true;
    setFailures((f) => ({ ...f, draft: message }));
  };

  const readDraft = async () => {
    const server = await api.getDraft();
    if (!server?.updatedAt) throw new Error('The draft has no saved version.');
    return server;
  };

  // The draft on the server after a conflict, or null when it cannot be read
  // (the draft is closed then, and the unsaved edits are set aside).
  const readNewerDraft = async (epoch) => {
    try {
      const newer = await readDraft();
      if (epoch === epochRef.current) return newer;
    } catch (err) {
      if (epoch === epochRef.current) { closeDraft(err?.message || 'Could not be loaded.'); return null; }
    }
    throw new Error(REFRESHED);
  };

  const loadAll = async () => {
    clearTimeout(autoSaveTimer.current);
    setLoading(true);
    // The last edits of an editor just left may still be on their way.
    if (leaving.has(businessId)) await leaving.get(businessId);
    const epoch = ++epochRef.current;
    keepAside();
    setError(null);
    // Each read that fails is remembered as failed, never as "nothing": a
    // draft that did not load is not an empty storefront, and an empty
    // palette is not "no widgets".
    const failed = {};
    const keep = (name, fallback) => (err) => { failed[name] = err?.message || 'Could not be loaded.'; return fallback; };
    const [draftData, themesData, widgetsData, publishedData] = await Promise.all([
      api.getDraft().catch(keep('draft', null)),
      api.listThemes().catch(keep('themes', [])),
      api.listWidgets().catch(keep('widgets', [])),
      api.getPublishedLayout(businessId).catch(keep('published', null)),
    ]);
    if (epoch !== epochRef.current || left.current) return;
    draftFailed.current = !!failed.draft;
    setFailures(failed);
    showServerDraft(draftData);
    setSaved(false);
    setRevision((n) => n + 1);
    setPublished(publishedData);
    setThemes(listOf(themesData, 'themes'));
    setWidgets(listOf(widgetsData, 'widgets'));
    const returned = leftBehind.get(recoveryKey);
    if (returned) {
      leftBehind.delete(recoveryKey);
      setAside((all) => [...all, ...returned]);
    }
    setLoading(false);
  };

  // Read again only the lists that failed. The draft is left alone.
  const loadCatalog = async () => {
    const lists = { themes: [api.listThemes, setThemes], widgets: [api.listWidgets, setWidgets] };
    await Promise.all(Object.entries(lists).filter(([name]) => failures[name]).map(async ([name, [read, show]]) => {
      try {
        show(listOf(await read(), name));
        setFailures(({ [name]: _gone, ...rest }) => rest);
      } catch (err) {
        setFailures((f) => ({ ...f, [name]: err?.message || 'Could not be loaded.' }));
      }
    }));
  };

  useEffect(() => {
    left.current = false;
    if (!businessId) { setLoading(false); return undefined; }
    loadAll();
    return () => {
      left.current = true;
      clearTimeout(autoSaveTimer.current);
      if (!isDirty() && pendingOps.current === 0) return;
      // Left before the auto-save: what is already queued runs, then the last
      // edits are saved. Whoever opens this storefront next waits for that.
      const last = queueRef.current
        .then(() => (isDirty() && !draftFailed.current ? saveLocal() : undefined))
        .catch((err) => {
          keepAside();
          savedSeq.current = editSeq.current;
          toast.stop('Your last storefront change was not saved', {
            description: `${err?.message || 'The server did not accept it.'}${recoveryKey ? ' It is kept until this window is closed: open the storefront editor to use it.' : ''}`,
          });
        })
        .finally(() => { if (leaving.get(businessId) === last) leaving.delete(businessId); });
      leaving.set(businessId, last);
    };
  }, []);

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

  const refuse = (err, message = err.message) => { setError(message); return err; };

  // PUT a page as the draft: the one on screen, unless another is given.
  // `seq` is the edit it stands for.
  const putDraft = async (page, seq) => {
    refuseIfNotLoaded('nothing was saved over it');
    const epoch = epochRef.current;
    const { layoutJson, themeId } = page ?? draftRef.current;
    for (let attempt = 1; ; attempt += 1) {
      const base = draftRef.current;
      try {
        const updated = await api.saveDraft(layoutForServer(mergeDraftExperience(layoutJson, base)), themeId, base?.updatedAt);
        if (epoch !== epochRef.current) throw new Error(REFRESHED);
        adoptSaved(updated, seq);
        setSaved(true);
        setError(null);
        return updated;
      } catch (err) {
        if (epoch !== epochRef.current || !isDraftConflict(err)) throw refuse(err);
        const unsaved = isDirty();
        const newer = await readNewerDraft(epoch);
        if (newer && sameDesign(newer, { layoutJson, themeId })) {
          // This very page is what the server holds: an earlier answer was
          // lost on the way, or only the Experience settings differ.
          adoptSaved(newer, seq);
          setSaved(true);
          setError(null);
          return newer;
        }
        if (newer && attempt < 3 && sameDesign(newer, serverRef.current)) {
          // Nobody touched the page: only the Experience settings were saved
          // meanwhile. The edits go on top of that version.
          serverRef.current = newer;
          showDraft(onVersionOf(newer, draftRef.current));
          continue;
        }
        if (newer) giveWayTo(newer);
        err.draftReplaced = true;
        throw refuse(err, `The draft was changed in another editor, so this was not saved.${unsaved ? ' Your version is kept.' : ''}`);
      }
    }
  };

  // Save what the editor shows now (Save draft, auto-save, theme change).
  const saveLocal = () => putDraft(null, editSeq.current);

  // Replace the page: shown at once, and saved. Refused, it stays on screen,
  // unsaved, like any other edit.
  const saveDraft = useCallback((layoutJson, themeId) => {
    const refused = notLoaded('nothing was saved over it');
    if (refused) return Promise.reject(refused);
    clearTimeout(autoSaveTimer.current);
    setError(null);
    const page = editDraft((d) => ({
      ...d, themeId: themeId ?? d.themeId, layoutJson: layoutForServer(mergeDraftExperience(layoutJson ?? d.layoutJson, d)),
    }));
    if (!page) return Promise.reject(new Error(REFRESHED));
    const seq = editSeq.current;
    return enqueue(() => putDraft(page, seq));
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
      refuseIfNotLoaded('nothing was published');
      // Edits not yet on the server are saved first, with the draft's
      // version; if that save is refused, nothing is published.
      const epoch = epochRef.current;
      const experience = experienceOf(serverRef.current);
      if (isDirty()) await saveLocal();
      // Settings saved elsewhere meanwhile are never made live unseen.
      if (experienceOf(serverRef.current) !== experience) throw refuse(new Error(CHANGED_ELSEWHERE));
      let result;
      try {
        result = await api.publish(serverRef.current?.updatedAt);
      } catch (err) {
        if (epoch !== epochRef.current || !isDraftConflict(err)) throw refuse(err);
        const newer = await readNewerDraft(epoch);
        if (newer && sameDesign(newer, serverRef.current)) adoptSaved(newer, savedSeq.current);
        else if (newer) giveWayTo(newer);
        err.draftReplaced = true;
        throw refuse(err, CHANGED_ELSEWHERE);
      }
      if (epoch !== epochRef.current) return result;
      setPublished(result);
      setSaved(false);
      // The server deleted the draft: reopen an editable one from what was
      // published, so the editor never sits on a draft that no longer exists.
      // Only the server may seed it: a collaborator may have already started
      // editing it since publication.
      try {
        const reopened = await readDraft();
        if (epoch !== epochRef.current) return result;
        // An edit made while publishing (an upload that finished) is not
        // live: it stays in the draft.
        if (sameDesign(reopened, serverRef.current)) adoptSaved(reopened, savedSeq.current);
        else giveWayTo(reopened);
      } catch (err) {
        if (epoch !== epochRef.current) return result;
        const message = `Published. The draft to keep editing could not be opened (${err?.message || 'unknown error'}).`;
        closeDraft(message);
        setError(message);
      }
      return result;
    });
  }, [enqueue]);

  const scheduleAutoSave = useCallback(() => {
    clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      if (!isDirty() || draftFailed.current) return;
      enqueue(() => (isDirty() ? saveLocal() : undefined)).catch(() => {});
    }, AUTO_SAVE_MS);
  }, [enqueue]);

  // A local edit: shown at once, saved by the auto-save (or Save/Publish).
  // Null when nothing was changed (the tile, or the whole editor, is gone).
  const editDraft = (mutate) => {
    const current = draftRef.current;
    if (!current || left.current) return null;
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
    setError(null);
    enqueue(saveLocal).catch(() => {});
  }, [enqueue]);

  const addTile = useCallback((widgetType, defaultProps = {}) => {
    const next = editDraft((d) => {
      const tiles = d.layoutJson?.tiles ?? [];
      const maxRow = tiles.reduce((max, t) => Math.max(max, (t.position?.row ?? 0) + (t.position?.rowSpan ?? 1)), 0);
      const newTile = {
        id: newTileId(),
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
    return !!next;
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

  // Put a version that was set aside back on screen, and save it.
  const restoreMine = useCallback(() => {
    const mine = aside[aside.length - 1];
    if (!mine) return Promise.resolve();
    setAside((all) => all.filter((one) => one !== mine));
    return saveDraft(mine.layoutJson, mine.themeId);
  }, [aside, saveDraft]);
  const dropMine = useCallback(() => setAside((all) => all.slice(0, -1)), []);

  // A server-side replacement of the draft (template, version restore).
  const replaceOnServer = (call, refusedWhat, conflictMessage) => {
    const refused = notLoaded(refusedWhat);
    if (refused) return Promise.reject(refused);
    setError(null);
    return enqueue(async () => {
      refuseIfNotLoaded(refusedWhat);
      const epoch = epochRef.current;
      const seq = editSeq.current;
      try {
        const newDraft = await call(draftRef.current?.updatedAt);
        if (epoch !== epochRef.current) throw new Error(REFRESHED);
        // An edit made to the old page while this was on its way.
        if (editSeq.current !== seq) keepAside();
        showServerDraft(newDraft);
        return newDraft;
      } catch (err) {
        if (epoch !== epochRef.current || !isDraftConflict(err)) throw refuse(err);
        const newer = await readNewerDraft(epoch);
        if (newer && sameDesign(newer, serverRef.current)) adoptSaved(newer, savedSeq.current);
        else if (newer) giveWayTo(newer);
        throw refuse(err, conflictMessage);
      }
    });
  };

  const applyTemplate = useCallback((templateId) => replaceOnServer(
    (expected) => api.applyTemplate(templateId, expected),
    'no template was applied over it',
    'The storefront was changed elsewhere, so the template was not applied. Look it over, then try again.',
  ), [enqueue]);

  const revertToVersion = useCallback((versionId) => replaceOnServer(
    (expected) => api.revertToVersion(versionId, expected),
    'no version was restored over it',
    'The storefront was changed elsewhere, so the version was not restored. Look it over, then try again.',
  ), [enqueue]);

  // Record a storefront analytics event.
  const recordEvent = useCallback(async (eventType, metadata = {}) => {
    try {
      await api.recordEvent(eventType, metadata);
    } catch (e) {
      console.warn('[useStorefront] recordEvent error:', e.message);
    }
  }, []);

  return {
    draft, published, themes, widgets, loading, saving, dirty, saved, error, failures, revision,
    setAside: aside[aside.length - 1] ?? null, restoreMine, dropMine,
    loadAll, loadCatalog, saveDraft, saveNow, publish, changeTheme, recordEvent,
    addTile, updateTile, removeTile, reorderTiles, applyTemplate, revertToVersion, setError,
  };
}
