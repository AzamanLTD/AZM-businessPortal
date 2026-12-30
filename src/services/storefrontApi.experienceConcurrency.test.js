import { describe, expect, it, vi, beforeEach } from 'vitest';

const request = vi.fn();
vi.mock('@/lib/apiCore', () => ({ request }));

const { storefrontApi } = await import('./storefrontApi');

beforeEach(() => request.mockReset());

describe('storefrontApi.getExperience', () => {
  it('reads the business experience settings', async () => {
    request.mockResolvedValueOnce({ success: true, data: { category: 'FOOD_BEVERAGE', blueprint: { preset: 'DINING_JOURNEY' } } });
    const out = await storefrontApi.getExperience();
    expect(request).toHaveBeenCalledWith('/api/storefront/me/experience', undefined);
    expect(out).toEqual({ category: 'FOOD_BEVERAGE', blueprint: { preset: 'DINING_JOURNEY' } });
  });
});

describe('storefrontApi.saveExperience', () => {
  const loaded = '2026-09-04T18:20:00.123Z';
  const blueprint = { preset: 'DINING_JOURNEY', navigation: { mode: 'CONTEXTUAL' } };

  it('rejects unsafe or future welcomes before sending and does not accept a negative acknowledgement', async () => {
    const welcome = { version: 1, template: 'signature', palette: 'brand', motion: 'settle' };
    for (const invalid of [{ ...welcome, actions: ['custom'] }, { ...welcome, version: 2 }, { ...welcome, palette: 'url' }]) {
      await expect(storefrontApi.saveExperience({ ...blueprint, welcome: invalid }, loaded)).rejects.toThrow(/unsupported/);
    }
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce({ success: false, data: { ...blueprint, welcome }, draftUpdatedAt: loaded });
    await expect(storefrontApi.saveExperience({ ...blueprint, welcome }, loaded)).rejects.toThrow(/could not confirm/);
  });

  it('names the version the settings were loaded with, and never asks for a newer one', async () => {
    request.mockResolvedValueOnce({ success: true, data: { ...blueprint, schemaVersion: 1 }, draftUpdatedAt: '2026-09-04T18:21:00.456Z' });

    const result = await storefrontApi.saveExperience(blueprint, loaded);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('/api/storefront/me/experience', {
      method: 'PUT',
      body: JSON.stringify({ ...blueprint, expectedUpdatedAt: loaded }),
    });
    // The server's normalized blueprint comes back, with the next version.
    expect(result).toEqual({ blueprint: { ...blueprint, schemaVersion: 1 }, draftUpdatedAt: '2026-09-04T18:21:00.456Z' });
  });

  it('never sends the layout (the server keeps the tiles)', async () => {
    request.mockResolvedValueOnce({ success: true, data: { preset: 'SHOP_FLOOR' }, draftUpdatedAt: loaded });
    await storefrontApi.saveExperience({ preset: 'SHOP_FLOOR' }, loaded);
    const sent = JSON.parse(request.mock.calls[0][1].body);
    expect(sent).toEqual({ preset: 'SHOP_FLOOR', expectedUpdatedAt: loaded });
    expect(sent).not.toHaveProperty('layoutJson');
  });

  it('sends nothing when the version is not known', async () => {
    await expect(storefrontApi.saveExperience(blueprint)).rejects.toThrow('Nothing was saved');
    expect(request).not.toHaveBeenCalled();
  });

  it('passes a conflict on with its status and code', async () => {
    const stale = Object.assign(new Error('Draft was modified'), { statusCode: 409, code: 'STOREFRONT_DRAFT_STALE' });
    request.mockRejectedValueOnce(stale);
    await expect(storefrontApi.saveExperience(blueprint, loaded)).rejects.toBe(stale);
  });
});
