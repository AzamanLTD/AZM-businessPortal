import { useQuery } from '@tanstack/react-query';
import { business as businessApi, locations as locationsApi, products as productsApi } from '@/lib/api';
import { hotelOpsApi, transitOpsApi } from '@/lib/marketplaceApi';
import { locationsOf, parseCoordinate, productsOf, profileOf } from './placeModel';

export const PLACE_KEYS = {
  me: ['build-place', 'me'],
  locations: (id) => ['build-place', 'locations', id],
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
  const readFailed = me.isError && me.error?.statusCode !== 404;
  const profile = me.isError ? (readFailed ? undefined : null) : me.data ? profileOf(me.data) : undefined;
  const hasBusiness = Boolean(profile);

  const locationsQ = useQuery({ queryKey: PLACE_KEYS.locations(profile?.id), queryFn: () => locationsApi.list(), enabled: hasBusiness, retry: false });
  const category = profile?.category;
  const station = category === 'FUEL';
  const productsQ = useQuery({
    queryKey: [...PLACE_KEYS.products, profile?.id, category],
    enabled: hasBusiness && !station,
    retry: false,
    queryFn: async () => {
      if (category === 'HOSPITALITY' || category === 'LOGISTICS') {
        const stay = category === 'HOSPITALITY';
        const answer = await (stay ? hotelOpsApi.getRooms() : transitOpsApi.fleet());
        return answer?.success === true ? answer[stay ? 'rooms' : 'fleet'] ?? null : null;
      }
      const result = await productsApi.list({ limit: '50' });
      return result?.success !== false && Array.isArray(result?.products) ? productsOf(result) : null;
    },
  });
  const locations = !locationsQ.isError && locationsQ.data?.success !== false && Array.isArray(locationsQ.data?.locations)
    ? locationsOf(locationsQ.data) : undefined;
  const records = station
    ? locations?.filter((l) => l.isActive !== false && [l.latitude, l.longitude].every(
      (v, index) => parseCoordinate(String(v ?? '').trim(), index === 0 ? 90 : 180) !== null,
    ))
    : !productsQ.isError && Array.isArray(productsQ.data) ? productsQ.data : undefined;

  return {
    me, locationsQ, productsQ, readFailed,
    profile,
    locations,
    products: records,
    loaded: !readFailed && (me.isSuccess || me.isError),
    // Everything this business can be asked for has answered (or failed): safe to decide where to open.
    settled: !readFailed && (me.isSuccess || me.isError) && (!hasBusiness || (!locationsQ.isPending && (station || !productsQ.isPending))),
  };
}
