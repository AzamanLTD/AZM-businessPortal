import { describe, expect, it, vi } from 'vitest';
import {
  findByCode, loadCatalog, nameMatches, outletProducts, refreshDue, searchProducts, takeSold,
} from './posCatalog';

describe('a selected branch catalogue', () => {
  it('adapts count by size and keeps the branch, picture, availability and section', async () => {
    const list = outletProducts(async () => ({ success: true, nextCursor: null, products: [{
      id: 'shirt', branch: { id: 'north' }, section: { id: 'shirts' }, imageUrl: 'shirt.png',
      countedGroup: 'Size', stockBySize: [{ name: 'Medium', left: 2 }], soldOut: false,
    }, { id: 'cap', branch: null, soldOut: true }] }), 'north');
    const result = await loadCatalog(list);
    expect(result.products[0]).toMatchObject({ locationId: 'north', catalogSectionId: 'shirts', imageUrls: ['shirt.png'],
      sizeStock: { group: 'Size', left: { Medium: 2 } }, isAvailable: true });
    expect(result.products[1]).toMatchObject({ locationId: null, isAvailable: false });
  });

  it('rejects a page for another outlet before it enters the cache', async () => {
    const list = outletProducts(async () => ({ success: true, products: [{ id: 'cap', branch: { id: 'west' } }] }), 'north');
    await expect(loadCatalog(list)).rejects.toThrow('Branch catalogue mismatch');
  });
});

const rows = (from, n) => Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, name: `Item ${from + i}` }));
/** A server holding `total` products, answering as listProducts does: 50 a page, the last row's id as the cursor. */
const server = (total) => vi.fn(async ({ limit, cursor }) => {
  const all = rows(1, total);
  const start = cursor ? all.findIndex((p) => p.id === cursor) + 1 : 0;
  const products = all.slice(start, start + limit);
  const hasMore = start + limit < total;
  return { success: true, products, hasMore, nextCursor: hasMore ? products.at(-1).id : null };
});
const refusal = (statusCode) => Object.assign(new Error('refused'), { statusCode });

describe('walking the catalogue', () => {
  it('reaches the end of a catalogue past a thousand items, slowing down after twenty pages', async () => {
    const list = server(1130);
    const pause = vi.fn(async () => {});
    const onProgress = vi.fn();
    const out = await loadCatalog(list, { pause, onProgress });
    expect(out).toMatchObject({ complete: true, pages: 23 });
    expect(new Set(out.products.map((p) => p.id)).size).toBe(1130);
    expect(list.mock.calls[0][0]).toEqual({ limit: 50, isActive: 'true' });
    expect(pause).toHaveBeenCalledTimes(3);
    expect(onProgress.mock.calls[0][0]).toMatchObject({ complete: false, pages: 1 });
  });

  it('counts a product that comes on two pages once', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ products: rows(1, 2), hasMore: true, nextCursor: 'p2' })
      .mockResolvedValueOnce({ products: rows(2, 2), hasMore: false, nextCursor: null });
    expect((await loadCatalog(list)).products.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('fails on an answer that is not a product list, and never calls it an empty shop', async () => {
    for (const answer of [{ success: false, products: [] }, { products: [{}] }, { products: [], hasMore: 'no' }]) {
      await expect(loadCatalog(async () => answer)).rejects.toThrow(/shape/);
    }
    await expect(loadCatalog(async () => ({ success: true }))).rejects.toThrow(/shape/);
    await expect(loadCatalog(async () => { throw refusal(500); })).rejects.toThrow('refused');
  });

  it.each([
    ['a later page fails', () => { throw refusal(429); }],
    ['a later page is not a product list', () => ({ success: true })],
    ['the server repeats a cursor', () => ({ products: rows(51, 50), hasMore: true, nextCursor: 'p50' })],
    ['the server gives no cursor', () => ({ products: rows(51, 50), hasMore: true, nextCursor: null })],
  ])('keeps what arrived and says it is not all when %s', async (_, second) => {
    const list = vi.fn(async ({ cursor }) => (cursor ? second() : { products: rows(1, 50), hasMore: true, nextCursor: 'p50' }));
    const out = await loadCatalog(list);
    expect(out.complete).toBe(false);
    expect(out.products.length).toBeGreaterThanOrEqual(50);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('keeps nothing once the right to read is refused, and stops when the page is left', async () => {
    await expect(loadCatalog(async ({ cursor }) => {
      if (cursor) throw refusal(403);
      return { products: rows(1, 50), hasMore: true, nextCursor: 'p50' };
    })).rejects.toMatchObject({ statusCode: 403 });
    const left = new AbortController();
    const list = server(200);
    await expect(loadCatalog(list, { signal: left.signal, onProgress: () => left.abort() })).rejects.toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('finding an item', () => {
  const shop = [
    { id: 'a', name: 'Grilled chicken with jollof', sku: 'GC-10', barcode: '6291003040031' },
    { id: 'b', name: 'Jollof rice and chicken', sku: 'JR-1', barcode: null },
    { id: 'c', name: 'Kɔkɔɔ and koose', sku: null, barcode: '111' },
    { id: 'd', name: 'Café latte', sku: '111', barcode: '222' },
  ];
  const ids = (text) => searchProducts(shop, text).map((p) => p.id);

  it('finds words in any order, nearest first, without accents or special letters', () => {
    expect(ids('jollof')).toEqual(['b', 'a']);
    expect(ids('chicken jollof')).toEqual(['a', 'b']);
    expect(ids('kokoo')).toEqual(['c']);
    expect(ids('cafe')).toEqual(['d']);
    expect(ids('  ')).toEqual(['a', 'b', 'c', 'd']);
    expect(nameMatches(shop[1], 'rice jollof')).toBe(true);
    expect(nameMatches(shop[1], '')).toBe(false);
  });

  it('finds part of a code only from three characters, and every product that shares one', () => {
    expect(ids('0400')).toEqual(['a']);
    expect(ids('gc-')).toEqual(['a']);
    expect(ids('22')).toEqual([]);
    expect(findByCode(shop, ' gc-10 ').map((p) => p.id)).toEqual(['a']);
    expect(findByCode(shop, '111').map((p) => p.id)).toEqual(['c', 'd']);
    expect(findByCode(shop, '')).toEqual([]);
  });
});

describe('after a sale', () => {
  it('takes the units sold off counted stock only', () => {
    const before = { pages: 1, complete: true, products: [{ id: 'a', stockQty: 5 }, { id: 'b', stockQty: null }, { id: 'c', stockQty: 1 }] };
    expect(takeSold(before, [{ id: 'a', qty: 2 }, { id: 'b', qty: 3 }]).products.map((p) => p.stockQty)).toEqual([3, null, 1]);
    expect(before.products[0].stockQty).toBe(5);
  });

  it('asks again at once for a short catalogue, and spares a long one until it has some age', () => {
    expect(refreshDue({ pages: 2 }, 0)).toBe(true);
    expect(refreshDue({ pages: 20 }, 60_000)).toBe(false);
    expect(refreshDue({ pages: 20 }, 120_000)).toBe(true);
  });
});
