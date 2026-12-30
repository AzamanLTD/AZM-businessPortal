import { confirmsDelivery, deliveryOf, lineCame } from '@/components/commerce/WhatCame';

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

describe('receiving optional marks at one branch', () => {
  const outlet = { locationId: 'accra', locationName: 'Osu' };
  const marked = { ...rice, receiptTrace: outlet };
  const entry = (fields) => ({ receiptTrace: { locationId: 'accra', ...fields } });

  it('never infers a batch or date and leaves undelivered items alone', () => {
    expect(deliveryOf([marked], {}).body).toEqual({ status: 'RECEIVED' });
    expect(deliveryOf([marked], { l1: entry({ batch: '  ' }) }).body).toEqual({ status: 'RECEIVED' });
    const order = [marked, { ...rice, id: 'other' }];
    expect(deliveryOf(order, { l1: { came: '0', ...entry({ batch: 'A' }) } }).body)
      .toEqual({ status: 'RECEIVED', came: { l1: 0 } });
  });

  it('reports units in partial packs and accepts a batch or a date alone', () => {
    expect(deliveryOf([marked], { l1: { came: '2', ...entry({ batch: '  A  ' }) } }).body.receiptTrace)
      .toEqual({ l1: { locationId: 'accra', batches: [{ quantity: 48, batch: 'A' }] } });
    expect(deliveryOf([marked], { l1: entry({ bestBefore: '2028-02-29' }) }).body.receiptTrace.l1.batches)
      .toEqual([{ quantity: 120, bestBefore: '2028-02-29' }]);
  });

  it('keeps exact positive sizes, matching confirmation by size even when reordered', () => {
    const line = { ...tee, receiptTrace: outlet, unitsPerPack: 4, sizes: ['UK 10', 'XS', 'L'] };
    const marks = { batch: 'R3', bestBefore: '2027-02-14' };
    const typed = { l2: { came: '2', sizes: { 'UK 10': '3', XS: '0', L: '5' }, ...entry(marks) } };
    const { ready, body } = deliveryOf([line], typed);
    expect(ready).toBe(true);
    const batches = [{ size: 'UK 10', quantity: 3, ...marks }, { size: 'L', quantity: 5, ...marks }];
    expect(body.receiptTrace.l2.batches).toEqual(batches);
    const result = { success: true, purchaseOrder: { id: 'order1', status: 'RECEIVED' } };
    const verify = (rows, locationId = 'accra') => confirmsDelivery({ ...result, receiptTrace: { l2: { locationId, batches: rows } } }, 'order1', body);
    expect(verify([...batches].reverse())).toBe(true);
    expect(verify(batches, 'other')).toBe(false);
    expect(verify([batches[0]])).toBe(false);
    for (const patch of [{ batch: 'A' }, { size: 'XS' }, { quantity: 2 }, { bestBefore: '2027-02-15' }]) {
      expect(verify([{ ...batches[0], ...patch }, batches[1]])).toBe(false);
    }
    expect(confirmsDelivery(result, 'order1', body)).toBe(false);
    expect(confirmsDelivery({ ...result, receiptTrace: body.receiptTrace }, 'order2', body)).toBe(false);
  });

  it('rejects bad dates, invalid batches and changes in branch eligibility before submitting', () => {
    for (const fields of [{ bestBefore: '2027-02-29' }, { badDate: true }, { batch: 'z'.repeat(65) },
      { batch: 'A', locationId: 'other' }]) {
      expect(deliveryOf([marked], { l1: entry(fields) }).ready).toBe(false);
    }
    expect(deliveryOf([rice], { l1: entry({ batch: 'A' }) }).ready).toBe(false);
  });

  it('uses separate marks per size and ignores zero units, even on a short pack delivery', () => {
    const line = { ...tee, unitsPerPack: 4, sizes: ['S', 'M', 'L', 'XL'], receiptTrace: outlet };
    const sizes = { S: '2', M: '3', L: '3', XL: '0' };
    const bySize = { S: { batch: '  S4 ' }, L: { bestBefore: '2028-02-29' }, XL: { badDate: true } };
    const trace = { batch: 'Common', bestBefore: '2027-07-22', bySize };
    const { body, ready } = deliveryOf([line], { l2: { came: '2', sizes, ...entry(trace) } });
    expect(ready).toBe(true);
    expect(body).toEqual({
      status: 'RECEIVED', came: { l2: 2 }, sizes: { l2: { S: 2, M: 3, L: 3 } },
      receiptTrace: { l2: { locationId: 'accra', batches: [
        { size: 'S', quantity: 2, batch: 'S4' },
        { size: 'M', quantity: 3, batch: 'Common', bestBefore: '2027-07-22' },
        { size: 'L', quantity: 3, bestBefore: '2028-02-29' },
      ] } },
    });
  });

  it('validates all received sizes only when tracing, without assigning marks from another outlet or removed size', () => {
    const line = { ...tee, receiptTrace: outlet };
    const read = (bySize, common = {}) => lineCame(line, { sizes: { S: '2', M: '2' }, ...entry({ bySize, ...common }) });
    expect(read({ S: { batch: '' } }).receiptTrace).toBeUndefined();
    expect(read({ S: { batch: 'A' } }).problem).toMatch(/each size received/);
    for (const bad of [{ bestBefore: '2027-02-29' }, { badDate: true }, { batch: 'X'.repeat(65) }, { batch: 'X\u202eY' }]) {
      expect(read({ M: bad }, { batch: 'Default' }).problem).toMatch(/^M ·/);
    }
    expect(read({ M: { batch: 'B' } }, { batch: 'A', locationId: 'other' }).problem).toMatch(/branch changed/);
    expect(read({ L: { batch: 'B' } }, { batch: 'A' }).problem).toMatch(/sizes changed/);
    expect(read({ L: { batch: '' } }, { batch: 'A' }).problem).toBeNull();
    expect(read({ S: { batch: 'A' }, M: { bestBefore: '2027-02-28' } }).problem).toBeNull();
  });

  it('requires a one-to-one match of size, count and both optional fields even for equal counts', () => {
    const line = { ...tee, receiptTrace: outlet };
    const bySize = { S: { batch: 'A', bestBefore: '2027-11-15' }, M: { batch: 'B', bestBefore: '2027-11-20' } };
    const { body } = deliveryOf([line], { l2: { sizes: { S: '2', M: '2' }, ...entry({ bySize }) } });
    const [s, m] = body.receiptTrace.l2.batches;
    const verify = (batches) => confirmsDelivery({
      success: true, purchaseOrder: { id: 'abc', status: 'RECEIVED' }, receiptTrace: { l2: { locationId: 'accra', batches } },
    }, 'abc', body);
    expect(verify([m, s])).toBe(true);
    expect(verify([s, s])).toBe(false);
    expect(verify([{ ...s, size: 'M' }, { ...m, size: 'S' }])).toBe(false);
    expect(verify([{ ...s, bestBefore: m.bestBefore }, { ...m, bestBefore: s.bestBefore }])).toBe(false);
    expect(verify([{ ...s, quantity: 3 }, { ...m, quantity: 1 }])).toBe(false);
  });
});

describe('tracking an unpacked delivery by serial', () => {
  const line = { ...rice, unitsPerPack: 3, productId: 'unit', receiptTrace: { locationId: 'osu', serialsAllowed: true } };
  const entry = (serialText, marks = {}) => ({ came: '1', receiptTrace: { locationId: 'osu', serialText, ...marks } });
  const order = { id: 'a', status: 'RECEIVED' };
  const body = deliveryOf([line], { l1: entry(' 001 \r\nA 2\nc-04\n') }).body;
  it('preserves order, case, interior spaces and leading zeroes, without requiring a batch', () => {
    expect(body).toEqual({ status: 'RECEIVED', came: { l1: 1 }, receiptTrace: {
      l1: { locationId: 'osu', serialNumbers: ['001', 'A 2', 'c-04'] },
    } });
    expect(deliveryOf([line], { l1: entry('\n  \n') }).body.receiptTrace).toBeUndefined();
    expect(deliveryOf([line], { l1: entry('1\n2\n3', { batch: 'AB' }) }).body.receiptTrace.l1)
      .toEqual({ locationId: 'osu', serialNumbers: ['1', '2', '3'], batches: [{ batch: 'AB', quantity: 3 }] });
  });

  it('requires every unit and rejects an invalid serial, repeated number and an unsupported product', () => {
    for (const list of ['01', 'abc\nABC\n03', '1\n2\n3\n4', '1\n2\n🐦', '1\n2\nA\tB', '1\n2\nA\t', '1\n2\n\u00a0A', '1\n2\n' + 'x'.repeat(65)]) {
      expect(deliveryOf([line], { l1: entry(list) }).ready).toBe(false);
    }
    for (const unsupported of [{ locationId: 'osu' }, { locationId: 'osu', serialsAllowed: false },
      { locationId: 'other', serialsAllowed: true }]) {
      expect(deliveryOf([{ ...line, receiptTrace: unsupported }], { l1: entry('1\n2\n3') }).ready).toBe(false);
    }
    const list = n => Array.from({ length: n }, (_, i) => String(i).padStart(64, '0')).join('\n');
    for (const n of [100, 101]) {
      expect(deliveryOf([{ ...line, unitsPerPack: n }], { l1: entry(list(n)) }).ready).toBe(n === 100);
    }
    const repeated = deliveryOf([line, { ...line, id: 'l2', productId: 'other' }],
      { l1: entry('X\n2\n3'), l2: entry('5\nx\n6') });
    expect(repeated.ready).toBe(false);
    expect(repeated.serialConflict).toContain('same serial');
  });

  it('rejects any unconfirmed serial or new extra evidence, even when the branch matches', () => {
    const check = patch => confirmsDelivery({ success: true, purchaseOrder: order, receiptTrace: {
      l1: { ...body.receiptTrace.l1, ...patch },
    } }, 'a', body);
    expect(check({})).toBe(true);
    for (const serialNumbers of [[], null, undefined, 'wrong', ['001', 'A 2'], ['001', 'A 2', 'C-04'],
      ['001', 'c-04', 'A 2'], ['001', 'A 2', 'c-04', '4']]) expect(check({ serialNumbers })).toBe(false);
    expect(check({ batches: [{ batch: 'unknown', quantity: 3 }] })).toBe(false);
    expect(check({ locationId: 'new' })).toBe(false);
  });
});
