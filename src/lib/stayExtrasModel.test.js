import { describe, expect, it } from 'vitest';
import { extrasBody, formOf, readExtras } from './stayExtrasModel';

describe('stay extras', () => {
  it('reads the offers; a missing one is not offered', () => {
    expect(readExtras({ success: true, data: { lateCheckout: { priceGhs: '150.00', until: '14:00' }, earlyCheckIn: null } }))
      .toEqual({ lateCheckout: { priceGhs: '150.00', time: '14:00' }, earlyCheckIn: null });
    expect(readExtras({ success: true })).toBeNull();
    expect(formOf(null, '10:00')).toEqual({ on: false, price: '', time: '10:00' });
  });

  it('builds the body with exact cedi strings, or says what is wrong', () => {
    expect(extrasBody({ late: { on: true, price: '150', time: '14:00' }, early: { on: false, price: '', time: '10:00' } }))
      .toEqual({ body: { lateCheckout: { priceGhs: '150.00', until: '14:00' }, earlyCheckIn: null } });
    expect(extrasBody({ late: { on: true, price: '0.00', time: '14:00' }, early: { on: false } }).error).toMatch(/late checkout price/);
    expect(extrasBody({ late: { on: false }, early: { on: true, price: '99.999', time: '10:00' } }).error).toMatch(/early check-in price/);
    expect(extrasBody({ late: { on: true, price: '10', time: '25:00' }, early: { on: false } }).error).toMatch(/late checkout time/);
  });
});
