import { describe, expect, it } from 'vitest';
import { chairSpots, floor3dBlocker, PX_PER_UNIT, readFloorView, saveFloorView, sceneTables } from './floor3dSupport';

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
