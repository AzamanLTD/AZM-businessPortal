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
  ['FUEL', '', pair, 'finder'],
  ['FUEL', '', [{ products: [{}] }], 'services'],
  ['FUEL', '', [{}], 'station'],
]) it(category + ' suggests ' + expected + ' for ' + sub, () => {
  const fit = layoutFit(category, sub, items, {});
  expect(fit.template).toBe(expected);
  expect(layoutOf(category, fit.template)).toBeTruthy();
  expect(presentationProblem(newPresentation(fit.template), category)).toBeNull();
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
