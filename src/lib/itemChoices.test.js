// What may be chosen with an item, what it costs and how many are left, by the
// server's rules (storefrontProductConfigurationService.js, sizeStock.js).

import { describe, expect, it } from 'vitest';
import {
  choiceWords, choicesOf, cleanSelection, leftOf, leftWith, lineKey, openGroup, priceWith, withoutSold,
} from './itemChoices';

const shirt = {
  id: 's1', stockQty: 3, sizeStock: { group: 'Size', left: { S: 1, M: 2, L: 0 } },
  variants: [{ name: 'Size', options: ['S', 'M', 'L'] }],
  modifierGroups: [{ name: 'Extras', maxSelection: 2, options: [{ name: 'Card', priceDeltaGhs: '5.00' }, { name: 'Bag', priceDelta: 1 }, { name: 'Ribbon', priceDeltaGhs: '-1.50' }] }],
};

describe('the groups of an item', () => {
  it('reads the older shapes as the server does', () => {
    expect(choicesOf({ variants: [{ name: 'Regular', priceDelta: 0 }, { name: 'Large', priceDelta: 2 }] })).toEqual([
      { name: 'Size', needed: true, most: 1, options: [{ name: 'Regular', extra: 0 }, { name: 'Large', extra: null }] },
    ]);
    expect(choicesOf({ variants: { Colour: ['Red', 'Blue'] } })[0]).toMatchObject({ name: 'Colour', needed: true });
    expect(choicesOf({ variants: null, modifierGroups: null })).toEqual([]);
  });

  it('a size must be chosen, extras may be left out and hold no more than their number', () => {
    expect(openGroup(shirt, {}).name).toBe('Size');
    expect(openGroup(shirt, { Size: 'M' })).toBeNull();
    expect(openGroup(shirt, { Size: 'XXL' }).name).toBe('Size');
    expect(openGroup(shirt, { Size: 'M', Extras: ['Card', 'Bag', 'Ribbon'] }).name).toBe('Extras');
  });

  it('sends one choice as a word, extras as a sorted list, and nothing for nothing', () => {
    expect(cleanSelection(shirt, { Size: 'M', Extras: ['Ribbon', 'Card'], Other: 'x' })).toEqual({ Size: 'M', Extras: ['Card', 'Ribbon'] });
    expect(cleanSelection(shirt, { Extras: [] })).toBeNull();
    expect(choiceWords({ Size: 'M', Extras: ['Card', 'Ribbon'] })).toBe('M, Card, Ribbon');
  });
});

describe('the price and the count', () => {
  it('adds each choice in cedis, and has no price when one of them has none', () => {
    expect(priceWith(shirt, { Size: 'M', Extras: ['Card', 'Ribbon'] }, 8000)).toBe(8350);
    expect(priceWith(shirt, { Size: 'M', Extras: ['Bag'] }, 8000)).toBeNull();
    expect(priceWith(shirt, { Size: 'M' }, null)).toBeNull();
    expect(priceWith(shirt, { Size: 'M', Extras: ['Ribbon'] }, 100)).toBeNull();   // nothing left to pay
  });

  it('counts the size when sizes are counted, else the item, else nothing', () => {
    expect(leftOf(shirt, 'Size', 'L')).toBe(0);
    expect(leftOf(shirt, 'Extras', 'Card')).toBeNull();
    expect(leftWith(shirt, { Size: 'M' })).toBe(2);
    expect(leftWith({ stockQty: 7 }, null)).toBe(7);
    expect(leftWith({ stockQty: null }, null)).toBeNull();
  });

  it('two sizes are two lines, and a sale takes each from its own count', () => {
    expect(lineKey('s1', null)).toBe('s1');
    expect(lineKey('s1', { Size: 'M' })).not.toBe(lineKey('s1', { Size: 'S' }));
    expect(lineKey('s1', { Size: 'M', Print: 'Gold' })).toBe(lineKey('s1', { Print: 'Gold', Size: 'M' }));
    const after = withoutSold(shirt, [{ qty: 1, selection: { Size: 'S' } }, { qty: 1, selection: { Size: 'M' } }]);
    expect(after.stockQty).toBe(1);
    expect(after.sizeStock.left).toEqual({ S: 0, M: 1, L: 0 });
  });
});
