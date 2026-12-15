import { describe, expect, it } from 'vitest';
import { RIDE_3D_ENABLED } from './rideSupport';

describe('the Ride twin switch', () => {
  it('is off unless the build says VITE_RIDE_3D=true', () => {
    expect(RIDE_3D_ENABLED).toBe(false);
  });
});
