import { describe, expect, it } from 'vitest';
import { VERTICALS, needsYouItems, needsYouSummary, verticalOf } from './verticals';

const ready = (data) => ({ state: 'ready', data });
const off = { state: 'off', data: null };
const quiet = {
  orders: ready({ pendingOrders: 0, disputedOrders: 0 }),
  invoices: ready({ sent: 0 }),
  tabs: off, lowStock: off, reservations: off, alerts: off,
};

describe('the five verticals', () => {
  it('map business types to Eat, Shop, Stay, Ride and Fuel, and nothing else', () => {
    expect(Object.values(VERTICALS).map((v) => v.label)).toEqual(['Eat', 'Shop', 'Stay', 'Ride', 'Fuel']);
    expect(verticalOf('RESTAURANT').key).toBe('eat');
    expect(verticalOf('RETAIL').key).toBe('shop');
    expect(verticalOf('HOTEL').key).toBe('stay');
    expect(verticalOf('TRANSIT').key).toBe('ride');
    expect(verticalOf('FUEL').key).toBe('fuel');
    expect(verticalOf('SERVICES')).toBeNull();
    expect(verticalOf('REAL_ESTATE')).toBeNull();
  });
});

describe('what needs you now', () => {
  it('keeps the two Stay stations separate and refuses to guess readiness', () => {
    const items = needsYouItems('HOTEL', {frontDesk: ready({arrivals:2}), housekeeping: off});
    expect(items).toMatchObject([{id:'rooms-to-check', state:'failed', value:null}]);
    expect(needsYouSummary(items).kind).toBe('unknown');
  });
  it('counts boarding trips only on complete lists', () => {
    const trips = ready([{status:'BOARDING'}, {status:'SCHEDULED'}]);
    expect(needsYouItems('TRANSIT', {trips})).toMatchObject([{value:1, to:'/transit'}]);
    expect(needsYouItems('TRANSIT', {trips, tripsCapped:true})).toMatchObject([{value:null}]);
    // A long timetable fills the scheduled answer; the boarding one came whole.
    expect(needsYouItems('TRANSIT', {trips, tripsCapped:true, boardingCapped:false})).toMatchObject([{state:'ready', value:1}]);
    expect(needsYouItems('TRANSIT', {trips, tripsCapped:true, boardingCapped:true})).toMatchObject([{value:null}]);
    expect(needsYouItems('HOTEL', {trips})).toEqual([]);
  });
  it('has an item only for what was asked, and counts only the server\'s numbers', () => {
    const items = needsYouItems('RESTAURANT', { ...quiet, orders: ready({ pendingOrders: 6, disputedOrders: 1 }) });
    expect(items.map((i) => i.id)).toEqual(['orders-waiting', 'orders-disputed', 'invoices-unpaid']);
    expect(items[0]).toMatchObject({ state: 'ready', value: 6, tone: 'hold', to: '/orders' });
    expect(items[1]).toMatchObject({ value: 1, tone: 'stop', to: '/orders?status=DISPUTED' });
    expect(items[2]).toMatchObject({ value: 0, tone: null });
  });

  it('never turns a missing number into 0', () => {
    const items = needsYouItems('RESTAURANT', { ...quiet, orders: ready({ totalOrders: 4 }) });
    expect(items[0]).toMatchObject({ state: 'failed', value: null, tone: null });
    const failed = needsYouItems('RESTAURANT', { ...quiet, orders: { state: 'failed', data: null } });
    expect(failed[0]).toMatchObject({ state: 'failed', value: null });
    const refused = needsYouItems('RESTAURANT', { ...quiet, orders: { state: 'refused', data: null, error: { statusCode: 403 } } });
    expect(refused[0]).toMatchObject({ state: 'refused', value: null });
  });

  it('asks a shop for its stock list and every other kind for the server\'s stock alerts', () => {
    const shop = needsYouItems('RETAIL', { ...quiet, lowStock: ready({ count: 2, names: ['a', 'b'] }), alerts: ready([{ type: 'LOW_STOCK' }]) });
    expect(shop.find((i) => i.id === 'low-stock')).toMatchObject({ value: 2, to: '/retail-inventory' });
    const eat = needsYouItems('RESTAURANT', { ...quiet, alerts: ready([{ type: 'LOW_STOCK' }, { type: 'LOW_STOCK' }, { type: 'KITCHEN_AGING' }]) });
    expect(eat.find((i) => i.id === 'low-stock')).toMatchObject({ value: 2, to: '/restaurant-inventory' });
    expect(needsYouItems('HOTEL', quiet).some((i) => i.id === 'low-stock')).toBe(false);
  });

  it('says "nothing needs you" only when every figure arrived and every one is 0', () => {
    expect(needsYouSummary(needsYouItems('RESTAURANT', quiet)).kind).toBe('clear');
    const unknown = needsYouItems('RESTAURANT', { ...quiet, orders: { state: 'failed', data: null } });
    expect(needsYouSummary(unknown).kind).toBe('unknown');
    expect(needsYouSummary(unknown).text).not.toMatch(/nothing needs you/i);
    const loading = needsYouItems('RESTAURANT', { ...quiet, orders: { state: 'loading', data: null } });
    expect(needsYouSummary(loading).kind).toBe('loading');
    expect(needsYouSummary([]).kind).toBe('none');
  });

  it('is busy as soon as one figure is above 0, even if another did not arrive', () => {
    const items = needsYouItems('RESTAURANT', { ...quiet, orders: ready({ pendingOrders: 1, disputedOrders: 0 }), invoices: { state: 'failed', data: null } });
    expect(needsYouSummary(items)).toMatchObject({ kind: 'busy', count: 1, text: '1 thing needs you' });
  });
});
