import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useStorefront } from '@/hooks/useStorefront';

vi.mock('@/services/storefrontApi', () => ({
  storefrontApi: {
    getDraft: async () => ({
      updatedAt: '2026-12-22T13:00:00.000Z',
      themeId: 'light',
      layoutJson: { schemaVersion: 1, gridColumns: 4, tiles: [] },
    }),
    listThemes: async () => [],
    listWidgets: async () => [],
    getPublishedLayout: async () => null,
    saveDraft: async () => { throw new Error('Offline'); },
  },
}));

async function editor(user) {
  const view = renderHook(() => useStorefront('same-shop', user));
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

it('keeps a refused edit for its author even if a colleague opens the same shop first', async () => {
  const first = await editor(1);
  act(() => first.result.current.addTile('hero_header', { title: 'Private draft' }));
  expect(first.result.current.dirty).toBe(true);
  first.unmount();
  const colleague = await editor(2);
  expect(colleague.result.current.setAside).toBeNull();
  colleague.unmount();
  const author = await editor(1);
  expect(author.result.current.setAside.layoutJson.tiles[0].props.title).toBe('Private draft');
  author.unmount();
});
