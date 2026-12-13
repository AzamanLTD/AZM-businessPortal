import { describe, it, expect } from 'vitest';
import { snapToGrid, snapPoint, snapRotation, dragTo, radToDeg } from './gridMath';

describe('grid snapping', () => {
  it('snaps to 10 cm with no float noise', () => {
    expect(snapToGrid(0.14)).toBe(0.1);
    expect(snapToGrid(0.16)).toBe(0.2);
    expect(snapToGrid(0.3)).toBe(0.3);
    expect(snapToGrid(-0.04)).toBe(0);
    expect(Object.is(snapToGrid(-0.04), -0)).toBe(false);
    expect(snapToGrid(NaN)).toBe(0);
  });
  it('snaps a floor point', () => {
    expect(snapPoint(1.234, -2.449)).toEqual([1.2, -2.4]);
  });
  it('snaps rotation to 15 degrees', () => {
    expect(radToDeg(snapRotation((20 * Math.PI) / 180))).toBe(15);
    expect(radToDeg(snapRotation((23 * Math.PI) / 180))).toBe(30);
    expect(radToDeg(snapRotation((-100 * Math.PI) / 180))).toBe(-105);
    expect(radToDeg(snapRotation((350 * Math.PI) / 180))).toBe(-15);
  });
  it('keeps the angle in (-180, 180]', () => {
    expect(radToDeg(snapRotation(Math.PI))).toBe(180);
    expect(radToDeg(snapRotation(-Math.PI))).toBe(180);
  });
  it('drag keeps the grab offset and snaps', () => {
    expect(dragTo([2.04, 1.0], [0.3, 0.2])).toEqual([1.7, 0.8]);
    expect(dragTo([2.04, 1.0], [0, 0], { snap: false })).toEqual([2.04, 1]);
  });
});
