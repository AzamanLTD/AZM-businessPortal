import { afterEach, describe, expect, it, vi } from 'vitest';
import setup from '../e2e/real/globalSetup.js';
import { API, assertLocal, forgetAll, ownerOf } from '../e2e/real/accounts.js';

vi.mock('../e2e/real/accounts.js', () => ({
  API: 'http://localhost:3210', enabled: true,
  HOTEL: 'hotel', RESTAURANT: 'restaurant', TRANSIT: 'transit',
  STAFF: {}, OWNERS: {}, ADMIN: null,
  assertLocal: vi.fn(), forgetAll: vi.fn(), remember: vi.fn(),
  mustApi: vi.fn(), session: vi.fn(),
  ownerOf: vi.fn(async (category) => ({ business: { id: category } })),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('local suite health check', () => {
  it('accepts a healthy response without database details', async () => {
    const request = vi.fn(async () => Response.json({ status: 'healthy' }));
    vi.stubGlobal('fetch', request);
    await setup();
    expect(assertLocal).toHaveBeenCalledBefore(request);
    expect(request).toHaveBeenCalledWith(`${API}/health`, { redirect: 'error' });
    expect(ownerOf).toHaveBeenCalledTimes(3);
  });

  it.each([
    [503, { status: 'healthy' }],
    [200, { status: 'unhealthy', database: 'connected' }],
    [200, { database: 'connected' }],
    [200, null],
  ])('stops before changing sessions on HTTP %i with %j', async (status, body) => {
    vi.stubGlobal('fetch', async () => Response.json(body, { status }));
    await expect(setup()).rejects.toThrow('GET /health');
    expect(forgetAll).not.toHaveBeenCalled();
    expect(ownerOf).not.toHaveBeenCalled();
  });
});
