/**
 * Where the Forecourt card gets its pumps and tanks.
 *
 * Today nowhere: the backend serves no pump, tank or forecourt read (see
 * fuelModel.js). So the feed is `not-served` and the card says so. When the
 * reads exist, this is the one place to ask for them (one query each, the
 * answers passed through pumpsFrom and tanksFrom, a failure kept as one: see below),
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
 *
 * `failed` is neither read answering. When one of the two did, the card draws it
 * and says the other (null) could not be read. A read that failed after it had
 * answered keeps its last answer: `queries` lets the card say how old that is.
 */
import { useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api';
import { ASK_NOW, isLost } from '@/lib/liveRead';
import { pumpsFrom, tanksFrom } from './fuelModel';

const NOT_SERVED = { status: 'not-served', pumps: null, tanks: null };

function useNotServedFeed() {
  return NOT_SERVED;
}

function useStandInFeed() {
  const pumpsQ = useQuery({ ...ASK_NOW, queryKey: ['fuel-demo', 'pumps'], queryFn: () => request('/api/fuel/pumps'), retry: false, refetchInterval: 30_000 });
  const tanksQ = useQuery({ ...ASK_NOW, queryKey: ['fuel-demo', 'tanks'], queryFn: () => request('/api/fuel/tanks'), retry: false, refetchInterval: 30_000 });
  const queries = [pumpsQ, tanksQ];
  const lost = queries.filter(isLost);
  const retry = () => lost.forEach((q) => q.refetch());
  if (lost.length === queries.length) return { status: 'failed', pumps: null, tanks: null, retry };
  if (queries.some((q) => !q.data && !isLost(q))) return { status: 'loading', pumps: null, tanks: null };
  const now = Date.now();
  return {
    status: 'ready', now, queries, retry,
    pumps: isLost(pumpsQ) ? null : pumpsFrom(pumpsQ.data),
    tanks: isLost(tanksQ) ? null : tanksFrom(tanksQ.data, now),
  };
}

export const useForecourtFeed = import.meta.env.MODE === 'demo' ? useStandInFeed : useNotServedFeed;
