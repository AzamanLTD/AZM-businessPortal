import { describe, expect, it } from 'vitest';
import {
  aisleText, aisleWarnings, chairPlaces, layoutScene, nudgeSpot, radiansToStoredDegrees, sceneToSpot, serverStatusOf, spokenStatus,
  spotToScene, turnDegrees, twinVisual, UNKNOWN_LABEL,
} from './floorTwinModel';

const table = (id, status, extra = {}) => ({ id, label: `Table ${id}`, currentTab: status ? { status } : null, ...extra });
const spot = (x, y, over = {}) => ({ x, y, w: 100, h: 100, shape: 'rectangle', size: null, seats: null, rotation: 0, ...over });

describe('what a table shows', () => {
  it('dresses only the statuses the server really sent', () => {
    expect(twinVisual(table('a', null))).toMatchObject({ key: 'FREE', label: 'Free', dressing: 'free', known: true });
    expect(twinVisual(table('a', 'SEATED')).dressing).toBe('seated');
    expect(twinVisual(table('a', 'EATING')).dressing).toBe('ordered');
    expect(twinVisual(table('a', 'FINALIZED')).dressing).toBe('bill');
    expect(twinVisual(table('a', 'PAID')).dressing).toBe('paid');
    expect(twinVisual(table('a', 'CLEANING')).dressing).toBe('clearing');
  });

  it('keeps an unknown status unknown: a dash, never free and never paid', () => {
    for (const t of [table('a', 'SOMETHING_NEW'), { id: 'b', label: 'B', currentTab: {} }, null]) {
      const v = twinVisual(t);
      expect(v).toMatchObject({ label: UNKNOWN_LABEL, known: false, dressing: 'unknown', tone: 'neutral' });
      expect(spokenStatus(v)).toBe('status unknown');
    }
  });

  it('reports the server status as TwinStateFrame compares it, undefined when nothing was loaded', () => {
    expect(serverStatusOf(table('a', null))).toBe('FREE');
    expect(serverStatusOf(table('a', 'ORDERED'))).toBe('ORDERED');
    expect(serverStatusOf({ id: 'x', currentTab: {} })).toBeNull();
    expect(serverStatusOf(undefined)).toBeUndefined();
  });

  it('pulls chairs out for guests and tucks them in for an empty or unknown table', () => {
    const base = { shape: 'round', seats: 4, dims: { radius: 0.6, width: 1.2, depth: 1.2, shape: 'round' } };
    const out = chairPlaces({ ...base, visual: twinVisual(table('a', 'SEATED')) })[0];
    const tucked = chairPlaces({ ...base, visual: twinVisual(table('a', null)) })[0];
    expect(Math.hypot(out.x, out.z)).toBeGreaterThan(Math.hypot(tucked.x, tucked.z));
    expect(chairPlaces({ ...base, seats: null, visual: twinVisual(table('a', null)) })).toEqual([]);
  });
});

describe('placing tables', () => {
  const tables = [table('a', null), table('b', 'PAID')];
  const layout = (t) => (t.id === 'a' ? spot(80, 80) : spot(400, 200, { rotation: 45, seats: 4 }));

  it('centres the room on the tables and keeps a margin round them', () => {
    const s = layoutScene(tables, layout);
    expect(s.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(s.room.x0).toBeCloseTo(-s.room.x1);
    expect(s.room.z0).toBeCloseTo(-s.room.z1);
    expect(s.room.width).toBeGreaterThanOrEqual(8);
    expect(s.items[1].rotationDeg).toBe(45);
    expect(s.items[1].seats).toBe(4);
    expect(s.items[0].seats).toBeNull();
    expect(s.items[1].visual.dressing).toBe('paid');
  });

  it('is still a room with no tables', () => {
    const s = layoutScene([], layout);
    expect(s.items).toEqual([]);
    expect(s.room.width).toBe(8);
    expect(s.room.depth).toBe(6);
  });

  it('snaps a carried table to the 10 cm grid and keeps it in the room', () => {
    const s = layoutScene(tables, layout);
    const item = s.items[0];
    const moved = sceneToSpot([item.x + 0.234, item.z + 0.117], item, s);
    expect(moved.x % 4).toBe(0);
    expect(moved.y % 4).toBe(0);
    expect(moved.x).toBeGreaterThan(80);
    const far = sceneToSpot([500, 500], item, s);
    const back = spotToScene(far, item, s.origin);
    expect(back[0] + item.w / 2).toBeLessThanOrEqual(s.room.x1 + 0.05);
    expect(back[1] + item.h / 2).toBeLessThanOrEqual(s.room.z1 + 0.05);
    expect(sceneToSpot([-500, -500], item, s).x).toBeGreaterThanOrEqual(0);
  });

  it('puts a table back where it was saved when it is not moved', () => {
    const s = layoutScene(tables, layout);
    const item = s.items[0];
    const centre = spotToScene({ x: 80, y: 80 }, item, s.origin);
    expect(centre[0]).toBeCloseTo(item.x);
    expect(centre[1]).toBeCloseTo(item.z);
    expect(sceneToSpot(centre, item, s)).toEqual({ x: 80, y: 80 });
  });
});

describe('turning and nudging', () => {
  it('turns in 15 degree steps, clockwise on the plan, and stays in 0..345', () => {
    expect(turnDegrees(0)).toBe(15);
    expect(turnDegrees(345)).toBe(0);
    expect(turnDegrees(0, -1)).toBe(345);
    expect(turnDegrees(38, 1)).toBe(60);
    expect(turnDegrees(undefined)).toBe(15);
  });

  it('reads a heading from the pointer as a saved turn', () => {
    expect(radiansToStoredDegrees(0)).toBe(0);
    expect(radiansToStoredDegrees(-Math.PI / 2)).toBe(90);
    expect(radiansToStoredDegrees(Math.PI / 2)).toBe(270);
    expect(radiansToStoredDegrees((16 * Math.PI) / 180)).toBe(345);
  });

  it('moves a table one 10 cm step with an arrow and a metre with Shift, never below the plan', () => {
    expect(nudgeSpot({ x: 40, y: 40 }, 'ArrowRight')).toEqual({ x: 44, y: 40 });
    expect(nudgeSpot({ x: 40, y: 40 }, 'ArrowDown', true)).toEqual({ x: 40, y: 80 });
    expect(nudgeSpot({ x: 2, y: 0 }, 'ArrowLeft')).toEqual({ x: 0, y: 0 });
    expect(nudgeSpot({ x: 2, y: 0 }, 'a')).toBeNull();
  });
});

describe('aisles', () => {
  const at = (id, x, z, w = 2, h = 2) => ({ id, label: id, x, z, w, h });
  it('flags tables that overlap or leave under 90 cm', () => {
    const found = aisleWarnings([at('A', 0, 0), at('B', 2.5, 0), at('C', 10, 0), at('D', 0.5, 0.5)]);
    const pair = (a, b) => found.find((f) => f.a === a && f.b === b);
    expect(pair('A', 'B')).toMatchObject({ overlap: false, gapM: 0.5 });
    expect(pair('A', 'D').overlap).toBe(true);
    expect(pair('A', 'C')).toBeUndefined();
    expect(aisleText(pair('A', 'B'))).toBe('A and B leave 50 cm for an aisle; it needs 90 cm.');
    expect(aisleText(pair('A', 'D'))).toBe('A and D overlap.');
  });
  it('accepts exactly 90 cm', () => {
    expect(aisleWarnings([at('A', 0, 0), at('B', 2.9, 0)])).toEqual([]);
  });
});
