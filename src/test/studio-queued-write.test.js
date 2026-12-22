import { afterEach, expect, it, vi } from 'vitest';
import { storefrontApi } from '@/services/storefrontApi';

afterEach(() => {
  localStorage.removeItem('biz_user');
  vi.unstubAllGlobals();
});

it.each([null, '{"id":2}', 'broken'])('blocks an old editor when the current identity becomes %s', async (next) => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('biz_user', '{"id":1}');
  const editor = storefrontApi.at('same-shop');
  if (next === null) localStorage.removeItem('biz_user');
  else localStorage.setItem('biz_user', next);
  await expect(editor.saveDraft({}, 'light', '2026-12-22T12:00:00Z')).rejects.toThrow(/signed-in person changed/);
  expect(fetch).not.toHaveBeenCalled();
});
