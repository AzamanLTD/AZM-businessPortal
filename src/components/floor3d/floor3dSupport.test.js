import { describe, expect, it } from 'vitest';
import {
  CHAIR_GAP, CHAIR_PITCH, chairSpots, floor3dBlocker, MIN_TILE, PX_PER_UNIT, readFloorView, recordedSize, saveFloorView, sceneTables,
  stillReason, tableDimensions, tileSize,
} from './floor3dSupport';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

const fakeWindow = ({ reduced = false, cores = 8, memoryGb = 8, webgl = true } = {}) => ({
  matchMedia: (q) => ({ matches: reduced && q.includes('reduce') }),
  navigator: { hardwareConcurrency: cores, deviceMemory: memoryGb },
  document: { createElement: () => ({ getContext: () => (webgl ? {} : null) }) },
});

describe('when 3D may show', () => {
  it('a capable device may', () => expect(floor3dBlocker(fakeWindow())).toBeNull());
  it('reduced motion turns it off', () => expect(floor3dBlocker(fakeWindow({ reduced: true }))).toBe('reduced-motion'));
  it('a weak device keeps 2D', () => {
    expect(floor3dBlocker(fakeWindow({ cores: 2 }))).toBe('weak-device');
    expect(floor3dBlocker(fakeWindow({ memoryGb: 2 }))).toBe('weak-device');
  });
  it('no WebGL keeps 2D', () => expect(floor3dBlocker(fakeWindow({ webgl: false }))).toBe('no-webgl'));
  it('no window keeps 2D', () => expect(floor3dBlocker(null)).toBe('unsupported'));
});

describe('the saved choice', () => {
  it('is 2D until someone chooses 3D, and is per person', () => {
    const s = memory();
    expect(readFloorView('u1', s)).toBe('2d');
    saveFloorView('u1', '3d', s);
    expect(readFloorView('u1', s)).toBe('3d');
    expect(readFloorView('u2', s)).toBe('2d');
  });
  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(readFloorView('u1', broken)).toBe('2d');
    expect(() => saveFloorView('u1', '3d', broken)).not.toThrow();
  });
});

describe('scene placement', () => {
  const tables = [
    { id: 'a', label: 'T1', metadata: { positionX: 0, positionY: 0, shape: 'round', seats: 4 } },
    { id: 'b', label: 'T2', metadata: { positionX: 400, positionY: 0 } },
  ];
  const layoutOf = (t) => ({ x: t.metadata.positionX, y: t.metadata.positionY, shape: t.metadata.shape === 'round' ? 'round' : 'rectangle', seats: t.metadata.seats ?? null });

  it('keeps the 2D plan’s spacing, centred on the floor', () => {
    const { items } = sceneTables(tables, layoutOf, 100);
    expect(items[1].x - items[0].x).toBeCloseTo(400 / PX_PER_UNIT);
    expect(items[0].x).toBeCloseTo(-items[1].x);
  });
  it('draws chairs only when seats were recorded', () => {
    const { items } = sceneTables(tables, layoutOf, 100);
    expect(items[0].seats).toBe(4);
    expect(items[1].seats).toBeNull();
    expect(chairSpots(items[1].shape, items[1].seats)).toEqual([]);
    expect(chairSpots('round', 4)).toHaveLength(4);
    expect(chairSpots('rectangle', 5)).toHaveLength(5);
  });
  it('an empty floor is empty', () => expect(sceneTables([], layoutOf, 100).items).toEqual([]));
});


describe('table size', () => {
  it('reads only a size it knows', () => {
    expect(recordedSize('large')).toBe('large');
    expect(recordedSize('huge')).toBeNull();
    expect(recordedSize(undefined)).toBeNull();
  });
  it('a table with no recorded size is drawn at the middle size', () => {
    expect(tableDimensions('round', null, null)).toEqual(tableDimensions('round', 'medium', null));
    expect(tableDimensions('rectangle', undefined, null).size).toBe('medium');
  });
  it('small, medium and large grow in that order, for both shapes', () => {
    const r = ['small', 'medium', 'large'].map((s) => tableDimensions('round', s, 2).width);
    const q = ['small', 'medium', 'large'].map((s) => tableDimensions('rectangle', s, 2));
    expect(r[0]).toBeLessThan(r[1]);
    expect(r[1]).toBeLessThan(r[2]);
    expect(q[0].width).toBeLessThan(q[1].width);
    expect(q[1].depth).toBeLessThan(q[2].depth);
  });
  it('a long table grows in length with its seats so every chair fits, and keeps its depth', () => {
    const four = tableDimensions('rectangle', 'medium', 4);
    const twelve = tableDimensions('rectangle', 'medium', 12);
    expect(twelve.width).toBeGreaterThan(four.width);
    expect(twelve.depth).toBe(four.depth);
    expect(twelve.width / 6).toBeGreaterThanOrEqual(CHAIR_PITCH);
  });
  it('a round table widens only when its seats would not fit around it', () => {
    expect(tableDimensions('round', 'large', 4).width).toBe(1.5);
    const ring = tableDimensions('round', 'small', 12).radius + CHAIR_GAP;
    expect((2 * Math.PI * ring) / 12).toBeGreaterThanOrEqual(CHAIR_PITCH - 1e-9);
  });
  it('the 2D tile follows the size, a long table’s with its seats, never below the smallest tile', () => {
    const small = tileSize(tableDimensions('round', 'small', null));
    const large = tileSize(tableDimensions('round', 'large', null));
    expect(small.w).toBeGreaterThanOrEqual(MIN_TILE);
    expect(large.w).toBeGreaterThan(small.w);
    expect(large.w).toBe(large.h);
    const long = tileSize(tableDimensions('rectangle', 'medium', 12));
    expect(long.w).toBeGreaterThan(long.h);
  });
});

describe('chairs per size', () => {
  const dist = (c) => Math.hypot(c.x, c.z);
  it('one chair per recorded seat, none without', () => {
    expect(chairSpots('round', 7, tableDimensions('round', 'large', 7))).toHaveLength(7);
    expect(chairSpots('rectangle', 9, tableDimensions('rectangle', 'small', 9))).toHaveLength(9);
    expect(chairSpots('rectangle', null, tableDimensions('rectangle', 'large', null))).toEqual([]);
    expect(chairSpots('round', 0)).toEqual([]);
  });
  it('round: chairs sit just off the edge of the chosen size, facing the middle', () => {
    for (const size of ['small', 'medium', 'large']) {
      const dims = tableDimensions('round', size, 6);
      chairSpots('round', 6, dims).forEach((c) => {
        expect(dist(c)).toBeCloseTo(dims.radius + CHAIR_GAP);
        // A chair faces -z at rot 0: turned by rot it faces (-sin, -cos), which points at the middle.
        expect(-Math.sin(c.rot) * c.x + -Math.cos(c.rot) * c.z).toBeCloseTo(-dist(c));
      });
    }
  });
  it('square or long: seats split across the long sides, within the table’s length, facing in', () => {
    const dims = tableDimensions('rectangle', 'large', 10);
    const chairs = chairSpots('rectangle', 10, dims);
    const far = chairs.filter((c) => c.z < 0);
    const near = chairs.filter((c) => c.z > 0);
    expect(far).toHaveLength(5);
    expect(near).toHaveLength(5);
    chairs.forEach((c) => {
      expect(Math.abs(c.x)).toBeLessThan(dims.width / 2);
      expect(Math.abs(c.z)).toBeCloseTo(dims.depth / 2 + CHAIR_GAP);
    });
    far.forEach((c) => expect(c.rot).toBeCloseTo(Math.PI));
    near.forEach((c) => expect(c.rot).toBe(0));
    const xs = far.map((c) => c.x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i += 1) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(CHAIR_PITCH - 1e-9);
  });
  it('the scene places each table by its own tile, and carries its size', () => {
    const tables = [
      { id: 'a', label: 'A', metadata: { positionX: 0, positionY: 0, shape: 'rectangle', size: 'large', seats: 12 } },
      { id: 'b', label: 'B', metadata: { positionX: 400, positionY: 0, shape: 'round' } },
    ];
    const layoutOf = (t) => {
      const m = t.metadata;
      const { w, h } = tileSize(tableDimensions(m.shape, m.size, m.seats));
      return { x: m.positionX, y: m.positionY, shape: m.shape, size: m.size, seats: m.seats ?? null, w, h };
    };
    const { items, spanX } = sceneTables(tables, layoutOf, 100);
    const tileA = layoutOf(tables[0]);
    expect(items[0].size).toBe('large');
    expect(items[1].size).toBeNull();
    expect(items[0].dims.width).toBe(tableDimensions('rectangle', 'large', 12).width);
    expect(items[1].x - items[0].x).toBeCloseTo((400 + layoutOf(tables[1]).w / 2 - tileA.w / 2) / PX_PER_UNIT);
    expect(spanX).toBeCloseTo((400 + layoutOf(tables[1]).w) / PX_PER_UNIT);
  });
});

describe('why the floor is flat', () => {
  it('names reduced motion first, then a browser with no WebGL2, then the person\'s own choice', () => {
    expect(stillReason(fakeWindow({ reduced: true }))).toBe('reduced-motion');
    expect(stillReason(fakeWindow({ webgl: false }))).toBe('no-webgl');
    expect(stillReason(fakeWindow())).toBe('chosen');
    expect(stillReason(null)).toBe('unsupported');
  });
});
