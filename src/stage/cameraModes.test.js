import { describe, it, expect } from 'vitest';
import { CAMERA_MODES, CAMERA_TWEEN_MS, cameraPoseAt, easeInOutCubic, fitModes } from './cameraModes';

describe('camera tween', () => {
  it('is 400 ms', () => expect(CAMERA_TWEEN_MS).toBe(400));
  it('starts at the from pose and ends at the to pose', () => {
    expect(cameraPoseAt('walk', 'plan', 0).position).toEqual(CAMERA_MODES.walk.position);
    const end = cameraPoseAt('walk', 'plan', 400);
    expect(end.position).toEqual(CAMERA_MODES.plan.position);
    expect(end.done).toBe(true);
    expect(end.ortho).toBe(true);
  });
  it('is part-way in the middle and not done', () => {
    const mid = cameraPoseAt('walk', 'plan', 200);
    expect(mid.done).toBe(false);
    expect(mid.position[1]).toBeGreaterThan(CAMERA_MODES.walk.position[1]);
    expect(mid.position[1]).toBeLessThan(CAMERA_MODES.plan.position[1]);
  });
  it('jumps at once when duration is 0 (reduced motion)', () => {
    expect(cameraPoseAt('plan', 'walk', 0, 0).done).toBe(true);
    expect(cameraPoseAt('plan', 'walk', 0, 0).ortho).toBe(false);
  });
  it('easing stays in range', () => {
    expect(easeInOutCubic(-1)).toBe(0);
    expect(easeInOutCubic(2)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
  });
});

describe('fitting a room', () => {
  it('keeps the default modes when there is no room to fit', () => {
    expect(fitModes(undefined, { width: 800, height: 400 })).toBe(CAMERA_MODES);
    expect(fitModes({ width: 0, depth: 5 }, { width: 800, height: 400 })).toBe(CAMERA_MODES);
  });
  it('zooms Plan so the whole room shows, limited by the tighter side', () => {
    const wide = fitModes({ width: 20, depth: 5 }, { width: 800, height: 600 }, 1);
    expect(wide.plan.zoom).toBe(40);
    const deep = fitModes({ width: 5, depth: 20 }, { width: 800, height: 600 }, 1);
    expect(deep.plan.zoom).toBe(30);
  });
  it('moves Walk back for a big room and never closer than the default', () => {
    const big = fitModes({ width: 18, depth: 10 }, { width: 800, height: 600 });
    expect(big.walk.position[0]).toBeCloseTo(CAMERA_MODES.walk.position[0] * (Math.hypot(18, 10) / 9));
    const small = fitModes({ width: 4, depth: 4 }, { width: 800, height: 600 });
    expect(small.walk.position).toEqual(CAMERA_MODES.walk.position);
  });
  it('lets a pose be taken from fitted modes', () => {
    const modes = fitModes({ width: 10, depth: 10 }, { width: 600, height: 600 }, 1);
    expect(cameraPoseAt('walk', 'plan', 400, 400, modes).zoom).toBe(60);
  });
});
