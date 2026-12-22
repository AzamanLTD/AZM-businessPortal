// The demo build: the five twin switches are on in .env.demo, every vertical's
// pages are answered by the stand-in servers, the Fuel reads and the storefront
// draft exist, and the demo page links every vertical. A page that a vertical
// reaches and the stand-in does not answer would show its failure state to the
// owner clicking through, so each answer is checked here.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { homeStandIn } from '../../e2e/standin/home';
import { transitStandIn } from '../../e2e/standin/transit';
import { growthStandIn } from '../../e2e/standin/growth';
import { fuelStandIn } from '../../e2e/standin/fuel';
import { storefrontStandIn } from '../../e2e/standin/storefront';
import { serve } from '../../e2e/standin/serve';
import { pumpsFrom, tanksFrom, forecourtCounts } from '@/components/fuel3d/fuelModel';

const root = resolve(__dirname, '..', '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const ask = async (path, init) => {
  const res = await window.fetch(path, init);
  return { status: res.status, body: await res.json() };
};
const mount = (type, extra = '') => {
  const q = new URLSearchParams(`type=${type}${extra}`);
  const home = homeStandIn(q);
  serve([...home.routes, ...transitStandIn(q, home.who).routes, ...growthStandIn(q, home.who).routes, ...fuelStandIn(q).routes, ...storefrontStandIn(q).routes]);
};

describe('the demo build', () => {
  it('has every 3D twin on, and nothing secret in it', () => {
    const env = read('.env.demo');
    ['VITE_FLOOR_3D', 'VITE_BUILDING_3D', 'VITE_SHELF_3D', 'VITE_RIDE_3D', 'VITE_FUEL_3D'].forEach((k) => expect(env).toMatch(new RegExp(`^${k}=true$`, 'm')));
    expect(env.split('\n').filter((l) => /^[A-Z_]+=/.test(l)).every((l) => /^VITE_[A-Z0-9_]+_3D=true$/.test(l))).toBe(true);
    expect(env).not.toMatch(/https?:\/\/|key|token|secret/i);
  });

  it('starts with `npm run demo` on its own port, and its page links the five verticals', () => {
    expect(JSON.parse(read('package.json')).scripts.demo).toMatch(/--mode demo/);
    const page = read('e2e/demo.html');
    ['RESTAURANT', 'RETAIL', 'HOTEL', 'TRANSIT', 'FUEL'].forEach((t) => expect(page).toContain(`type=${t}`));
    expect(page).not.toMatch(/REAL_ESTATE|USDC/);
  });
});

describe('the stand-ins answer what the five verticals open', () => {
  it.each(['RESTAURANT', 'RETAIL', 'HOTEL', 'TRANSIT', 'FUEL'])('%s: orders, money and the storefront draft', async (type) => {
    mount(type);
    expect((await ask('/api/business/orders/stats')).status).toBe(200);
    expect((await ask('/api/business-os/finance/dashboard')).status).toBe(200);
    const draft = await ask('/api/storefront/me/draft');
    expect(draft.status).toBe(200);
    expect(draft.body.data.layoutJson.experience.pages[0].root.length).toBeGreaterThan(0);
    expect((await ask('/api/storefront/widgets')).status).toBe(200);
  });

  it('keeps Experience Studio settings for the business\'s category, and refuses a save over a newer draft', async () => {
    mount('HOTEL', '&fresh=1');
    const path = '/api/storefront/me/experience';
    const put = (body) => ask(path, { method: 'PUT', body: JSON.stringify(body) });
    const { blueprint, category, draftUpdatedAt } = (await ask(path)).body.data;
    expect([category, blueprint.preset, blueprint.commit.persistentTray]).toEqual(['HOSPITALITY', 'BUILDING_WALK', false]);
    const { updatedAt } = (await ask('/api/storefront/me/draft')).body.data;
    expect(draftUpdatedAt).toBe(updatedAt);
    expect((await put(blueprint)).status).toBe(428);
    const saved = await put({ ...blueprint, motion: { tempo: 'QUICK' }, commit: { style: 'PAPER_RIP', persistentTray: true }, expectedUpdatedAt: updatedAt });
    expect(saved.body.data).toMatchObject({ motion: { tempo: 'QUICK' }, commit: { style: 'MATERIAL', persistentTray: false } });
    expect(await put({ ...blueprint, expectedUpdatedAt: updatedAt })).toMatchObject({ status: 409, body: { code: 'STOREFRONT_DRAFT_STALE' } });
    mount('HOTEL');
    expect((await ask(path)).body.data.blueprint.motion.tempo).toBe('QUICK');
  });

  it('Ride: trips for the route board', async () => {
    mount('TRANSIT');
    const trips = await ask('/api/business-os/transit/trips');
    expect(trips.status).toBe(200);
    expect(JSON.stringify(trips.body).length).toBeGreaterThan(50);
  });
});

describe('the Fuel stand-in', () => {
  it('answers the two reads in the design note\'s shapes, with a pump and a tank left unreported on purpose', async () => {
    mount('FUEL');
    const pumps = pumpsFrom((await ask('/api/fuel/pumps')).body);
    const tanks = tanksFrom((await ask('/api/fuel/tanks')).body, Date.now());
    expect(pumps).toHaveLength(6);
    expect(tanks).toHaveLength(3);
    const counts = forecourtCounts({ pumps, tanks });
    expect(counts.unknownPumps).toBe(1);
    expect(counts.unknownTanks).toBe(1);
    expect(counts.issues).toBe(1);
    expect(counts.offline).toBe(1);
  });

  it('can be empty or failing, as the page must also be seen', async () => {
    mount('FUEL', '&empty=1');
    expect((await ask('/api/fuel/pumps')).body.pumps).toEqual([]);
    mount('FUEL', '&fail=fuel');
    expect((await ask('/api/fuel/tanks')).status).toBe(500);
  });

  it('is asked of only in the demo build: a normal build never contains the request', () => {
    const feed = read('src/components/fuel3d/fuelFeed.js');
    expect(feed).toContain("import.meta.env.MODE === 'demo'");
    expect(feed).toMatch(/useNotServedFeed/);
  });
});
