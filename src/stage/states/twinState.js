/**
 * Honest live state for anything a twin shows.
 *
 *   'pending'   asked for, the server has not said yes (dashed outline, "updating…")
 *   'confirmed' the server's own copy says it is so
 *   'rejected'  the server said no (snaps back with a shake)
 *
 * Never 'confirmed' before the server confirms: a request the server has not
 * echoed back is 'pending', and an unknown server state is 'pending' too.
 *
 * @param {*} serverState  the last value the server reported (undefined = not loaded yet)
 * @param {null|{requested?: *, status?: 'sent'|'rejected', error?: *}} pending  the person's in-flight request, if any
 */
export function twinState(serverState, pending) {
  if (pending && (pending.status === 'rejected' || pending.error)) return 'rejected';
  if (pending) {
    // The server already shows what was asked for: it is confirmed, whatever the request bookkeeping says.
    if (serverState !== undefined && sameValue(serverState, pending.requested)) return 'confirmed';
    return 'pending';
  }
  if (serverState === undefined || serverState === null) return 'pending';
  return 'confirmed';
}

export const TWIN_STATE_LABEL = {
  pending: 'updating…',
  confirmed: '',
  rejected: 'not saved',
};

function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}
