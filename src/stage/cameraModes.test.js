import { describe, it, expect } from 'vitest';
import { CAMERA_MODES, CAMERA_TWEEN_MS, cameraPoseAt, easeInOutCubic } from './cameraModes';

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
