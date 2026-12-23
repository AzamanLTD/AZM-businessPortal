import { describe, expect, it } from 'vitest';
import { layoutAisles, serverAlert, shelfCounts, spokenSlot, stockChip, stockDepth, SLOTS_PER_SHELF } from './shelfModel';
import { sceneShelves } from './shelvesSupport';

const p = (id, extra = {}) => ({ id, name: `Item ${id}`, stockQty: 50, lowStockThreshold: null, catalogSectionId: null, isActive: true, ...extra });

describe('stockDepth', () => {
  it('never turns an untracked or unsent stock figure into a zero', () => {
    for (const stockQty of [null, undefined, '12', NaN]) {
      const d = stockDepth(p('a', { stockQty }));
      expect(d.level).toBe('unknown');
      expect(d.qty).toBeNull();
      expect(d.bars).toBe(0);
    }
  });

  it('follows the server rule: at or below the alert level (5 when none) is low', () => {
    expect(stockDepth(p('a', { stockQty: 5 })).level).toBe('low');
    expect(stockDepth(p('a', { stockQty: 6 })).level).toBe('full');
    expect(stockDepth(p('a', { stockQty: 20, lowStockThreshold: 20 })).level).toBe('low');
    expect(stockDepth(p('a', { stockQty: 21, lowStockThreshold: 20 })).level).toBe('full');
  });

  it('is empty at 0 or less, with no bars', () => {
    expect(stockDepth(p('a', { stockQty: 0 }))).toMatchObject({ level: 'empty', bars: 0, qty: 0 });
    expect(stockDepth(p('a', { stockQty: -2 })).level).toBe('empty');
  });

  it('stands 1 or 2 deep when low and 3 to 5 deep when full', () => {
    expect(stockDepth(p('a', { stockQty: 2 })).bars).toBe(1);
    expect(stockDepth(p('a', { stockQty: 4 })).bars).toBe(2);
    expect(stockDepth(p('a', { stockQty: 10 })).bars).toBe(3);
    expect(stockDepth(p('a', { stockQty: 15 })).bars).toBe(4);
    expect(stockDepth(p('a', { stockQty: 16 })).bars).toBe(5);
  });

  it('says what a screen reader needs', () => {
    expect(spokenSlot(p('a', { name: 'Rice', stockQty: null }))).toBe('Rice, Stock not tracked');
    expect(spokenSlot(p('a', { name: 'Rice', stockQty: 0, isAvailable: false }))).toBe('Rice, Sold out, switched off for customers');
  });
});

describe('layoutAisles', () => {
  const sections = [{ id: 's2', name: 'Drinks', displayOrder: 2 }, { id: 's1', name: 'Bakery', displayOrder: 1 }];

  it('makes an aisle per section in the owner order, then one for products with no section', () => {
    const { aisles, saved } = layoutAisles(
      [p('1', { catalogSectionId: 's2' }), p('2', { catalogSectionId: 's1' }), p('3'), p('4', { catalogSectionId: 'gone' })],
      sections,
    );
    expect(aisles.map((a) => a.name)).toEqual(['Bakery', 'Drinks', 'No section yet']);
    expect(aisles[2].count).toBe(2);
    expect(saved).toBe(false);
  });

  it('keeps an inactive product off the shelves and counts it', () => {
    const out = layoutAisles([p('1'), p('2', { isActive: false })], []);
    expect(out.inactive).toBe(1);
    expect(out.aisles[0].count).toBe(1);
  });

  it('deals products onto shelves of a few slots, and splits a long section into aisles', () => {
    const many = Array.from({ length: SLOTS_PER_SHELF * 5 + 1 }, (_, i) => p(String(i).padStart(3, '0')));
    const { aisles } = layoutAisles(many, []);
    expect(aisles).toHaveLength(2);
    expect(aisles[0].shelves).toHaveLength(4);
    expect(aisles[0].shelves[0].slots).toHaveLength(SLOTS_PER_SHELF);
    expect(aisles.reduce((n, a) => n + a.count, 0)).toBe(many.length);
  });

  it('copes with no products and with a server answer that is not a list', () => {
    expect(layoutAisles([], []).aisles).toEqual([]);
    expect(layoutAisles(undefined, null).aisles).toEqual([]);
  });
});

describe('shelfCounts and the 3D placement', () => {
  it('counts low, sold out and not tracked apart', () => {
    const { aisles } = layoutAisles([p('1', { stockQty: 2 }), p('2', { stockQty: 0 }), p('3', { stockQty: null }), p('4')], []);
    expect(shelfCounts(aisles)).toEqual({ total: 4, low: 1, empty: 1, unknown: 1 });
  });

  it('places every slot once, centred on the origin', () => {
    const { aisles } = layoutAisles(Array.from({ length: 9 }, (_, i) => p(String(i), { catalogSectionId: i < 5 ? 's1' : 's2' })), [{ id: 's1', name: 'A' }, { id: 's2', name: 'B' }]);
    const scene = sceneShelves(aisles);
    const slots = scene.aisles.flatMap((a) => a.shelves.flatMap((s) => s.slots));
    expect(slots).toHaveLength(9);
    const [first, last] = [scene.aisles[0], scene.aisles[scene.aisles.length - 1]];
    expect(first.x - first.w / 2).toBeCloseTo(-scene.width / 2);
    expect(last.x + last.w / 2).toBeCloseTo(scene.width / 2);
  });
});

describe('the server\'s own stock level', () => {
  const base = { id: 'a', name: 'Rice', stockQty: 8, lowStockThreshold: null };
  it('decides the level and the alert, whatever the numbers look like', () => {
    expect(stockDepth({ ...base, stockLevel: 'LOW', lowStockAt: 10 })).toMatchObject({ level: 'low', alert: 10 });
    expect(stockDepth({ ...base, stockLevel: 'OK', lowStockAt: 3 })).toMatchObject({ level: 'full', alert: 3 });
    expect(stockDepth({ ...base, stockLevel: 'OUT', stockQty: 0, lowStockAt: 5 }).level).toBe('empty');
    expect(stockDepth({ ...base, stockLevel: 'UNTRACKED', stockQty: null }).level).toBe('unknown');
  });
  it('gives a chip for OUT, LOW and OK, none for UNTRACKED and a dash when not sent', () => {
    expect(stockChip({ stockLevel: 'OUT' })).toMatchObject({ label: 'Sold out', tone: 'stop' });
    expect(stockChip({ stockLevel: 'LOW' })).toMatchObject({ label: 'Low stock', tone: 'hold' });
    expect(stockChip({ stockLevel: 'OK' })).toMatchObject({ label: 'In stock', tone: 'go' });
    expect(stockChip({ stockLevel: 'UNTRACKED' })).toBeNull();
    expect(stockChip({})).toMatchObject({ label: '—' });
    expect(stockChip({ stockLevel: 'WEIRD' })).toMatchObject({ label: '—' });
  });
  it('reads the alert from lowStockAt, null when absent', () => {
    expect(serverAlert({ lowStockAt: 7 })).toBe(7);
    expect(serverAlert({})).toBeNull();
    expect(serverAlert({ lowStockAt: 0 })).toBeNull();
  });
});
