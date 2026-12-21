import { expect, test } from 'vitest';
import { formFrom, productBody } from './productsModel';

test('a merchant can enter body ranges in centimetres and reopen the exact saved size', () => {
  const form = { ...formFrom(null), name: 'Linen shirt', category: 'RETAIL', priceGhs: '250',
    variants: [{name: 'M', priceDelta:'0', bodyKind:'shirts', measurements:{chest:['90,5','99'], waist:['','']}}] };
  const { body } = productBody(form);
  expect(body.variants[0].bodySize).toEqual({ kind:'shirts', mm:{chest:[905,990]} });
  expect(formFrom(body).variants[0].measurements).toEqual({chest:['90.5','99']});
  for (const pair of [['','99'],['101','99'],['0','0'],['90.02','99']]) {
    form.variants[0].measurements.chest = pair;
    expect(productBody(form).error).toMatch(/minimum and maximum/);
  }
});
