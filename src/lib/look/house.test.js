import { describe, expect, it } from 'vitest';
import { defaultLook } from './looks';

describe('where the business portal starts', () => {
  it('a business starts in the colour of its trade', () => {
    expect(defaultLook('RESTAURANT').preset).toBe('harmattan');
    expect(defaultLook('HOTEL').preset).toBe('atlantic');
    expect(defaultLook('TRANSIT').preset).toBe('lagoon');
    expect(defaultLook('RETAIL').preset).toBe('hibiscus');
    expect(defaultLook('SERVICES').preset).toBe('indigo');
  });

  it('a kind of business with no colour of its own gets the house look', () => {
    expect(defaultLook('SOMETHING_ELSE').preset).toBe('kakum');
    expect(defaultLook().preset).toBe('kakum');
  });
});
