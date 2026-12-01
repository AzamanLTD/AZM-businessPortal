// A storefront read that fails is a failure, never "nothing here".
//
// GET /api/storefront/me/draft gets or creates the draft, so a failure there
// is never "no draft yet". The editor used to swallow it into an empty canvas
// ("Start building"); a layout started from there was saved without the
// draft's updatedAt, which skips the server's conflict check, and so wrote
// over the business's real storefront. Now the failure is kept, the editor
// says so, and nothing is saved or published until the draft has loaded.
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getDraft: vi.fn(), listThemes: vi.fn(), listWidgets: vi.fn(), checkEligibility: vi.fn(),
  getPublishedLayout: vi.fn(), saveDraft: vi.fn(), publish: vi.fn(),
  applyTemplate: vi.fn(), revertToVersion: vi.fn(),
}));
vi.mock('@/services/storefrontApi', () => ({ storefrontApi: api }));

import { useStorefront } from './useStorefront';

const draft = { id: 'd1', themeId: 't1', updatedAt: '2026-12-01T10:00:00.000Z', layoutJson: { schemaVersion: 1, gridColumns: 4, tiles: [] } };

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.getDraft.mockResolvedValue(draft);
  api.listThemes.mockResolvedValue([]);
  api.listWidgets.mockResolvedValue([{ widgetType: 'hero_header' }]);
  api.checkEligibility.mockResolvedValue(null);
  api.getPublishedLayout.mockResolvedValue(null);
  api.saveDraft.mockResolvedValue(draft);
  api.publish.mockResolvedValue({ ok: true });
});

const load = async () => {
  const hook = renderHook(() => useStorefront('bp-1'));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
};

describe('a storefront read that fails', () => {
  it('a draft that did not load is a failure, and nothing is saved or published over it', async () => {
    api.getDraft.mockRejectedValue(Object.assign(new Error('Service unavailable'), { statusCode: 503 }));
    const { result } = await load();
    expect(result.current.failures.draft).toBe('Service unavailable');
    expect(result.current.draft).toBeNull();

    await act(async () => {
      await expect(result.current.saveDraft({ schemaVersion: 1, tiles: [] }, 't1')).rejects.toThrow(/has not loaded/);
      await expect(result.current.publish()).rejects.toThrow(/has not loaded/);
      await expect(result.current.applyTemplate('tpl-1')).rejects.toThrow(/has not loaded/);
      await expect(result.current.revertToVersion('v-1')).rejects.toThrow(/has not loaded/);
    });
    expect(api.saveDraft).not.toHaveBeenCalled();
    expect(api.publish).not.toHaveBeenCalled();
    expect(api.applyTemplate).not.toHaveBeenCalled();
    expect(api.revertToVersion).not.toHaveBeenCalled();
  });

  it('once the draft loads on a retry, saving works again', async () => {
    api.getDraft.mockRejectedValueOnce(new Error('Service unavailable'));
    const { result } = await load();
    expect(result.current.failures.draft).toBeTruthy();
    await act(async () => { await result.current.loadAll(); });
    expect(result.current.failures.draft).toBeUndefined();
    await act(async () => { await result.current.saveDraft(draft.layoutJson, 't1'); });
    expect(api.saveDraft).toHaveBeenCalledWith(expect.anything(), 't1', draft.updatedAt);
  });

  it('widgets and themes that did not load are failures, not empty lists', async () => {
    api.listWidgets.mockRejectedValue(new Error('Not found'));
    api.listThemes.mockRejectedValue(new Error('Not found'));
    const { result } = await load();
    expect(result.current.failures).toMatchObject({ widgets: 'Not found', themes: 'Not found' });
    expect(result.current.failures.draft).toBeUndefined();
    expect(result.current.widgets).toEqual([]);
  });

  it('with everything loaded there are no failures', async () => {
    const { result } = await load();
    expect(result.current.failures).toEqual({});
  });
});
