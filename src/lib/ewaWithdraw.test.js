import { describe, expect, it } from 'vitest';
import { withdrawAmountFromCedis } from './ewaWithdraw';

describe('withdrawAmountFromCedis', () => {
  it('is exact and never more than was typed', () => {
    expect(withdrawAmountFromCedis('255.05', 10)).toBe('25.505');
    expect(withdrawAmountFromCedis('2000', 15.78)).toBe('126.74271229'); // 126.742712294…
    expect(withdrawAmountFromCedis('0.01', 15.78)).toBe('0.00063371');
    expect(withdrawAmountFromCedis('155', '15.50000000')).toBe('10');
  });

  it('typing the most shown sends exactly what is left', () => {
    // 41.23456789 at 15.78 is shown as 650.68 (650.6814…).
    expect(withdrawAmountFromCedis('650.68', 15.78, 41.23456789)).toBe('41.23456789');
    expect(withdrawAmountFromCedis('650.67', 15.78, 41.23456789)).toBe('41.2338403');
  });

  it.each([['', 10], ['0', 10], ['-5', 10], ['1e2', 10], ['1.234', 10], ['5', null], ['5', 0], ['5', 'x']])('nothing for %p at %p', (cedis, rate) => {
    expect(withdrawAmountFromCedis(cedis, rate)).toBeNull();
  });
});
