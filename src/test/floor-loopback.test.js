// Run explicitly with VITE_API_URL=http://127.0.0.1:53117 and FLOOR_LAB=1.
import { expect, it, vi } from 'vitest';
import { floorAttentionApi } from '../lib/floorAttentionApi';
import { request } from '../lib/apiCore';

it.runIf(process.env.FLOOR_LAB === '1')('claims a QR arrival for the mobile client and checks its previous handoff', async () => {
  const origin = 'http://127.0.0.1:53117';
  expect(import.meta.env.VITE_API_URL).toBe(origin);
  const send = globalThis.fetch;
  let id = 2;
  vi.stubGlobal('fetch', (url, options) => {
    if (new URL(url).origin !== origin) throw new Error('Local floor server only');
    const headers = new Headers(options.headers);
    headers.set('x-lab-user', String(id));
    return send(url, { ...options, headers, redirect: 'error' });
  });
  try {
    const who = { businessId: 'eat-lab' };
    const headers = { 'x-azaman-business': who.businessId };
    const snapshot = await request('/api/dine-in/floor', { headers });
    const previous = snapshot.floor.tables.find(t => t.table?.label === 'Table 5');
    expect(previous).toBeTruthy();
    if (process.env.FLOOR_RETURN === '1') {
      expect(previous.waiter.id).toBe(4);
      id = 4;
      const released = await request('/api/dine-in/floor/tabs/' + previous.tabId + '/release', { method: 'POST', headers });
      expect(released.table.waiter).toBeNull();
    }
    for (id of [2, 3, 4]) {
      const result = await floorAttentionApi.read(who);
      const alert = result.alerts.find(a => a.tabId === previous.tabId);
      if (!alert) continue;
      expect(alert.kind).toBe('ARRIVAL');
      expect((await floorAttentionApi.claim(who, alert.tabId)).mine).toBe(true);
      expect((await floorAttentionApi.read(who)).alerts.some(a => a.tabId === alert.tabId)).toBe(false);
      return;
    }
    throw new Error('Nobody received Table 5');
  } finally {
    vi.unstubAllGlobals();
  }
});
