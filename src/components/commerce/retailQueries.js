/**
 * What the Products (retail stock) page asks the server for, as
 * shared queries: the overview, each tab and the figures along the top read the
 * same answer, so a number is never asked twice and never disagrees with the
 * list under it.
 *
 * Each takes `enabled`: the page asks only for what the person may read
 * (retail.view for the retail feeds; a menu or retail right for the
 * products), and never for the owner-only product catalogue in admin view.
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { retailApi } from '@/lib/marketplaceApi';
import { products as productsApi } from '@/lib/api';

const STALE = 30_000;
/** 50 a page is the server's most; 12 pages is 600 products, then we say we stopped. */
const MAX_PRODUCT_PAGES = 12;

export const useLowStock = (enabled) => useQuery({
  queryKey: ['retail', 'low-stock'], queryFn: () => retailApi.lowStock(), staleTime: STALE, enabled,
});
/** Units set aside for orders awaiting handover, for every tracked product. */
export const useReservedStock = (enabled) => useQuery({
  queryKey: ['retail', 'reserved-stock'], queryFn: () => retailApi.reservedStock(), staleTime: STALE, enabled,
});
export const useSuppliers = (enabled) => useQuery({
  queryKey: ['retail', 'suppliers'], queryFn: () => retailApi.listSuppliers(), staleTime: STALE, enabled,
});
export const usePurchaseOrders = (enabled) => useQuery({
  queryKey: ['retail', 'purchase-orders'], queryFn: () => retailApi.listPurchaseOrders(), staleTime: STALE, enabled,
});
export const useStockCounts = (enabled) => useQuery({
  queryKey: ['retail', 'stock-counts'], queryFn: () => retailApi.listStockCounts(), staleTime: STALE, enabled,
});

/** Stock history, newest first, a page at a time. Sales elsewhere add to it, so it is asked again on every visit. */
export const useStockMovements = (enabled, type) => useInfiniteQuery({
  queryKey: ['retail', 'stock-movements', type || 'ALL'],
  queryFn: ({ pageParam }) => retailApi.stockMovements({ ...(type ? { type } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
  initialPageParam: undefined,
  getNextPageParam: (last) => (last?.hasMore && last.nextCursor ? last.nextCursor : undefined),
  staleTime: 0,
  enabled,
});

/**
 * Every product, walking the server's cursor (it gives 50 at a time whatever
 * `limit` says). `truncated` is true when we stopped before the end.
 */
export async function wholeCatalogue() {
  const all = [];
  let cursor;
  let more = false;
  for (let page = 0; page < MAX_PRODUCT_PAGES; page += 1) {
    const answer = await productsApi.list({ limit: 50, ...(cursor ? { cursor } : {}) });
    all.push(...(Array.isArray(answer?.products) ? answer.products : []));
    more = Boolean(answer?.hasMore && answer?.nextCursor);
    if (!more) break;
    cursor = answer.nextCursor;
  }
  return { products: all, truncated: more };
}

export const useCatalogue = (enabled) => useQuery({
  queryKey: ['products', 'retail-list'], queryFn: wholeCatalogue, staleTime: STALE, enabled,
});
