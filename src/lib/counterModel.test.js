// The counter's rules: which price list a tab uses, exact cedi arithmetic,
// the tax the till will add, and what goes to the kitchen.

import { describe, expect, it } from 'vitest';

import {
  byBillRequest, changeDue, estimateTax, guestName, guestsFrom, isWalkIn, kitchenTicket, minorToString, minutesOpen, money,
  openTabsFrom, priceFor, roundSubtotal, sellable, tabCurrency, tabFrom, tabState, tabSubtotal, tabTitle, tableName, toMinor,
} from './counterModel';

describe('a tab is in one currency', () => {
  it('cedis when the server says GHS; USDC when it says nothing', () => {
    expect(tabCurrency({ currency: 'GHS' })).toBe('GHS');
    expect(tabCurrency({ currency: null })).toBe('USDC');
    expect(tabCurrency({})).toBe('USDC');
  });
});

describe('amounts are whole minor units, never floats', () => {
  it('reads cedis as the server sends them', () => {
    expect(toMinor('95.00', 'GHS')).toBe(9500n);
    expect(toMinor('25.5', 'GHS')).toBe(2550n);
    expect(toMinor('120', 'GHS')).toBe(12000n);
    expect(toMinor(8, 'GHS')).toBe(800n);
    expect(toMinor('0.07', 'GHS')).toBe(7n);
  });

  it('reads USDC to its eight places', () => {
    expect(toMinor('6.50000000', 'USDC')).toBe(650_000_000n);
    expect(toMinor('0.00000001', 'USDC')).toBe(1n);
  });

  it('will not make an amount out of something that is not one', () => {
    expect(toMinor(null, 'GHS')).toBeNull();
    expect(toMinor('', 'GHS')).toBeNull();
    expect(toMinor('abc', 'GHS')).toBeNull();
    expect(toMinor('-5', 'GHS')).toBeNull();
    // A third decimal place is not a cedi amount; trailing zeros are.
    expect(toMinor('12.345', 'GHS')).toBeNull();
    expect(toMinor('12.340', 'GHS')).toBe(1234n);
  });

  it('adds what binary floats cannot: 0.10 + 0.20 is exactly 0.30', () => {
    expect(toMinor('0.10', 'GHS') + toMinor('0.20', 'GHS')).toBe(30n);
    expect(minorToString(30n, 'GHS')).toBe('0.30');
    expect(minorToString(42000n, 'GHS')).toBe('420.00');
  });

  it('shows cedis exactly, and a USDC tab as its cedi value at the rate, never dollars', () => {
    expect(money(125_000n, 'GHS')).toBe('GH₵ 1,250.00');
    expect(money(7n, 'GHS')).toBe('GH₵ 0.07');
    expect(money(1_332_500_000n, 'USDC', 10)).toBe('≈ GH₵ 133.25');
    expect(money(1_332_400_000n, 'USDC', 10)).toBe('≈ GH₵ 133.24');
    expect(money(1_332_500_000n, 'USDC')).toBe('—'); // no rate: a dash, never dollars
    expect(money(null, 'GHS')).toBe('—');
  });
});

describe('which items can go on a tab', () => {
  const jollof = { id: 'p1', name: 'Jollof', priceUsdc: '6.50000000', priceGhs: '95.00', isAvailable: true };
  const redRed = { id: 'p5', name: 'Red red', priceUsdc: '4.50000000', priceGhs: null, isAvailable: true };
  const soup = { id: 'p6', name: 'Light soup', priceUsdc: '7.00000000', priceGhs: '105.00', isAvailable: false };

  it('prices from the tab\'s own list, with no conversion between them', () => {
    expect(priceFor(jollof, 'GHS')).toBe(9500n);
    expect(priceFor(jollof, 'USDC')).toBe(650_000_000n);
    expect(priceFor(redRed, 'GHS')).toBeNull();
  });

  it('an item with no confirmed cedi price cannot go on a cedi tab, but can on a USDC one', () => {
    expect(sellable(redRed, 'GHS')).toEqual({ ok: false, why: 'No cedi price set' });
    expect(sellable(redRed, 'USDC')).toEqual({ ok: true, why: null });
  });

  it('a sold-out item cannot go on any tab', () => {
    expect(sellable(soup, 'GHS')).toEqual({ ok: false, why: 'Sold out' });
    expect(sellable(soup, 'USDC')).toEqual({ ok: false, why: 'Sold out' });
  });
});

describe('totals', () => {
  it('a round is unit price times quantity, summed', () => {
    expect(roundSubtotal([{ unit: 7000n, quantity: 2 }, { unit: 1800n, quantity: 1 }], 'GHS')).toBe(15800n);
    expect(roundSubtotal([], 'GHS')).toBe(0n);
  });

  it('a cedi tab is the sum of the server\'s cedi lines', () => {
    const tab = { currency: 'GHS', items: [
      { quantity: 2, unitPriceGhs: '95.00', lineTotalGhs: '190.00', unitPriceUsdc: '0', lineTotalUsdc: '0' },
      { quantity: 2, unitPriceGhs: '18.00', lineTotalGhs: '36.00', unitPriceUsdc: '0', lineTotalUsdc: '0' },
      { quantity: 1, unitPriceGhs: '25.50', lineTotalGhs: null, unitPriceUsdc: '0', lineTotalUsdc: '0' },   // falls back to unit × quantity
    ] };
    expect(tabSubtotal(tab)).toBe(25150n);
  });

  it('a USDC tab is the sum of its USDC lines, and never reads the cedi columns', () => {
    const tab = { currency: null, items: [
      { quantity: 1, unitPriceUsdc: '8.00000000', lineTotalUsdc: '8.00000000', unitPriceGhs: null, lineTotalGhs: null },
      { quantity: 2, unitPriceUsdc: '2.00000000', lineTotalUsdc: '4.00000000', unitPriceGhs: null, lineTotalGhs: null },
    ] };
    expect(money(tabSubtotal(tab), 'USDC', 12.5)).toBe('≈ GH₵ 150.00');
  });
});

describe('the tax the till will add', () => {
  const levy = { name: 'Levies', type: 'PERCENTAGE', value: '2.5', isDefault: true };

  it('is the default tax on what is on the tab, to the pesewa, half up', () => {
    // 409.50 × 2.5% = 10.2375 → 10.24
    expect(estimateTax(40950n, levy)).toBe(1024n);
    // 251.50 × 2.5% = 6.2875 → 6.29
    expect(estimateTax(25150n, levy)).toBe(629n);
    // 100.00 × 12.5% = 12.50 exactly
    expect(estimateTax(10000n, { type: 'PERCENTAGE', value: '12.5' })).toBe(1250n);
  });

  it('a flat tax is that amount', () => {
    expect(estimateTax(40950n, { type: 'FLAT', value: '3' })).toBe(300n);
  });

  it('"no tax" and "not known" are different answers', () => {
    expect(estimateTax(40950n, null)).toBe(0n);            // the business charges none
    expect(estimateTax(40950n, undefined)).toBeNull();     // this person cannot read it
    expect(estimateTax(40950n, { type: 'SOMETHING', value: '1' })).toBeNull();
  });
});

describe('cash against what is due', () => {
  it('gives the change when it is enough', () => {
    expect(changeDue('420', 41974n)).toEqual({ ok: true, cash: 42000n, change: 26n });
    expect(changeDue('419.74', 41974n)).toEqual({ ok: true, cash: 41974n, change: 0n });
  });

  it('one pesewa short is not enough', () => {
    expect(changeDue('419.73', 41974n)).toEqual({ ok: false, cash: 41973n, change: null });
  });

  it('something that is not an amount is not cash', () => {
    expect(changeDue('', 41974n).ok).toBe(false);
    expect(changeDue('12.345', 41974n).ok).toBe(false);
    expect(changeDue('four hundred', 41974n).ok).toBe(false);
  });
});

describe('what the person at the counter is told about a tab', () => {
  it('uses the table\'s own label, from the tab or from the branch\'s tables', () => {
    expect(tableName({ tableId: 't4', table: { label: 'Table 4' } })).toBe('Table 4');
    expect(tableName({ tableId: 'tv' }, { tv: 'VIP Room' })).toBe('VIP Room');
    expect(tableName({ tableId: 'tx' }, {})).toBe('Table');
    expect(tableName({ tableId: null })).toBe('No table');
  });

  it('knows a table that asked for the bill, a bill that was sent, and a tab that is over', () => {
    expect(tabState({ status: 'OPEN' })).toBe('OPEN');
    expect(tabState({ status: 'OPEN', billRequestedAt: '2026-11-28T20:00:00Z' })).toBe('ASKED');
    expect(tabState({ status: 'FINALIZED' })).toBe('BILL_SENT');
    expect(tabState({ status: 'PAID' })).toBe('DONE');
    expect(tabState({ status: 'CANCELLED', billRequestedAt: '2026-11-28T20:00:00Z' })).toBe('DONE');
  });

  it('counts whole minutes since it was opened', () => {
    const now = Date.parse('2026-11-28T20:42:30Z');
    expect(minutesOpen({ openedAt: '2026-11-28T20:00:00Z' }, now)).toBe(42);
    expect(minutesOpen({}, now)).toBeNull();
  });
});

describe('the kitchen ticket for a round', () => {
  const tab = { locationId: 'loc-1', tableId: 't6' };
  const lines = [{ productId: 'p2', name: 'Waakye', unit: 7000n, quantity: 2 }, { productId: 'p7', name: 'Sobolo', unit: 1800n, quantity: 1 }];

  it('is the items by product and quantity, the table, who sent it, and the note', () => {
    expect(kitchenTicket(tab, lines, { serverName: 'kofi', note: ' no pepper ', tableLabels: { t6: 'Table 6' } })).toEqual({
      locationId: 'loc-1', tableNumber: 'Table 6', serverName: 'kofi', specialInstructions: 'no pepper',
      items: [{ productId: 'p2', quantity: 2 }, { productId: 'p7', quantity: 1 }],
    });
  });

  it('sends no price: the kitchen cooks, it does not charge', () => {
    const ticket = kitchenTicket(tab, lines);
    expect(JSON.stringify(ticket)).not.toMatch(/unit|price|7000|1800/i);
  });

  it('leaves off a line that is not on the menu, and is nothing when no line is', () => {
    expect(kitchenTicket(tab, [...lines, { productId: null, name: 'Corkage', unit: 500n, quantity: 1 }]).items).toHaveLength(2);
    expect(kitchenTicket(tab, [{ productId: null, name: 'Corkage', unit: 500n, quantity: 1 }])).toBeNull();
  });
});

describe('reading the server\'s answers', () => {
  it('the tab list is inside { tabs }', () => {
    expect(openTabsFrom({ success: true, tabs: [{ id: 'a' }] })).toEqual([{ id: 'a' }]);
    expect(openTabsFrom({ success: true })).toEqual([]);
    expect(openTabsFrom(undefined)).toEqual([]);
  });

  it('one tab is inside { tab }', () => {
    expect(tabFrom({ success: true, tab: { id: 'a', items: [] } })).toEqual({ id: 'a', items: [] });
    expect(tabFrom({ success: true, tab: null })).toBeNull();
    expect(tabFrom(undefined)).toBeNull();
  });

  it('guests are inside { guests }', () => {
    expect(guestsFrom({ success: true, guests: [{ id: 1, username: 'ama', azamanId: 'AZM-1' }, null] })).toEqual([{ id: 1, username: 'ama', azamanId: 'AZM-1' }]);
    expect(guestsFrom({ success: true })).toEqual([]);
  });

  it('tables that asked for the bill come first, longest waiting first', () => {
    const tabs = [
      { id: 'a' },
      { id: 'b', billRequestedAt: '2026-11-28T20:10:00Z' },
      { id: 'c', billRequestedAt: '2026-11-28T20:02:00Z' },
    ];
    expect(byBillRequest(tabs).map((t) => t.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('who a tab is for', () => {
  const app = { customerId: 301, customer: { username: 'ama' }, tableId: 't4', guestLabel: null };
  const walkInAtTable = { customerId: null, customer: null, tableId: 't4', guestLabel: 'Table 4' };
  const walkInNamed = { customerId: null, customer: null, tableId: null, guestLabel: 'Esi at the bar' };
  const labels = { t4: 'Table 4' };

  it('an app guest by their username; a walk-in by the label the server gave the tab', () => {
    expect(guestName(app)).toBe('@ama');
    expect(guestName(walkInNamed)).toBe('Esi at the bar');
    expect(guestName({})).toBe('Guest');
    expect(isWalkIn(walkInNamed)).toBe(true);
    expect(isWalkIn(app)).toBe(false);
  });

  it('a tab is called by its table, and a walk-in with no table by its name', () => {
    expect(tabTitle(app, labels)).toEqual({ title: 'Table 4', who: '@ama' });
    // The server labels a walk-in with no name by its table: the second line says walk-in, not the table again.
    expect(tabTitle(walkInAtTable, labels)).toEqual({ title: 'Table 4', who: 'Walk-in' });
    expect(tabTitle(walkInNamed, labels)).toEqual({ title: 'Esi at the bar', who: 'Walk-in' });
  });
});
