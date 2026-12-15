import { describe, expect, it } from 'vitest';
import { readShelfView, saveShelfView } from './shelvesSupport';

function memory(seed = {}) {
  const data = { ...seed };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
}

describe('the saved shelf view', () => {
  it('is 2D until the person chooses 3D', () => {
    expect(readShelfView(7, memory())).toBe('2d');
  });
  it('is kept per person', () => {
    const store = memory();
    saveShelfView(7, '3d', store);
    expect(readShelfView(7, store)).toBe('3d');
    expect(readShelfView(8, store)).toBe('2d');
    saveShelfView(7, '2d', store);
    expect(readShelfView(7, store)).toBe('2d');
  });
  it('treats anything but 3d as 2D and survives blocked storage', () => {
    expect(readShelfView(7, memory({ 'azaman.shelf-view.7': 'huge' }))).toBe('2d');
    const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    expect(readShelfView(7, blocked)).toBe('2d');
    expect(() => saveShelfView(7, '3d', blocked)).not.toThrow();
  });
});
