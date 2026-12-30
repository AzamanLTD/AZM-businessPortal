import { describe, expect, it } from 'vitest';
import { intakeReceipt, intakeRefused } from '@/lib/parcelIntake';

const body = {
  transitTripId: 't1', senderName: 'Ama', receiverName: 'Esi', receiverPhone: '0244112222',
  description: 'Books', weightKg: 4.5, priceGhs: '002.5', fragile: false,
};
const parcel = {
  ...body, id: 'w1', businessProfileId: 'b1', status: 'PENDING', waybillNumber: 'W-313FKN',
  priceGhs: '2.50', updatedAt: '2026-12-30T11:45:00.000Z', senderPhone: null,
  hasCode: true, needsTrip: false, codeBlocked: false,
};
const receipt = { success: true, handoverCode: '012381', parcel };
describe('Station intake', () => {
  it('matches exact amounts in pesewas and preserves leading zeros in the code', () => {
    expect(intakeReceipt(receipt, body, 'b1')).toEqual(receipt);
  });
  it.each([
    { businessProfileId: 'b2' }, { transitTripId: 't2' }, { id: '' }, { updatedAt: 'no date' }, { status: 'LOADED' },
    { receiverPhone: '0244112223' }, { receiverName: 'Aba' }, { senderPhone: '0542331111' }, { senderName: 'Jo' },
    { priceGhs: '2.55' }, { weightKg: 5 }, { fragile: true }, { description: 'Other' },
    { waybillNumber: null }, { hasCode: false }, { codeBlocked: true }, { needsTrip: true },
  ])('rejects a conflicting receipt %j', changes => {
    expect(intakeReceipt({ ...receipt, parcel: { ...parcel, ...changes } }, body, 'b1')).toBeNull();
  });
  it('never issues a malformed or unconfirmed code', () => {
    for (const change of [{ success: false }, { handoverCode: '1' }, { handoverCode: 123456 }, { parcel: null }]) {
      expect(intakeReceipt({ ...receipt, ...change }, body, 'b1')).toBeNull();
    }
  });
  it('leaves only a definite refusal open for correction', () => {
    expect(intakeRefused({ statusCode: 400 })).toBe(true);
    for (const statusCode of [undefined, 401, 403, 408, 500, 503]) {
      expect(intakeRefused({ statusCode })).toBe(false);
    }
  });
});
