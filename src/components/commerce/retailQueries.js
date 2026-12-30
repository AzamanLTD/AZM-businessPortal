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
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/lib/AuthContext';
import { retailApiFor } from '@/lib/marketplaceApi';
import { productsFor } from '@/lib/api';
import { PO_OPEN } from './retailModel';

export function useRetailClient() {
  const auth = useAuth();
  const businessId = auth?.bizProfile?.id;
  return { retailApi: retailApiFor(businessId), businessId, userId: auth?.user?.id };
}

const STALE = 30_000;
/** 50 a page is the server's most; 12 pages is 600 products, then we say we stopped. */
const MAX_PRODUCT_PAGES = 12;

export const useLowStock = (enabled) => {
  const { retailApi, businessId, userId } = useRetailClient();
  return useQuery({
    queryKey: ['retail', 'low-stock', businessId, userId], placeholderData: () => undefined, queryFn: () => retailApi.lowStock(), staleTime: STALE, enabled,
  });
};
/** Units set aside for orders awaiting handover, for every tracked product. */
export const useReservedStock = (enabled) => {
  const { retailApi, businessId, userId } = useRetailClient();
  return useQuery({
    queryKey: ['retail', 'reserved-stock', businessId, userId], placeholderData: () => undefined, queryFn: () => retailApi.reservedStock(), staleTime: STALE, enabled,
  });
};
export const useSuppliers = (enabled) => {
  const { retailApi, businessId, userId } = useRetailClient();
  return useQuery({
    queryKey: ['retail', 'suppliers', businessId, userId], placeholderData: () => undefined, queryFn: () => retailApi.listSuppliers(), staleTime: STALE, enabled,
  });
};
const denied = (error) => error?.statusCode === 401 || error?.statusCode === 403;

// Both stock feeds keep pages only while the worker is reading them.
function useStockPages({ queryKey, load, ...options }) {
  const client = useQueryClient();
  return useInfiniteQuery({
    queryKey, placeholderData: () => undefined, gcTime: 0,
    retry: (attempt, error) => !denied(error) && attempt < 1 && client.getDefaultOptions().queries?.retry !== false,
    initialPageParam: undefined,
    queryFn: async ({ pageParam, signal }) => {
      try {
        return await load(pageParam);
      } catch (error) {
        // An older-page refusal also withdraws already loaded receipt marks.
        // A later offline refresh must not bring the old pages back.
        if (!signal.aborted && denied(error)) {
          client.setQueryData(queryKey, (previous) => previous && { pages: [], pageParams: [] });
        }
        throw error;
      }
    },
    ...options,
  });
}

const invalidOrders = () => new Error('The purchase order page could not be verified.');

function combineOrders({ pages, pageParams }) {
  if (!pages.length) return undefined;
  const first = pages[0];
  const cursor = pages.at(-1).olderOpenCursor;
  if (cursor && pageParams.includes(cursor)) throw invalidOrders();
  // The replenishment totals cover all open orders. Do not add a later
  // page's quantities a second time or replace the ledger with a partial one.
  const orders = new Map();
  for (const page of pages) {
    for (const po of page.purchaseOrders) if (!orders.has(po.id)) orders.set(po.id, po);
  }
  return { ...first, purchaseOrders: [...orders.values()], olderOpenCursor: cursor };
}

export const usePurchaseOrders = (enabled) => {
  const { retailApi, businessId, userId } = useRetailClient();
  return useStockPages({
    queryKey: ['retail', 'purchase-orders', businessId, userId],
    load: async (openBefore) => {
      const page = await retailApi.listPurchaseOrders(openBefore ? { openBefore } : undefined);
      const cursor = page?.olderOpenCursor;
      if (!Array.isArray(page?.purchaseOrders) || page.success === false ||
          page.purchaseOrders.some((order) => !order?.id || (openBefore && !PO_OPEN.includes(order.status))) ||
          new Set(page.purchaseOrders.map((order) => order.id)).size !== page.purchaseOrders.length ||
          (openBefore && cursor === undefined) ||
          (cursor != null && (typeof cursor !== 'string' || !cursor.trim() || cursor === openBefore || !page.purchaseOrders.length))) {
        throw invalidOrders();
      }
      return page;
    },
    getNextPageParam: (last, _, __, previous) => {
      const cursor = last?.olderOpenCursor;
      return cursor && !previous.includes(cursor) ? cursor : undefined;
    },
    select: combineOrders, staleTime: STALE, enabled,
  });
};
export const useStockCounts = (enabled) => {
  const { retailApi, businessId, userId } = useRetailClient();
  return useQuery({
    queryKey: ['retail', 'stock-counts', businessId, userId], placeholderData: () => undefined, queryFn: () => retailApi.listStockCounts(), staleTime: STALE, enabled,
  });
};

/** Stock history, newest first, a page at a time. Sales elsewhere add to it, so it is asked again on every visit. */
export const useStockMovements = (enabled, type) => {
  const { retailApi, businessId, userId } = useRetailClient();
  return useStockPages({
    queryKey: ['retail', 'stock-movements', type || 'ALL', businessId, userId],
    load: (cursor) => retailApi.stockMovements({ ...(type ? { type } : {}), ...(cursor ? { cursor } : {}) }),
    getNextPageParam: (last) => (last?.hasMore && last.nextCursor ? last.nextCursor : undefined),
    staleTime: 0,
    enabled,
  });
};

/**
 * Every product, walking the server's cursor (it gives 50 at a time whatever
 * `limit` says). `truncated` is true when we stopped before the end.
 */
export async function wholeCatalogue(businessId) {
  const productsApi = productsFor(businessId);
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

export const useCatalogue = (enabled) => {
  const { businessId, userId } = useRetailClient();
  return useQuery({
    queryKey: ['products', 'retail-list', businessId, userId], placeholderData: () => undefined, queryFn: () => wholeCatalogue(businessId), staleTime: STALE, enabled,
  });
};
