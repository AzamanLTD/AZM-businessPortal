// Studio draft reliability: one write at a time, each with the version the
// server last confirmed; publish saves pending edits first and stops if that
// save is refused; and after a publish (which deletes the draft on the
// server) an editable draft is reopened from what was published.
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getDraft: vi.fn(), listThemes: vi.fn(), listWidgets: vi.fn(),
  getPublishedLayout: vi.fn(), saveDraft: vi.fn(), publish: vi.fn(),
  applyTemplate: vi.fn(), revertToVersion: vi.fn(), saveExperience: vi.fn(), recordEvent: vi.fn(),
}));
vi.mock('@/services/storefrontApi', () => ({ storefrontApi: api }));

import { AUTO_SAVE_MS, useStorefront } from './useStorefront';

const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-01T10:01:00.000Z';
const T2 = '2026-12-01T10:02:00.000Z';
const T3 = '2026-12-01T10:03:00.000Z';
const tile = (id) => ({ id, widgetType: 'hero_header', position: { row: 0, col: 0, rowSpan: 1, colSpan: 4 }, props: {} });
const layout = (...ids) => ({ schemaVersion: 1, gridColumns: 4, tiles: ids.map(tile) });
const draftAt = (updatedAt, lj = layout('tile_aaaa'), themeId = 'theme-1') => ({ id: 'd1', themeId, updatedAt, layoutJson: lj });

const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.getDraft.mockResolvedValue(draftAt(T0));
  api.listThemes.mockResolvedValue([]);
  api.listWidgets.mockResolvedValue([]);
  api.getPublishedLayout.mockResolvedValue(null);
});
afterEach(() => { vi.useRealTimers(); });

const load = async () => {
  const hook = renderHook(() => useStorefront('bp-1'));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
};

describe('publishing', () => {
  it('saves pending edits first with the loaded version, then publishes with the version that save returned', async () => {
    const saved = draftAt(T1, layout('tile_aaaa', 'tile_bbbb'));
    const published = { id: 'p1', themeId: 'theme-1', layoutJson: saved.layoutJson };
    const reopened = draftAt(T2, saved.layoutJson);
    api.saveDraft.mockResolvedValueOnce(saved);
    api.publish.mockResolvedValue(published);
    const { result } = await load();

    api.getDraft.mockResolvedValueOnce(reopened);
    act(() => { result.current.addTile('hero_header'); });
    expect(result.current.dirty).toBe(true);
    await act(async () => { await result.current.publish(); });

    expect(api.saveDraft).toHaveBeenNthCalledWith(1, expect.objectContaining({ tiles: expect.any(Array) }), 'theme-1', T0);
    expect(api.saveDraft.mock.calls[0][0].tiles).toHaveLength(2);
    expect(api.publish).toHaveBeenCalledWith(T1);
    expect(api.saveDraft.mock.invocationCallOrder[0]).toBeLessThan(api.publish.mock.invocationCallOrder[0]);
    expect(result.current.dirty).toBe(false);
  });

  it('publishes straight away when nothing is pending', async () => {
    api.publish.mockResolvedValue({ id: 'p1', themeId: 'theme-1', layoutJson: layout('tile_aaaa') });
    api.saveDraft.mockResolvedValue(draftAt(T1));
    const { result } = await load();
    await act(async () => { await result.current.publish(); });
    expect(api.publish).toHaveBeenCalledWith(T0);
    expect(api.saveDraft).not.toHaveBeenCalled();
    expect(api.getDraft).toHaveBeenCalledTimes(2);
  });

  it('publishes nothing when saving the pending edits fails', async () => {
    api.saveDraft.mockRejectedValue(Object.assign(new Error('Validation failed'), { statusCode: 400 }));
    const { result } = await load();
    act(() => { result.current.addTile('hero_header'); });
    await act(async () => { await expect(result.current.publish()).rejects.toThrow('Validation failed'); });
    expect(api.publish).not.toHaveBeenCalled();
    expect(result.current.error).toBe('Validation failed');
    // The edits stay on screen, still unsaved.
    expect(result.current.dirty).toBe(true);
    expect(result.current.draft.layoutJson.tiles).toHaveLength(2);
  });

  it('publishes nothing when the pending save meets a newer draft, and loads that draft', async () => {
    api.saveDraft.mockRejectedValue(Object.assign(new Error('stale'), { statusCode: 409, code: 'STOREFRONT_DRAFT_STALE' }));
    const { result } = await load();
    api.getDraft.mockResolvedValue(draftAt(T3, layout('tile_cccc')));
    act(() => { result.current.addTile('hero_header'); });
    await act(async () => { await expect(result.current.publish()).rejects.toThrow('stale'); });
    expect(api.publish).not.toHaveBeenCalled();
    expect(result.current.draft.updatedAt).toBe(T3);
    expect(result.current.error).toMatch(/another editor/);
  });

  it('reopens an editable draft from what was published, with its Experience blueprint', async () => {
    const experience = { schemaVersion: 1, category: 'RETAIL', navigation: 'tabs' };
    const published = { id: 'p1', themeId: 'theme-2', layoutJson: { ...layout('tile_aaaa'), experience } };
    const reopened = draftAt(T2, { ...layout('tile_aaaa'), experience }, 'theme-2');
    api.publish.mockResolvedValue(published);
    api.saveDraft.mockResolvedValue(draftAt(T1, layout('tile_aaaa'), 'theme-2'));
    api.saveExperience.mockResolvedValue(experience);
    const { result } = await load();
    api.getDraft.mockResolvedValue(reopened);

    await act(async () => { await result.current.publish(); });

    expect(api.saveDraft).not.toHaveBeenCalled();
    expect(api.saveExperience).not.toHaveBeenCalled();
    expect(api.getDraft).toHaveBeenCalledTimes(2);
    expect(result.current.published).toBe(published);
    expect(result.current.draft).toEqual(reopened);
    expect(result.current.failures.draft).toBeUndefined();

    // The reopened draft is editable and saves with its own version.
    api.saveDraft.mockResolvedValue(draftAt(T3));
    await act(async () => { await result.current.saveNow(); });
    expect(api.saveDraft).toHaveBeenLastCalledWith(expect.anything(), 'theme-2', T2);
  });

  it('does not put a parked Studio V2 document back into the draft', async () => {
    const published = { id: 'p1', themeId: 'theme-1', layoutJson: { ...layout('tile_aaaa'), experience: { schemaVersion: 2 } } };
    api.publish.mockResolvedValue(published);
    const { result } = await load();
    api.getDraft.mockResolvedValueOnce(draftAt(T1));
    await act(async () => { await result.current.publish(); });
    expect(api.saveExperience).not.toHaveBeenCalled();
    expect(result.current.draft.updatedAt).toBe(T1);
  });

  it('when the draft cannot be reopened, the publish still counts, editing waits, and a retry reopens it', async () => {
    const published = { id: 'p1', themeId: 'theme-1', layoutJson: layout('tile_aaaa', 'tile_bbbb') };
    api.publish.mockResolvedValue(published);
    const { result } = await load();
    api.getDraft.mockRejectedValueOnce(new Error('Service unavailable'));

    let outcome;
    await act(async () => { outcome = await result.current.publish(); });
    expect(outcome).toBe(published);
    expect(result.current.published).toBe(published);
    expect(result.current.draft).toBeNull();
    expect(result.current.failures.draft).toMatch(/^Published\. .*Service unavailable/);
    // Nothing can be saved over a draft that is not open.
    await act(async () => { await expect(result.current.saveDraft(layout(), 'theme-1')).rejects.toThrow(/has not loaded/); });

    const reopened = draftAt(T2, published.layoutJson);
    api.getDraft.mockResolvedValueOnce(reopened);
    api.getDraft.mockClear();
    await act(async () => { await result.current.loadAll(); });
    expect(api.getDraft).toHaveBeenCalledTimes(1);
    expect(api.saveDraft).not.toHaveBeenCalled();
    expect(result.current.draft).toEqual(reopened);
    expect(result.current.failures.draft).toBeUndefined();
  });
});

describe('one write at a time', () => {
  it('a second save waits for the first and carries the version the first returned', async () => {
    const first = deferred();
    api.saveDraft.mockReturnValueOnce(first.promise).mockResolvedValueOnce(draftAt(T2));
    const { result } = await load();

    let a; let b;
    act(() => {
      a = result.current.saveDraft(layout('tile_aaaa'), 'theme-1');
      b = result.current.saveDraft(layout('tile_bbbb'), 'theme-2');
    });
    await act(async () => { await Promise.resolve(); });
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
    expect(api.saveDraft.mock.calls[0][2]).toBe(T0);
    expect(result.current.saving).toBe(true);

    await act(async () => { first.resolve(draftAt(T1)); await a; await b; });
    expect(api.saveDraft).toHaveBeenCalledTimes(2);
    expect(api.saveDraft.mock.calls[1]).toEqual([layout('tile_bbbb'), 'theme-2', T1]);
    expect(result.current.saving).toBe(false);
    expect(result.current.draft.updatedAt).toBe(T2);
  });

  it('a theme change, a template and a revert queue behind one another with fresh versions', async () => {
    const first = deferred();
    api.saveDraft.mockReturnValueOnce(first.promise);
    api.applyTemplate.mockResolvedValue(draftAt(T2));
    api.revertToVersion.mockResolvedValue(draftAt(T3));
    const { result } = await load();

    let p1; let p2;
    act(() => {
      result.current.changeTheme('theme-9');
      p1 = result.current.applyTemplate('tpl-1');
      p2 = result.current.revertToVersion('v-1');
    });
    await act(async () => { await Promise.resolve(); });
    expect(api.applyTemplate).not.toHaveBeenCalled();
    await act(async () => { first.resolve(draftAt(T1, layout('tile_aaaa'), 'theme-9')); await p1; await p2; });
    expect(api.saveDraft).toHaveBeenCalledWith(expect.anything(), 'theme-9', T0);
    expect(api.applyTemplate).toHaveBeenCalledWith('tpl-1', T1);
    expect(api.revertToVersion).toHaveBeenCalledWith('v-1', T2);
    expect(result.current.draft.updatedAt).toBe(T3);
  });

  it('edits made while a save is in flight are kept, and stay unsaved on the new version', async () => {
    const first = deferred();
    api.saveDraft.mockReturnValueOnce(first.promise);
    const { result } = await load();

    let p;
    await act(async () => { p = result.current.saveNow(); await Promise.resolve(); });
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
    expect(api.saveDraft.mock.calls[0][0].tiles).toHaveLength(1);
    act(() => { result.current.addTile('hero_header'); });
    await act(async () => { first.resolve(draftAt(T1)); await p; });
    expect(result.current.draft.updatedAt).toBe(T1);
    expect(result.current.draft.layoutJson.tiles).toHaveLength(2);
    expect(result.current.dirty).toBe(true);
  });

  it('writes queued before a conflict refresh are dropped, never sent over the newer draft', async () => {
    api.saveDraft.mockRejectedValueOnce(Object.assign(new Error('stale'), { statusCode: 409 }));
    const { result } = await load();
    api.getDraft.mockResolvedValue(draftAt(T3, layout('tile_cccc')));

    let a; let b;
    act(() => {
      a = result.current.saveDraft(layout('tile_aaaa'), 'theme-1');
      b = result.current.applyTemplate('tpl-1');
    });
    await act(async () => {
      await expect(a).rejects.toThrow('stale');
      await expect(b).rejects.toThrow(/refreshed/);
    });
    expect(api.applyTemplate).not.toHaveBeenCalled();
    expect(result.current.draft.updatedAt).toBe(T3);
    // The conflict message survives the refresh it triggered.
    expect(result.current.error).toMatch(/another editor/);
  });

  it('the auto-save sends the draft as it is when it fires, with the latest version', async () => {
    const { result } = await load();
    vi.useFakeTimers();
    api.saveDraft.mockResolvedValue(draftAt(T1));
    act(() => { result.current.addTile('hero_header'); });
    act(() => { result.current.addTile('hero_header'); });
    await act(async () => { vi.advanceTimersByTime(AUTO_SAVE_MS); });
    vi.useRealTimers();
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1));
    expect(api.saveDraft.mock.calls[0][0].tiles).toHaveLength(3);
    expect(api.saveDraft.mock.calls[0][2]).toBe(T0);
  });
});

it('warns on closing a changed draft until the save is confirmed', async () => {
  const { result } = await load();
  const wouldLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(wouldLeave()).toBe(true);
  act(() => result.current.addTile('hero_header'));
  expect(wouldLeave()).toBe(false);
  api.saveDraft.mockResolvedValueOnce(draftAt(T2, result.current.draft.layoutJson));
  await act(async () => { await result.current.saveNow(); });
  expect(wouldLeave()).toBe(true);
});
