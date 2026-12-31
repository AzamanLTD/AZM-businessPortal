import { describe, expect, it } from 'vitest';
import { checkSerials, serialIntent, serialPlan } from './tillSerials';

const numbered = { id: 'p', serialRequired: true, serialSaleReady: true };
const plain = { id: 'q', serialRequired: false, serialSaleReady: true };
const radio = { id: 'p', name: 'Radio', key: 'p', qty: 2 };
const cover = { id: 'q', name: 'Cover', key: 'q', qty: 1 };

describe('serials are private evidence for a physical sale', () => {
  it('keeps a mixed basket intact and binds the numbers to the correct cart line', () => {
    const cart = [cover, radio];
    const plan = serialPlan(cart, [numbered, plain], true);
    expect(plan.lines).toHaveLength(1);
    const { sets } = checkSerials(plan, { 1: ' A-01  \r\nB:2 | 4 ' });
    expect(sets).toEqual([{ key: 'p', index: 1, serialNumbers: ['A-01', 'B:2 | 4'] }]);
    expect(cart.some(item => 'serialNumbers' in item)).toBe(false);
  });

  it('refuses a duplicate even for a different product or a different letter case', () => {
    const plan = serialPlan([cover, radio], [numbered, { ...plain, serialRequired: true }], true);
    expect(checkSerials(plan, { 0: 'X', 1: 'Y\nx' }).problem).toMatch(/two items/);
  });

  it.each(['A\na', 'A\nB\nC', 'A\nB\t', 'A\n★', 'A\n' + 'B'.repeat(65)])('refuses malformed unit evidence %s', text => {
    expect(checkSerials(serialPlan([radio], [numbered], true), { 0: text }).problem).toBeTruthy();
  });

  it('keeps unchanged offline and legacy lines while refusing a missing or withdrawn capability', () => {
    expect(checkSerials(serialPlan([radio], [{ id: 'p' }], undefined), {})).toEqual({ sets: [] });
    expect(checkSerials(serialPlan([cover], [plain], false), {})).toEqual({ sets: [] });
    for (const flag of [false, undefined]) expect(serialPlan([radio], [numbered], flag).problem).toBeTruthy();
    expect(serialPlan([radio], [], true).problem).toBeTruthy();
    expect(serialPlan([{ ...radio, serialRequired: true }], [{ ...numbered, serialRequired: false }], true).problem).toBeTruthy();
  });

  it('keeps size tracking separate and enforces the sale and line limits', () => {
    expect(serialPlan([radio], [{ ...numbered, countedGroup: 'Size' }], true).problem).toMatch(/sizes/);
    expect(serialPlan([{ ...radio, qty: 51 }], [numbered], true).problem).toBeTruthy();
    expect(serialPlan(Array(3).fill({ ...radio, qty: 34 }), [numbered], true).problem).toBeTruthy();
    expect(serialPlan(Array(2).fill({ ...radio, qty: 50 }), [numbered], true).count).toBe(100);
  });

  it('makes retries independent of order and case, never of changed units or product assignments', () => {
    const entry = (key, ...serialNumbers) => ({ key, serialNumbers });
    const first = serialIntent([entry('a', 'AA', 'B'), entry('b', 'c')]);
    expect(serialIntent([entry('b', 'C'), entry('a', 'b', 'aa')])).toBe(first);
    expect(serialIntent([entry('a', 'CC', 'B'), entry('b', 'C')])).not.toBe(first);
    expect(serialIntent([entry('a', 'C'), entry('b', 'AA', 'B')])).not.toBe(first);
    expect(serialIntent([])).toBeNull();
  });
});
