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
 * status: 'not-served' | 'loading' | 'failed' | 'ready'
 */
export function useForecourtFeed() {
  return { status: 'not-served', pumps: null, tanks: null };
}
