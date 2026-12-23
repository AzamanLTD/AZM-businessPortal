import { presentationProblem } from '../../e2e/standin/experience';
import { expect, it } from 'vitest';
import { layoutFit } from '@/lib/layoutFit';
import { layoutOf, newPresentation, productItems } from '@/lib/storefrontPresentation';

const pair = [{ images: ['a'], group: 'East' }, { images: ['b'], group: 'West' }];
for (const [category, sub, items, expected] of [
  ['RETAIL', 'RETAIL_FASHION', pair, 'lookbook'],
  ['RETAIL', 'RETAIL_FASHION', [{}, {}], 'catalogue'],
  ['RETAIL', 'RETAIL_ELECTRONICS', pair, 'catalogue'],
  ['RETAIL', 'RETAIL_GROCERIES', pair, 'aisles'],
  ['RETAIL', 'RETAIL_FURNITURE', pair, 'spotlight'],
  ['FOOD_BEVERAGE', 'CAFE_COFFEE', pair, 'cafe'],
  ['FOOD_BEVERAGE', 'BAKERY', [{}], 'tasting'],
  ['FOOD_BEVERAGE', 'RESTAURANT_FINE_DINING', pair, 'tasting'],
  ['FOOD_BEVERAGE', 'RESTAURANT_FAST_FOOD', pair, 'counter'],
  ['HOSPITALITY', '', [{ group: 'Floor not set' }, { group: 'Ground floor' }], 'villas'],
  ['HOSPITALITY', '', pair, 'tower'],
  ['LOGISTICS', '', [{ origin: 'A', destination: 'B' }, { origin: 'B', destination: 'A' }], 'route'],
  ['LOGISTICS', '', [{ origin: 'A', destination: 'B' }, { origin: '—', destination: 'A' }], 'departures'],
]) it(category + ' suggests ' + expected + ' for ' + sub, () => {
  const fit = layoutFit(category, sub, items, {});
  expect(fit.template).toBe(expected);
  expect(layoutOf(category, fit.template)).toBeTruthy();
  expect(presentationProblem(newPresentation(fit.template), category)).toBeNull();
});
it('leaves the choice of pump layout to the station', () => {
  for (const items of [pair, [{ products: [{}] }], [{}]]) expect(layoutFit('FUEL', '', items, {})).toBeNull();
});
it('never guesses from partial reads', () => {
  for (const source of [{ error: 'failed' }, { state: 'loading' }, { notes: ['partial'] }, { fitPending: true }]) expect(layoutFit('RETAIL', '', pair, source)).toBeNull();
  expect(layoutFit('RETAIL', '', [], {})).toBeNull();
});
it('starts with the right proportions for the job', () => {
  expect(newPresentation('lookbook').media).toBe('portrait');
  expect(newPresentation('fleet').media).toBe('landscape');
  expect(newPresentation('counter').density).toBe('compact');
});

it('distinguishes base amounts from final prices without guessing a minimum', () => {
  const products = [null, 0, -1, 23, 24].map((priceGhs, index) => ({
    id: String(index), priceGhs, variants: index === 4 ? [{ name: 'Large', priceDeltaGhs: 5 }] : [],
  }));
  expect(productItems(products, []).map(x => x.price)).toEqual(['—', '—', '—', 'GH₵ 23.00', 'Base GH₵ 24.00']);
});

it('previews the lowest selectable unit without changing the stored base', () => {
  const option = (name, priceDeltaGhs) => ({ name, priceDeltaGhs });
  const prices = (changes) => productItems([{ id: 'rice', priceGhs: '38.00', ...changes }], [])[0];
  expect(prices({ variants: [option('Large', '5.00')] })).toMatchObject({
    price: 'Base GH₵ 38.00', previewPrice: 'From GH₵ 43.00',
  });
  expect(prices({ modifierGroups: [
    { name: 'Sauce', required: true, options: [option('Hot', '1.05'), option('Mild', '1.25')] },
    { name: 'Extras', maxSelection: 2, options: [option('A', '-0.90'), option('B', '-0.25'), option('C', '-0.01')] },
  ] }).previewPrice).toBe('From GH₵ 37.90');
  for (const variants of [[{ name: 'Large', priceDelta: 2 }], [option('A', '1'), option('A', '2')], [option('A', '-38.00')], [option('A', '5.005')], [option('A', '1e1')], [option('A', 'abc')]]) {
    expect(prices({ variants }).previewPrice).toBe('Base GH₵ 38.00');
  }
});
