// Which orders are still asked for, and how current the one on screen is.
import { FINAL_ORDER_STATUSES, ORDER_REFRESH_MS, freshnessOf, isFinalOrder, orderRefreshInterval } from './ordersModel';

describe('an order that can still change', () => {
  it('is asked for every 30 s until it is completed, refunded or cancelled', () => {
    expect(ORDER_REFRESH_MS).toBe(30_000);
    for (const status of ['AWAITING_PAYMENT', 'PAID', 'DELIVERED', 'DISPUTED']) {
      expect(isFinalOrder({ status })).toBe(false);
      expect(orderRefreshInterval({ status })).toBe(30_000);
    }
    for (const status of FINAL_ORDER_STATUSES) {
      expect(isFinalOrder({ status })).toBe(true);
      expect(orderRefreshInterval({ status })).toBe(false);
    }
  });

  it('an unknown status or no order yet keeps being asked for', () => {
    expect(orderRefreshInterval({ status: 'SOMETHING_NEW' })).toBe(30_000);
    expect(orderRefreshInterval(undefined)).toBe(30_000);
    expect(orderRefreshInterval(null)).toBe(30_000);
  });
});

describe('how current the order on screen is', () => {
  const at = Date.parse('2026-12-07T09:00:00.000Z');

  it('a failed ask is stale, with the time of the answer still shown', () => {
    expect(freshnessOf({ data: { status: 'PAID' }, dataUpdatedAt: at, isError: true }))
      .toEqual({ state: 'stale', at: '2026-12-07T09:00:00.000Z' });
  });

  it('stale wins over final: a final order whose last ask failed is not called current', () => {
    expect(freshnessOf({ data: { status: 'COMPLETED' }, dataUpdatedAt: at, isError: true }).state).toBe('stale');
  });

  it('final and live, each with when it was last checked', () => {
    expect(freshnessOf({ data: { status: 'REFUNDED' }, dataUpdatedAt: at, isError: false }).state).toBe('final');
    expect(freshnessOf({ data: { status: 'PAID' }, dataUpdatedAt: at, isError: false })).toEqual({ state: 'live', at: '2026-12-07T09:00:00.000Z' });
  });

  it('no time is invented when none is known', () => {
    expect(freshnessOf({ data: { status: 'PAID' }, dataUpdatedAt: 0, isError: true })).toEqual({ state: 'stale', at: null });
  });
});
