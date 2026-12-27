import { describe, expect, it } from 'vitest';
import { categoryWords } from '@/pages/Finance';

describe('what money came in for, in words', () => {
  it.each(['SALES', 'DINE_IN', 'SHOP_ORDER', 'ROOM', 'TRANSIT', 'INVOICE', 'CUSTOMER_REFUND', 'SUPPLIES'])('%s is never shown as a code', (code) => {
    expect(categoryWords(code)).not.toBe(code);
    expect(categoryWords(code)).toMatch(/^[A-Z][a-z]/);
  });
  it('leaves a name somebody typed as it is', () => {
    expect(categoryWords('Kente cloth')).toBe('Kente cloth');
  });
});
