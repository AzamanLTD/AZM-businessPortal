import { useQuery } from '@tanstack/react-query';
import { business as businessApi, locations as locationsApi, products as productsApi } from '@/lib/api';
import { locationsOf, productsOf, profileOf } from './placeModel';

export const PLACE_KEYS = {
  me: ['build-place', 'me'],
  locations: ['build-place', 'locations'],
  products: ['build-place', 'products'],
};

/**
 * What the server holds for this business, read with the portal's existing
 * routes (GET /api/business/me, /api/business/locations, /api/business/products).
 *
 * `profile` is null once the server has said there is no business yet, and
 * undefined while it has not answered. A list the person may not read (or that
 * failed) stays undefined, so the page shows "—" for it and never "none".
 */
export function usePlaceData() {
  const me = useQuery({ queryKey: PLACE_KEYS.me, queryFn: () => businessApi.me(), retry: false });
  const profile = me.data ? profileOf(me.data) : me.isError ? null : undefined;
  const hasBusiness = Boolean(profile);

  const locationsQ = useQuery({ queryKey: PLACE_KEYS.locations, queryFn: () => locationsApi.list(), enabled: hasBusiness, retry: false });
  const productsQ = useQuery({ queryKey: PLACE_KEYS.products, queryFn: () => productsApi.list({ limit: '50' }), enabled: hasBusiness, retry: false });

  return {
    me, locationsQ, productsQ,
    profile,
    locations: locationsOf(locationsQ.data),
    products: productsOf(productsQ.data),
    loaded: me.isSuccess || me.isError,
    // Everything this business can be asked for has answered (or failed): safe to decide where to open.
    settled: (me.isSuccess || me.isError) && (!hasBusiness || (!locationsQ.isPending && !productsQ.isPending)),
  };
}
