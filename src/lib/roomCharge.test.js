import { describe, expect, it, vi } from 'vitest';
import { chargeBody, readRoomBill } from './roomBillModel';
import { bringRoomBill, chargeReview, submitRoomCharge } from './roomCharge';

const stay = { id: 'stay', room: { id: '205' }, status: 'CHECKED_IN' };
const line = { id: 'first', name: 'Dinner', quantity: 1, unitPriceGhs: '20.00', lineTotalGhs: '20.00', postedByHotel: true };
const extra = { id: 'added', name: 'Laundry', quantity: 3, unitPriceGhs: '12.15', lineTotalGhs: '36.45', postedByHotel: true };
const prior = { subtotalGhs: '20.00', taxTotalGhs: '1.00', totalGhs: '21.00' };
const after = { subtotalGhs: '56.45', taxTotalGhs: '1.00', totalGhs: '57.45' };
const response = (changes = {}) => ({ success: true, data: {
  reservationId: stay.id, reservationStatus: stay.status, room: stay.room, businessProfileId: 'hotel',
  reviewedCash: true, reviewedCharges: true, status: 'OPEN', enabled: true, settled: false,
  tabId: 'tab', items: [line], totals: prior, ...changes,
} });
const receipt = { reservationId: 'stay', roomId: '205', tabId: 'tab', itemId: 'added' };

describe('bringing the reviewed bill for direct payment', () => {
  const host = { id: 71 };
  const open = response({ host });
  const review = chargeReview(readRoomBill(open), stay, 'hotel');
  const full = response({ host, status: 'FINALIZED' });
  const compact = response({ host, status: 'FINALIZED', businessProfileId: undefined, reviewedCharges: undefined, reviewedCash: undefined });
  const act = (api, allowed = () => true) => bringRoomBill({ api, allowed, stay, businessId: 'hotel', hostId: host.id, review });

  it('checks a compact response against a new full read of this merchant and room', async () => {
    const api = { get: vi.fn().mockResolvedValueOnce(open).mockResolvedValue(full), finalize: vi.fn().mockResolvedValue(compact) };
    expect(await act(api)).toBe(full);
    expect(api.finalize).toHaveBeenCalledWith(stay.id, review);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('cannot proceed after the clerk loses access during the pre-check', async () => {
    let active = true;
    const api = { get: async () => { active = false; return open; }, finalize: vi.fn() };
    await expect(act(api, () => active)).rejects.toThrow(/changed/);
    expect(api.finalize).not.toHaveBeenCalled();
  });

  it('cannot announce completion after leaving the desk during the write', async () => {
    let active = true;
    const api = { get: vi.fn().mockResolvedValue(open), finalize: async () => { active = false; return compact; } };
    await expect(act(api, () => active)).rejects.toThrow(/could not be confirmed/);
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});

function scenario() {
  const api = {
    get: vi.fn().mockResolvedValueOnce(response()).mockResolvedValue(response({ items: [extra, line], totals: after })),
    charge: vi.fn().mockResolvedValue({ success: true, charge: receipt }),
  };
  const review = chargeReview(readRoomBill(response()), stay, 'hotel');
  const attempt = { body: { ...review, name: extra.name, quantity: extra.quantity, priceGhs: extra.unitPriceGhs }, key: 'original' };
  return { api, stay, businessId: 'hotel', attempt, allowed: () => true };
}

describe('front desk reviewed extras', () => {
  it('checks prices in pesewas, accepts reordered items and preserves the tax', async () => {
    const context = scenario();
    const result = await submitRoomCharge(context);
    expect(result.data.totals).toEqual(after);
    expect(context.api.charge).toHaveBeenCalledWith('stay', context.attempt.body, 'original');
    expect(context.api.get).toHaveBeenCalledTimes(2);
  });
  it.each([
    { room: { id: '206' } }, { tabId: 'another' }, { businessProfileId: 'other hotel' },
    { reservationId: 'another stay' }, { reservationStatus: 'CHECKED_OUT' }, { status: 'PAID' },
    { reviewedCharges: false }, { items: [{ ...line, id: 'substitute' }] }, { items: [line, line] },
    { totals: { ...prior, taxTotalGhs: null } }, { totals: { ...prior, totalGhs: '20.00' } },
    { totals: { ...prior, taxTotalGhs: '2.00', totalGhs: '22.00' } },
  ])('rejects a changed bill before posting %j', async (change) => {
    const context = scenario();
    context.api.get = vi.fn().mockResolvedValue(response(change));
    await expect(submitRoomCharge(context)).rejects.toThrow();
    expect(context.api.charge).not.toHaveBeenCalled();
  });
  it.each(['before read', 'after read', 'after charge', 'after confirmation'])('stops when workplace access changes %s', async (phase) => {
    const context = scenario();
    context.allowed = () => {
      if (phase === 'before read') return false;
      if (phase === 'after read') return !context.api.get.mock.calls.length;
      if (phase === 'after charge') return !context.api.charge.mock.calls.length;
      return context.api.get.mock.calls.length < 2;
    };
    await expect(submitRoomCharge(context)).rejects.toThrow();
    expect(context.api.charge).toHaveBeenCalledTimes(phase.endsWith('read') ? 0 : 1);
    if (phase === 'after charge') expect(context.api.get).toHaveBeenCalledTimes(1);
  });
  it.each([{ itemId: 'first' }, { itemId: '' }, { tabId: 'other' }, { roomId: 'wrong' }, { reservationId: 'previous' }])(
    'never confirms the wrong receipt %j', async (overrides) => {
      const context = scenario();
      context.api.charge.mockResolvedValue({ success: true, charge: { ...receipt, ...overrides } });
      await expect(submitRoomCharge(context)).rejects.toThrow(/receipt/);
    },
  );
  it.each([{ postedByHotel: false }, { orderedBy: { id: 'guest' } }, { unitPriceGhs: '2.15' }, { quantity: 2 }, { name: 'Other' }, { id: 'other' }])(
    'never confirms the wrong line at the same total %j', async (overrides) => {
      const context = scenario();
      context.api.get.mockResolvedValue(response({ items: [line, { ...extra, ...overrides }], totals: after }));
      await expect(submitRoomCharge(context)).rejects.toThrow(/not confirmed/);
    },
  );
  it('rejects invalid charge names instead of silently changing the description', () => {
    expect(chargeBody({ name: 'A'.repeat(201), amount: '1' }).error).toBeTruthy();
    expect(chargeBody({ name: 'ABC\nXYZ', amount: '1' }).error).toBeTruthy();
  });
});
