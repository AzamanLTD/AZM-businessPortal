// The till's rules. The server answers below are the shapes of
// POST /api/business-os/pos/order and GET /api/business-os/pos/settlement.

import { describe, expect, it } from 'vitest';

import {
  cartCount, cartSubtotal, cashToSend, explainRefusal, padPress, readSale, readSettlement, roomFor, saleIntent,
  saleRequest, tillSellable,
} from './tillModel';

const CART = [
  { id: 'p4', name: 'Kelewele', pricePesewas: 10, qty: 3 },
  { id: 'p2', name: 'Waakye', pricePesewas: 1235, qty: 1 },
];

describe('whether the till can sell', () => {
  it('can when the server says cash in cedis', () => {
    expect(readSettlement({ success: true, available: true, currency: 'GHS', methods: ['CASH'] }))
      .toEqual({ available: true, currency: 'GHS', methods: ['CASH'] });
  });

  it('cannot when the server says so, or does not say', () => {
    const closed = { available: false, currency: null, methods: [] };
    expect(readSettlement({ success: true, available: false, currency: null, methods: [] })).toEqual(closed);
    expect(readSettlement(undefined)).toEqual(closed);
    // Available in something other than cedi cash is not a till this screen can run.
    expect(readSettlement({ success: true, available: true, currency: 'USDC', methods: ['CASH'] })).toEqual(closed);
    expect(readSettlement({ success: true, available: true, currency: 'GHS', methods: ['AZM'] })).toEqual(closed);
  });
});

describe('the sale that is sent', () => {
  it('is what was picked and the cash, exactly, and never a price or a total', () => {
    const body = saleRequest(CART, '20', 'key-1');
    expect(body).toEqual({
      items: [{ productId: 'p4', qty: 3 }, { productId: 'p2', qty: 1 }],
      paymentMethod: 'CASH', cashGiven: '20.00', idempotencyKey: 'key-1', source: 'POS',
    });
    expect(JSON.stringify(body)).not.toMatch(/price|total|1235|subtotal|tax/i);
  });

  it('cash is an exact cedi amount or it is not sent', () => {
    expect(cashToSend('20')).toBe('20.00');
    expect(cashToSend('14.5')).toBe('14.50');
    expect(cashToSend(' 14.55 ')).toBe('14.55');
    expect(cashToSend('14.555')).toBeNull();
    expect(cashToSend('')).toBeNull();
    expect(cashToSend('0')).toBeNull();
    expect(cashToSend('abc')).toBeNull();
  });

  it('adds the cart in whole pesewas', () => {
    expect(cartSubtotal(CART)).toBe(1265n);       // 3 × 0.10 + 12.35
    expect(cartCount(CART)).toBe(4);
    expect(cartSubtotal([])).toBe(0n);
  });
});

describe('one key per sale', () => {
  let n = 0;
  const mint = () => `key-${++n}`;
  const sale = { cart: CART, cashText: '20', businessProfileId: 'biz-1' };

  it('keeps the key while the sale is the same, so asking again never records twice', () => {
    const first = saleIntent(null, sale, mint);
    const again = saleIntent(first, { ...sale, cashText: '20.00' }, mint);   // the same cash, typed differently
    expect(again).toBe(first);
  });

  it('a different cart or different cash is a different sale', () => {
    const first = saleIntent(null, sale, mint);
    expect(saleIntent(first, { ...sale, cashText: '50' }, mint).key).not.toBe(first.key);
    expect(saleIntent(first, { ...sale, cart: [{ ...CART[0], qty: 4 }, CART[1]] }, mint).key).not.toBe(first.key);
  });
});

describe('the receipt is the server\'s answer', () => {
  const answer = {
    success: true,
    order: { id: 'ord-1', orderRef: 'POS-ABC', currency: 'GHS', amountGhs: '14.55', amountUsdc: null, paymentMethod: 'CASH', status: 'COMPLETED', cashReceived: '20', cashChange: '5.45' },
    duplicate: false, currency: 'GHS',
    computedSubtotal: '12.65', computedTax: '1.90', computedGrand: '14.55', change: '5.45',
    lines: [
      { productId: 'p4', name: 'Kelewele', quantity: 3, unitPrice: '0.10', lineTotal: '0.30' },
      { productId: 'p2', name: 'Waakye', quantity: 1, unitPrice: '12.35', lineTotal: '12.35' },
    ],
  };

  it('reads every figure exactly', () => {
    expect(readSale(answer)).toEqual({
      orderId: 'ord-1', orderRef: 'POS-ABC', currency: 'GHS', replayed: false,
      subtotal: 1265n, tax: 190n, total: 1455n, cash: 2000n, change: 545n,
      lines: [
        { productId: 'p4', name: 'Kelewele', quantity: 3, unit: 10n, total: 30n },
        { productId: 'p2', name: 'Waakye', quantity: 1, unit: 1235n, total: 1235n },
      ],
    });
  });

  it('says when the answer is a replay of a sale already recorded', () => {
    expect(readSale({ ...answer, duplicate: true }).replayed).toBe(true);
  });

  it('draws no receipt when the answer names no order', () => {
    expect(readSale({ success: true })).toBeNull();
    expect(readSale({ success: true, order: {} })).toBeNull();
    expect(readSale({ success: false, order: { id: 'x' } })).toBeNull();
    expect(readSale(undefined)).toBeNull();
  });

  it('reads an old USDC sale in USDC, never as cedis', () => {
    const old = readSale({ success: true, duplicate: true, currency: 'USDC', order: { id: 'o', cashReceived: '5.00000000' },
      computedSubtotal: null, computedTax: null, computedGrand: '4.50000000', change: '0.50000000', lines: [] });
    expect(old.currency).toBe('USDC');
    expect(old.total).toBe(450_000_000n);
    expect(old.subtotal).toBeNull();
  });
});

describe('what a refusal means', () => {
  const refused = (statusCode, code, body = {}, message = 'refused') => ({ statusCode, code, message, body });

  it('short cash says the total with tax and by how much it is short', () => {
    const out = explainRefusal(refused(400, 'POS_INSUFFICIENT_CASH', { currency: 'GHS', required: '14.55', received: '14', shortBy: '0.55' }));
    expect(out.recorded).toBe('no');
    expect(out.detail).toContain('GH₵ 14.55');
    expect(out.detail).toContain('GH₵ 0.55');
  });

  it('names the items that have no cedi price', () => {
    const out = explainRefusal(refused(422, 'GHS_PRICE_UNAVAILABLE', { products: [{ productId: 'p5', name: 'Red red' }] }));
    expect(out.detail).toContain('Red red');
    expect(out.recorded).toBe('no');
  });

  it('names the item that ran out', () => {
    expect(explainRefusal(refused(409, 'POS_INSUFFICIENT_STOCK', { productId: 'p4', name: 'Kelewele' })).detail).toContain('Kelewele');
  });

  it('says the till is closed when the server is not ready', () => {
    expect(explainRefusal(refused(422, 'POS_SETTLEMENT_NOT_ENABLED')).kind).toBe('closed');
  });

  it('no answer at all is the one case where the sale may have been recorded', () => {
    const out = explainRefusal(Object.assign(new Error('Failed to fetch'), {}));
    expect(out.recorded).toBe('unknown');
    expect(out.detail).toMatch(/never recorded twice/);
  });

  it('every answered refusal says nothing was recorded', () => {
    for (const [status, code] of [[400, 'POS_VALIDATION_ERROR'], [422, 'POS_TIP_UNSUPPORTED'], [422, 'POS_PAYMENT_METHOD_UNSUPPORTED'],
      [422, 'GHS_OPTION_PRICE_UNAVAILABLE'], [403, undefined], [429, undefined], [500, 'POS_INTERNAL_ERROR']]) {
      const out = explainRefusal(refused(status, code));
      expect(out.recorded, `${status} ${code}`).toBe('no');
      expect(out.detail, `${status} ${code}`).toContain('Nothing was recorded');
    }
  });
});

describe('the number pad', () => {
  const type = (...keys) => keys.reduce((text, key) => padPress(text, key), '');

  it('builds an amount digit by digit', () => {
    expect(type('2', '0')).toBe('20');
    expect(type('1', '4', '.', '5', '5')).toBe('14.55');
    expect(type('5', '00')).toBe('500');
  });

  it('keeps to two decimal places and one point', () => {
    expect(type('1', '.', '2', '3', '4')).toBe('1.23');
    expect(type('1', '.', '.', '5')).toBe('1.5');
    expect(type('1', '.', '00', '9')).toBe('1.00');
    expect(type('.', '5')).toBe('0.5');
  });

  it('has no leading zeros', () => {
    expect(type('0', '0', '7')).toBe('7');
    expect(type('00')).toBe('0');
  });

  it('steps back and clears', () => {
    expect(padPress('14.55', 'back')).toBe('14.5');
    expect(padPress('14.55', 'clear')).toBe('');
    expect(padPress('', 'back')).toBe('');
  });

  it('ignores a key that is not on the pad', () => {
    expect(padPress('12', 'x')).toBe('12');
  });
});

describe('what the till can put on a sale', () => {
  const product = (over) => ({ id: 'p', name: 'Item', priceAvailable: true, pricePesewas: 1500, stockQuantity: null, isAvailable: true, ...over });

  it('an item needs a cedi price, to be available, and to be in stock', () => {
    expect(tillSellable(product())).toEqual({ ok: true, why: null });
    expect(tillSellable(product({ priceAvailable: false, pricePesewas: null }))).toEqual({ ok: false, why: 'No cedi price set' });
    expect(tillSellable(product({ isAvailable: false }))).toEqual({ ok: false, why: 'Sold out' });
    expect(tillSellable(product({ stockQuantity: 0 }))).toEqual({ ok: false, why: 'Out of stock' });
  });

  it('a sale cannot take more than is in stock, or more than 50 of a line', () => {
    expect(roomFor(product({ stockQuantity: 3 }), 1)).toBe(2);
    expect(roomFor(product({ stockQuantity: 3 }), 3)).toBe(0);
    expect(roomFor(product({ stockQuantity: null }), 49)).toBe(1);
    expect(roomFor(product({ stockQuantity: 200 }), 50)).toBe(0);
  });
});
