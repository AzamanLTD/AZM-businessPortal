import { describe, expect, it } from 'vitest';
import { getTypeConfig, BUSINESS_TYPES } from './businessTypes';
import { ONBOARDING_CATEGORIES, registerErrorMessage } from './onboardingCategories';

describe('getTypeConfig', () => {
  it('resolves a full business profile by category', () => {
    expect(getTypeConfig({ category: 'FOOD_BEVERAGE' }).type).toBe('RESTAURANT');
  });

  it('resolves a backend business_type string used by the dashboard', () => {
    expect(getTypeConfig('TRANSIT').type).toBe('TRANSIT');
    expect(getTypeConfig('HOTEL').type).toBe('HOTEL');
  });

  it('falls back safely for unknown input', () => {
    expect(getTypeConfig(undefined).type).toBe('GENERAL');
  });
});

describe('the categories a new business can pick', () => {
  const value = (v) => ONBOARDING_CATEGORIES.find((c) => c.value === v);

  it('offers exactly Eat, Shop, Stay, Ride and Fuel', () => {
    expect(ONBOARDING_CATEGORIES.map((c) => c.value)).toEqual(['FOOD_BEVERAGE', 'RETAIL', 'HOSPITALITY', 'LOGISTICS', 'FUEL']);
  });

  it('offers Stay as HOSPITALITY and Fuel as a fuel station, and never Real Estate', () => {
    expect(value('HOSPITALITY').label).toMatch(/hotels and stays/i);
    expect(value('FUEL').label).toBe('Fuel station');
    expect(value('REAL_ESTATE')).toBeUndefined();
    expect(JSON.stringify(ONBOARDING_CATEGORIES)).not.toMatch(/REAL_ESTATE|Real Estate/i);
  });

  it('every offered category lands on its own kind of business', () => {
    expect(getTypeConfig(value('FOOD_BEVERAGE').value).type).toBe('RESTAURANT');
    expect(getTypeConfig(value('RETAIL').value).type).toBe('RETAIL');
    expect(getTypeConfig(value('HOSPITALITY').value).type).toBe('HOTEL');
    expect(getTypeConfig(value('LOGISTICS').value).type).toBe('TRANSIT');
    expect(getTypeConfig(value('FUEL').value).type).toBe('FUEL');
    expect(BUSINESS_TYPES.HOTEL.category).toBe('HOSPITALITY');
  });

  it('a business already registered as Real Estate still loads as a hotel', () => {
    expect(getTypeConfig({ category: 'REAL_ESTATE' }).type).toBe('HOTEL');
  });
});

describe('registerErrorMessage', () => {
  it('says plainly that fuel is not accepted yet when the server refuses it', () => {
    const msg = registerErrorMessage({ statusCode: 400, message: 'Invalid enum value FUEL' }, 'FUEL');
    expect(msg).toMatch(/cannot be registered just yet/i);
  });

  it('passes the server words through for other categories and keeps a fallback', () => {
    expect(registerErrorMessage({ statusCode: 400, message: 'Name taken' }, 'RETAIL')).toBe('Name taken');
    expect(registerErrorMessage({}, 'RETAIL')).toMatch(/try again/i);
  });
});
