import { describe, expect, it } from 'vitest';

import { menuGroups } from './useMenuGroups';

const sections = [
  { id: 'd', name: 'VIP Drinks', displayOrder: 2 },
  { id: 'm', name: 'Mains', displayOrder: 1 },
  { id: 'e', name: 'Empty for now', displayOrder: 3 },
];
const products = [
  { id: '1', catalogSectionId: 'd', category: null },
  { id: '2', catalogSectionId: 'd', category: 'FOOD_BEVERAGE' },
  { id: '3', catalogSectionId: 'm', category: null },
  { id: '4', catalogSectionId: 'gone', category: 'RETAIL' },
  { id: '5', catalogSectionId: null, category: null },
];

describe('how a till divides what is sold', () => {
  it('uses the menu’s own sections, in their order and spelling, then the categories of the rest', () => {
    const { groups, keyOf, labelOf, nameOf } = menuGroups(products, sections);
    expect(groups).toEqual([
      ['section:m', 1, 'Mains'], ['section:d', 2, 'VIP Drinks'], ['RETAIL', 1, 'Retail'], ['OTHER', 1, 'Other'],
    ]);
    expect(products.map(keyOf)).toEqual(['section:d', 'section:d', 'section:m', 'RETAIL', 'OTHER']);
    expect(labelOf(products[1])).toBe('VIP Drinks');
    expect(nameOf('section:m')).toBe('Mains');
  });

  it('goes by category alone while the sections are not known', () => {
    expect(menuGroups(products, undefined).groups).toEqual([['OTHER', 3, 'Other'], ['FOOD_BEVERAGE', 1, 'Food and beverage'], ['RETAIL', 1, 'Retail']]);
  });
});
