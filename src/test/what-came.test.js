import { deliveryOf, lineCame } from '@/components/commerce/WhatCame';

const rice = { id: 'l1', productName: 'Rice', quantity: 5, unitsPerPack: 24 };
const tee = { id: 'l2', productName: 'Tee', quantity: 4, unitsPerPack: null, sizes: ['S', 'M'] };

describe('what came of a purchase order', () => {
  it('everything came: nothing more is said', () => {
    expect(deliveryOf([rice], {})).toEqual({ ready: true, nothing: false, body: { status: 'RECEIVED' } });
  });

  it('a short line is counted as it was ordered, in packs', () => {
    expect(lineCame(rice, { came: '3' })).toMatchObject({ came: 3, units: 72, problem: null });
    expect(deliveryOf([rice, tee], { l1: { came: '3' }, l2: { came: '0' } }).body).toEqual({ status: 'RECEIVED', came: { l1: 3, l2: 0 } });
  });

  it('more than ordered, a part of one, or nothing typed is not an answer', () => {
    for (const came of ['6', '1.5', '', '-1']) expect(deliveryOf([rice], { l1: { came } }).ready).toBe(false);
  });

  it('nothing at all is a cancelled order, not a delivery', () => {
    expect(deliveryOf([rice], { l1: { came: '0' } })).toMatchObject({ ready: false, nothing: true });
  });

  it('sizes add up to what came', () => {
    expect(deliveryOf([tee], {}).ready).toBe(false);
    expect(lineCame(tee, { sizes: { S: '3' } }).problem).toMatch(/1 still to share out/);
    expect(lineCame(tee, { sizes: { S: '3', M: '2' } }).problem).toMatch(/1 too many/);
    expect(lineCame(tee, { sizes: { S: '5', M: '-1' } }).problem).toMatch(/whole number/);
    expect(deliveryOf([tee], { l2: { came: '3', sizes: { S: '3', M: '' } } })).toMatchObject({
      ready: true, body: { status: 'RECEIVED', came: { l2: 3 }, sizes: { l2: { S: 3 } } },
    });
  });
});
