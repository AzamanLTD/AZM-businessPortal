import { afterEach, describe, expect, it } from 'vitest';
import { BufferGeometry, BoxGeometry } from 'three';
import { FLOOR_MODEL_KINDS, floorModel, registerFloorModel, resetFloorModels } from './modelRegistry';
import { layoutScene } from './floorTwinModel';

const palette = {
  top: '#ffffff', frame: '#888888', chair: '#555555', seat: '#eeeeee', plate: '#fafafa', glass: '#dde6f4', paper: '#e5e5e5', go: '#1e7a4c', stop: '#b42318',
};
const item = (status, seats = 4, shape = 'rectangle') => {
  const table = { id: 't', label: 'T', currentTab: status ? { status } : null };
  return layoutScene([table], () => ({ x: 40, y: 40, w: 100, h: 100, shape, size: null, seats, rotation: 0 })).items[0];
};
const size = (g) => g?.attributes.position.count ?? 0;

afterEach(() => resetFloorModels());

describe('the floor model registry', () => {
  it('makes every piece of furniture in code, with colours from the palette and nothing downloaded', () => {
    expect(FLOOR_MODEL_KINDS).toEqual(['table-round', 'table-rect', 'chair', 'dressing']);
    const it4 = item(null, 4, 'round');
    const parts = {
      round: floorModel('table-round').build({ dims: it4.dims, palette }),
      rect: floorModel('table-rect').build({ dims: item(null).dims, palette }),
      chair: floorModel('chair').build({ palette }),
    };
    for (const g of Object.values(parts)) {
      expect(g).toBeInstanceOf(BufferGeometry);
      expect(size(g)).toBeGreaterThan(0);
      expect(g.attributes.color.count).toBe(size(g));
      expect(g.attributes.normal.count).toBe(size(g));
      expect(g.attributes.uv).toBeUndefined();
    }
    expect(floorModel('chair').source).toBe('procedural');
  });

  it('keeps a chair low-poly, so a full restaurant stays light', () => {
    expect(size(floorModel('chair').build({ palette }))).toBeLessThan(400);
  });

  it('dresses each state differently, and leaves unknown states and unrecorded seats bare', () => {
    const dress = (status, seats) => floorModel('dressing').build({ dressing: status, item: item(null, seats), palette });
    const counts = ['free', 'seated', 'ordered', 'bill', 'paid', 'clearing'].map((d) => size(dress(d, 4)));
    counts.forEach((c) => expect(c).toBeGreaterThan(0));
    expect(new Set(counts).size).toBeGreaterThan(3);
    expect(dress('unknown', 4)).toBeNull();
    expect(dress('free', null)).toBeNull();
    expect(size(dress('paid', null))).toBeGreaterThan(0);
  });

  it('can swap any kind for another model through the one function, and swap back', () => {
    const glb = new BoxGeometry(1, 1, 1);
    registerFloorModel('chair', { build: () => glb });
    expect(floorModel('chair').source).toBe('glb');
    expect(floorModel('chair').build({ palette })).toBe(glb);
    expect(floorModel('table-rect').source).toBe('procedural');
    resetFloorModels();
    expect(floorModel('chair').source).toBe('procedural');
  });

  it('refuses a kind it does not know and a model it cannot call', () => {
    expect(() => floorModel('sofa')).toThrow(/no model called "sofa"/);
    expect(() => registerFloorModel('sofa', { build: () => null })).toThrow();
    expect(() => registerFloorModel('chair', {})).toThrow(/build/);
  });
});
