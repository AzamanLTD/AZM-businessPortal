import { beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from './apiCore';
import { restaurantOpsApi } from './marketplaceApi';

vi.mock('./apiCore', () => ({ request: vi.fn() }));

describe('dish availability confirmation', () => {
  beforeEach(() => request.mockReset());
  const change = { productId: 'rice', is86ed: true };
  it.each([null, undefined, 'false', 1])('never sends an ambiguous flag %s', async (is86ed) => {
    await expect(restaurantOpsApi.toggle86({ ...change, is86ed })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it.each([null, {}, { success: true }, { success: false, product: { id: 'rice', isAvailable: false } },
    { success: true, product: { id: 'rice', isAvailable: true } },
    { success: true, product: { id: 'soup', isAvailable: false } },
  ])('refuses a mismatched answer %j', async (answer) => {
    request.mockResolvedValue(answer);
    await expect(restaurantOpsApi.toggle86(change)).rejects.toThrow(/unconfirmed/);
  });
  it.each([true, false])('accepts the confirmed change %s', async (is86ed) => {
    const response = { success: true, product: { id: 'rice', isAvailable: !is86ed } };
    request.mockResolvedValue(response);
    expect(await restaurantOpsApi.toggle86({ ...change, is86ed })).toBe(response);
  });
});
