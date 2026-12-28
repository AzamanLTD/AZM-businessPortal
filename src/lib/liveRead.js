/**
 * How the working screens of Ride, Fuel and Stay read what the server holds.
 *
 * A screen somebody works from (the front desk, the manifest, the pumps) is
 * read again and again, and one of those reads will fail. Then:
 *   - with an earlier answer in hand, the answer stays on screen, marked as
 *     possibly out of date with its time (`isHeld`, components/OutOfDate.jsx);
 *   - with no earlier answer, or when the server refused (signed out, no right,
 *     not there any more), nothing is shown but the failure (`isLost`).
 */

/**
 * For a query: ask even when the browser says it is offline. A paused read is
 * neither loading nor failed, so a page would show it as "nothing here". Asked,
 * it fails, is said as a failure, and is read again on reconnecting.
 */
export const ASK_NOW = { networkMode: 'always', refetchOnReconnect: true, meta: { liveRead: true } };

/**
 * For a change: send it now or fail now. A paused change would wait unseen and
 * be sent whenever the connection returned, long after the person moved on.
 */
export const SEND_NOW = { networkMode: 'always' };

const REFUSED = new Set([401, 403, 404, 410]);

export const isRefusal = (error) => REFUSED.has(error?.statusCode ?? error?.status);

// A later network failure must never reveal rows that the server has withdrawn.
export function forgetRefusedRead(error, query) {
  if (query.meta?.liveRead && isRefusal(error) && query.state.data !== undefined) {
    query.setState({ data: undefined, dataUpdatedAt: 0 });
  }
}

/** The last read failed and there is no earlier answer that may still be shown. */
export const isLost = (query) => Boolean(query?.isError) && (query.data == null || isRefusal(query.error));

/** The last read failed, but the server's earlier answer is still shown. */
export const isHeld = (query) => Boolean(query?.isError) && !isLost(query);
