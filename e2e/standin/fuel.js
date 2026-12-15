// e2e/standin/fuel.js
// =============================================================================
// A stand-in for the Fuel station's two reads. The backend serves neither yet:
// these are the shapes the Fuel design note defines (AZM-Planning design-notes/
// 2026-12-13_fuel-vertical.md, parts 5 and 7), with made-up station data, so the
// Forecourt card can be clicked through in the demo build (`npm run demo`,
// which asks for them in src/components/fuel3d/fuelFeed.js). One pump has no
// state and one tank has no reading on purpose: the card shows those as dashes.
// =============================================================================

export function fuelStandIn(q) {
  const failing = (q.get('fail') || '').split(',').includes('fuel');
  const empty = q.has('empty');
  const ago = (mins) => new Date(Date.now() - mins * 60000).toISOString();
  const ok = (body) => ({ status: 200, body });
  const down = { status: 500, body: { success: false, message: 'Internal error' } };

  const pumps = { pumps: [
    { pumpId: 'p1', number: 1, islandId: 'i1', state: 'DISPENSING', attendant: { name: 'Kofi Mensah' } },
    { pumpId: 'p2', number: 2, islandId: 'i1', state: 'IDLE', attendant: { name: 'Kofi Mensah' } },
    { pumpId: 'p3', number: 3, islandId: 'i1', state: 'WAITING', attendant: { name: 'Ama Boateng' } },
    { pumpId: 'p4', number: 4, islandId: 'i2', state: 'OFFLINE' },
    { pumpId: 'p5', number: 5, islandId: 'i2' },
    { pumpId: 'p6', number: 6, islandId: 'i2', state: 'ISSUE', attendant: { name: 'Yaw Owusu' } },
  ] };
  const tanks = { tanks: [
    { tankId: 't1', label: 'Tank 1', grade: 'Diesel', capacityL: 20000, lastDipL: 13500, lastDipAt: ago(14), estimatedNowL: null, reorderLevelL: 4000 },
    { tankId: 't2', label: 'Tank 2', grade: 'Petrol 95', capacityL: 20000, lastDipL: 5200, lastDipAt: ago(190), estimatedNowL: 3100, reorderLevelL: 4000 },
    { tankId: 't3', label: 'Tank 3', grade: 'Petrol 91', capacityL: 15000 },
  ] };

  const answer = (body) => () => (failing ? down : ok(empty ? { [Object.keys(body)[0]]: [] } : body));
  return {
    routes: [
      { verb: 'GET', pattern: /^\/api\/fuel\/pumps$/, feed: 'fuel', answer: answer(pumps) },
      { verb: 'GET', pattern: /^\/api\/fuel\/tanks$/, feed: 'fuel', answer: answer(tanks) },
    ],
  };
}
