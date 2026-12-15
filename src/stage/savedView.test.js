import { describe, expect, it } from 'vitest';
import { readView, saveView } from './savedView';

function memory(seed = {}) {
  const data = { ...seed };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
}

describe('the saved twin view', () => {
  it('is 2D until the person chooses 3D', () => {
    expect(readView('ride', 7, memory())).toBe('2d');
  });
  it('is kept per person and per twin', () => {
    const store = memory();
    saveView('ride', 7, '3d', store);
    expect(readView('ride', 7, store)).toBe('3d');
    expect(readView('ride', 8, store)).toBe('2d');
    expect(readView('fuel', 7, store)).toBe('2d');
    saveView('ride', 7, '2d', store);
    expect(readView('ride', 7, store)).toBe('2d');
  });
  it('treats anything but 3d as 2D and survives blocked storage', () => {
    expect(readView('ride', 7, memory({ 'azaman.ride-view.7': 'huge' }))).toBe('2d');
    const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    expect(readView('ride', 7, blocked)).toBe('2d');
    expect(() => saveView('ride', 7, '3d', blocked)).not.toThrow();
  });
});
