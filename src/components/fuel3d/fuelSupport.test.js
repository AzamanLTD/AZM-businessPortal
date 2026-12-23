import { describe, expect, it } from 'vitest';
import { FUEL_3D_ENABLED } from './fuelSupport';
import { useForecourtFeed } from './fuelFeed';

describe('the Fuel twin switch and feed', () => {
  it('is off unless the build says VITE_FUEL_3D=true', () => {
    expect(FUEL_3D_ENABLED).toBe(false);
  });
  it('has no pump or tank read yet, and says so instead of asking a route that is not there', () => {
    expect(useForecourtFeed()).toEqual({ status: 'not-served', pumps: null, tanks: null });
  });
});
