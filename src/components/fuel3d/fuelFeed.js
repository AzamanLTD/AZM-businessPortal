/**
 * Where the Forecourt card gets its pumps and tanks.
 *
 * Today nowhere: the backend serves no pump, tank or forecourt read (see
 * fuelModel.js). So the feed is `not-served` and the card says so. When the
 * reads exist, this is the one place to ask for them (one query each, the
 * answers passed through pumpsFrom and tanksFrom, a failure kept as `failed`),
 * and nothing else in the twin changes. A call is never made to a route that
 * is not there: that would show as a failure when the truth is "not built".
 *
 * The one exception is the demo build (`vite --mode demo`, the owner's way of
 * clicking through the whole portal against the stand-in servers in e2e/standin).
 * There the two reads are asked of the stand-in, which answers in the shapes the
 * Fuel design note defines. The choice is made by the build mode, a constant, so
 * a normal build never contains the request.
 *
 * status: 'not-served' | 'loading' | 'failed' | 'ready'
 */
import { useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api';
import { pumpsFrom, tanksFrom } from './fuelModel';

const NOT_SERVED = { status: 'not-served', pumps: null, tanks: null };

function useNotServedFeed() {
  return NOT_SERVED;
}

function useStandInFeed() {
  const pumpsQ = useQuery({ queryKey: ['fuel-demo', 'pumps'], queryFn: () => request('/api/fuel/pumps'), retry: false, refetchInterval: 30_000 });
  const tanksQ = useQuery({ queryKey: ['fuel-demo', 'tanks'], queryFn: () => request('/api/fuel/tanks'), retry: false, refetchInterval: 30_000 });
  if (pumpsQ.isError || tanksQ.isError) {
    return { status: 'failed', pumps: null, tanks: null, retry: () => { pumpsQ.refetch(); tanksQ.refetch(); } };
  }
  if (!pumpsQ.data || !tanksQ.data) return { status: 'loading', pumps: null, tanks: null };
  return { status: 'ready', pumps: pumpsFrom(pumpsQ.data), tanks: tanksFrom(tanksQ.data, Date.now()), now: Date.now() };
}

export const useForecourtFeed = import.meta.env.MODE === 'demo' ? useStandInFeed : useNotServedFeed;
