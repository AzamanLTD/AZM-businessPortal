// e2e/standin/fuel.js
// =============================================================================
// A stand-in for the Fuel station. The board of what a station has and what it
// costs is on the server (/api/business-os/fuel). The pumps and tanks are not:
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

  // ── The board: what each station has, its price, and when it was said ──────
  const GRADES = [
    { id: 'PETROL', label: 'Petrol', unit: 'litre' }, { id: 'PREMIUM', label: 'Premium petrol', unit: 'litre' },
    { id: 'DIESEL', label: 'Diesel', unit: 'litre' }, { id: 'LPG', label: 'Gas (LPG)', unit: 'kilogram' },
  ];
  const line = (grade, isAvailable, saidMins, priceGhs, pricedMins) => ({ grade, isAvailable, saidAt: ago(saidMins), saidBy: 'Kofi Mensah', priceGhs, pricedAt: priceGhs ? ago(pricedMins) : null, pricedBy: priceGhs ? 'Abena Mensah' : null });
  const stations = empty ? [] : [
    { id: 'st1', label: 'Spintex Road', address: '14 Spintex Road', city: 'Accra', board: [line('PETROL', true, 16 * 60, '15.50', 4 * 1440), line('DIESEL', true, 16 * 60, '16.20', 4 * 1440)] },
    { id: 'st2', label: 'Tema Community 1', address: '3 Harbour Road', city: 'Tema', board: [line('PETROL', true, 25, '15.50', 90), line('PREMIUM', true, 25, null), line('DIESEL', false, 70, '16.20', 90), line('LPG', true, 25, '18.00', 9 * 1440)] },
    { id: 'st3', label: 'Kasoa', address: 'Old Winneba Road', city: 'Kasoa', board: [] },
  ];
  const shown = (l) => {
    const grade = GRADES.find((g) => g.id === l.grade);
    const fresh = Date.now() - Date.parse(l.saidAt) <= 12 * 3600_000;
    return { ...l, label: grade.label, unit: grade.unit, state: !fresh ? 'NOT_CONFIRMED' : l.isAvailable ? 'AVAILABLE' : 'FINISHED' };
  };
  const inOrder = (rows) => [...rows].sort((a, b) => GRADES.findIndex((g) => g.id === a.grade) - GRADES.findIndex((g) => g.id === b.grade));
  const board = () => ok({ success: true, freshHours: 12, grades: GRADES, everyStation: true, stations: stations.map((s) => ({ ...s, board: inOrder(s.board).map(shown) })) });
  const saved = (station) => ok({ success: true, station: { ...station, board: inOrder(station.board).map(shown) } });
  const at = (id) => stations.find((s) => s.id === id);
  const gone = { status: 404, body: { success: false, message: 'This station is not there any more.' } };
  const say = (m, sent) => {
    const station = at(m[1]);
    if (!station) return gone;
    let row = station.board.find((l) => l.grade === m[2]);
    if (!row) {
      if (sent.isAvailable === undefined) return { status: 400, body: { success: false, code: 'AVAILABLE_REQUIRED', message: 'Say first whether you have it.' } };
      row = line(m[2], true, 0, null); station.board.push(row);
    }
    if (sent.isAvailable !== undefined) { row.isAvailable = sent.isAvailable; row.saidAt = ago(0); }
    if (sent.priceGhs !== undefined) { row.priceGhs = sent.priceGhs; row.pricedAt = sent.priceGhs ? ago(0) : null; }
    return saved(station);
  };

  const answer = (body) => () => (failing ? down : ok(empty ? { [Object.keys(body)[0]]: [] } : body));
  return {
    routes: [
      { verb: 'GET', pattern: /^\/api\/business-os\/fuel\/stations$/, feed: 'fuel', answer: board },
      { verb: 'PUT', pattern: /^\/api\/business-os\/fuel\/stations\/([^/]+)\/grades\/([A-Z]+)$/, answer: say },
      { verb: 'DELETE', pattern: /^\/api\/business-os\/fuel\/stations\/([^/]+)\/grades\/([A-Z]+)$/, answer: (m) => {
        const station = at(m[1]);
        if (!station) return gone;
        station.board = station.board.filter((l) => l.grade !== m[2]);
        return saved(station);
      } },
      { verb: 'POST', pattern: /^\/api\/business-os\/fuel\/stations\/([^/]+)\/still-right$/, answer: (m, sent) => {
        const station = at(m[1]);
        if (!station) return gone;
        const reviewed = sent?.expectedBoard;
        if (!reviewed || reviewed.length !== station.board.length || station.board.some(l =>
          !reviewed.some(r => r.grade === l.grade && r.priceGhs === l.priceGhs && r.isAvailable === l.isAvailable))) {
          return { status: 409, body: { success: false, code: 'BOARD_CHANGED' } };
        }
        station.board.forEach((l) => { l.saidAt = ago(0); if (l.priceGhs) l.pricedAt = ago(0); });
        return saved(station);
      } },
      { verb: 'PUT', pattern: /^\/api\/business-os\/fuel\/grades\/([A-Z]+)\/price$/, answer: (m, sent) => {
        stations.forEach((s) => s.board.filter((l) => l.grade === m[1]).forEach((l) => { l.priceGhs = sent.priceGhs; l.pricedAt = ago(0); }));
        const changed = stations.filter(s => s.board.some(l => l.grade === m[1])).length;
        return ok({ ...board().body, changed });
      } },
      { verb: 'GET', pattern: /^\/api\/fuel\/pumps$/, feed: 'fuel', answer: answer(pumps) },
      { verb: 'GET', pattern: /^\/api\/fuel\/tanks$/, feed: 'fuel', answer: answer(tanks) },
    ],
  };
}
