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

test.each([
  ['shirts', { shoulder: ['40', '44'], arm: ['58,5', '62'], upperArm: ['28', '33'] }, { shoulder: [400, 440], arm: [585, 620], upperArm: [280, 330] }],
  ['trousers', { waist: ['76', '81'], thigh: ['54', '59.5'] }, { waist: [760, 810], thigh: [540, 595] }],
])('arm, shoulder and thigh ranges for %s save and reopen', (kind, measurements, mm) => {
  const form = { ...formFrom(null), name: 'Item', category: 'RETAIL', priceGhs: '250',
    variants: [{ name: 'M', priceDelta: '0', bodyKind: kind, measurements }] };
  const { body } = productBody(form);
  expect(body.variants[0].bodySize).toEqual({ kind, mm });
  expect(productBody({ ...form, variants: formFrom(body).variants }).body.variants[0].bodySize).toEqual({ kind, mm });
});

test('mobile size groups keep their ranges, price changes and required flags on the web', () => {
  const variants = [
    {name: 'Size', required: true, options: [{name: 'M', priceDeltaGhs: '2.50', bodySize: { kind: 'shirts', mm: { chest: [960, 1010] } }}]},
    {name: 'Colour', required: false, options: [{name:'Blue'}]},
  ];
  const form = formFrom({name:'Linen shirt', category:'RETAIL', priceGhs:'100.00', variants});
  expect(productBody(form).body.variants).toEqual(variants);
  form.variants[0].options[0].measurements.chest[0] = '95';
  expect(productBody(form).body.variants[0].options[0].bodySize.mm.chest).toEqual([950,1010]);
  form.variants[0].options = [];
  expect(productBody(form).error).toMatch(/at least one choice/);
});
