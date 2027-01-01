import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button, Card, CardBody, CardHead } from '@/components/instrument';
import { request } from '@/lib/apiCore';
import { useAuth } from '@/lib/AuthContext';
import { usePaneActive } from '@/lib/paneActive';
import { getSocket } from '@/lib/socket';
import { workplaceRequest } from '@/lib/workplaceRequest';

const NOUN = { ROOM: 'room task', STOCK: 'stock count', TABLE: 'table' };
const deadline = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23', timeZone: 'Africa/Accra',
});
// A review is a request to check cover. It confers no right to decide an offer.
// Only show the server's known reasons, never a private explanation or a role.
const reviewReasons = {
  DECLINED: 'Declined',
  EXPIRED: 'Expired',
  SHIFT_UNAVAILABLE: 'Shift ended or eligibility changed',
};
const outcomes = {
  ACCEPT: ['ACCEPTED', 'Handover accepted.'],
  DECLINE: ['DECLINED', 'Handover declined.'],
  CANCEL: ['CANCELLED', 'Request cancelled.'],
};
const rowStyle = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };
const buttonStyle = { minHeight: 48, whiteSpace: 'normal', overflowWrap: 'anywhere' };
const hidden = error => [401, 403, 404, 410, 503].includes(error?.statusCode ?? error?.status);
const text = value => typeof value === 'string' ? value.trim() : '';
const validId = value => text(value) && value !== '.' && value !== '..';
const validPeer = peer => Number.isSafeInteger(peer?.id) && peer.id > 0;
const visible = () => document.visibilityState !== 'hidden';
function subscribe(changed) {
  document.addEventListener('visibilitychange', changed);
  return () => document.removeEventListener('visibilitychange', changed);
}

// Remount on every identity change. A late receipt cannot update a different
// business, and an inactive desk pane retains no actionable grants.
export default function DutyHandovers({ kind, businessId, tableLabels, onChanged }) {
  const { user, bizProfile, isAdminView, isAdmin } = useAuth() || {};
  const active = usePaneActive();
  const shown = useSyncExternalStore(subscribe, visible, () => false);
  if (!active || !shown || !user?.id || isAdmin || isAdminView || user.role === 'ADMIN'
    || !Object.hasOwn(NOUN, kind) || typeof businessId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(businessId)
    || (bizProfile?.id && String(bizProfile.id) !== businessId)) return null;
  return <Panel key={JSON.stringify([kind, businessId, user.id])} kind={kind} businessId={businessId}
    userId={user.id} tableLabels={tableLabels} onChanged={onChanged} />;
}

function Panel({ kind, businessId, userId, tableLabels, onChanged }) {
  const table = kind === 'TABLE';
  const base = table ? '/api/dine-in/floor/handovers' : '/api/business-os/duty-handovers';
  const endpoint = table ? base : base + '?kind=' + kind;
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState('read');
  const [recoverable, setRecoverable] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const previousOffers = useRef([]);
  const current = useRef(null);
  const alive = useRef(false);
  const writing = useRef(false);
  const revision = useRef(0);
  const changed = useRef(onChanged);
  useLayoutEffect(() => { changed.current = onChanged; }, [onChanged]);
  const refresh = useCallback(async (receipt = '') => {
    if (!alive.current || writing.current || !visible()) return;
    const version = ++revision.current;
    current.current = null;
    setRecoverable(false);
    setPending('read');
    setNotice(receipt);
    try {
      const answer = await workplaceRequest(request, businessId)(endpoint);
      if (!alive.current || revision.current !== version) return;
      if (answer?.success !== true || !Array.isArray(answer.offers) || !Array.isArray(answer.eligible)
        || (answer.review !== undefined && !Array.isArray(answer.review))) throw new Error('Incomplete handover list');
      // If a colleague resolved a request, reload the parent board as well.
      // Disappearance alone is not evidence that the transfer was accepted.
      const disappeared = previousOffers.current.some(id => !answer.offers.some(o => o?.id === id));
      previousOffers.current = answer.offers.map(o => o?.id).filter(validId);
      current.current = answer;
      setData(answer);
      if (disappeared && !receipt) changed.current?.();
    } catch (error) {
      if (!alive.current || revision.current !== version) return;
      setData(null);
      setChoosing(false);
      setRecoverable(!hidden(error));
      setNotice(hidden(error) ? '' : 'Could not check handovers. Refresh to try again.');
    } finally {
      if (alive.current && revision.current === version) setPending('');
    }
  }, [businessId, endpoint]);

  useLayoutEffect(() => {
    alive.current = true;
    refresh();
    return () => { alive.current = false; current.current = null; revision.current++; };
  }, [refresh]);

  // Reconnect even after an offline read cleared the list. Only retry reads.
  // A withdrawn endpoint must stay hidden until the pane is reopened.
  const socket = getSocket();
  useEffect(() => {
    if (!data && !recoverable) return undefined;
    // The browser and the socket can report the same recovery together.
    // React may reuse the last list if the server has no changes.
    const version = revision.current;
    const reconnect = () => {
      if (current.current || (recoverable && revision.current === version)) refresh();
    };
    socket?.on('connect', reconnect);
    window.addEventListener('online', reconnect);
    return () => {
      socket?.off('connect', reconnect);
      window.removeEventListener('online', reconnect);
    };
  }, [socket, data, recoverable, refresh]);

  useEffect(() => {
    if (!socket || !data) return undefined;
    const event = table ? 'floor_tab_updated' : 'duty_handover_changed';
    const invalidate = payload => {
      if (payload?.businessProfileId === businessId && (table || payload.kind === kind)) refresh();
    };
    socket.on(event, invalidate);
    return () => { socket.off(event, invalidate); };
  }, [socket, data, businessId, kind, table, refresh]);

  // Refresh incoming work only while the pane is visible. A withdrawn or
  // unavailable endpoint has no timer. Expiry also guards the click itself.
  useEffect(() => {
    if (!data || pending) return undefined;
    const now = Date.now();
    const lifetimes = data.offers.map(o => Date.parse(o?.expiresAt) - now).filter(ms => ms > 0);
    const timer = setTimeout(() => refresh(), Math.min(30000, ...lifetimes));
    return () => clearTimeout(timer);
  }, [data, pending, refresh]);

  const job = row => table ? row?.tabId : row?.jobId;
  const label = row => (table && text(tableLabels?.[job(row)])) || text(row?.label);
  const usable = row => validId(job(row)) && label(row);
  const live = offer => Date.parse(offer.expiresAt) > Date.now();
  const offers = (data?.offers || []).filter(o => usable(o) && validId(o.id) && validPeer(o.peer)
    && ['IN', 'OUT'].includes(o.direction) && live(o))
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  const review = (data?.review || []).filter(usable);
  const missingReview = review.length !== (data?.review?.length ?? 0);
  const jobs = (data?.eligible || []).filter(row => usable(row) && Array.isArray(row.peers)
    && !offers.some(o => job(o) === job(row))).map(row => ({
    ...row, peers: row.peers.filter(p => validPeer(p) && String(p.id) !== String(userId)),
  })).filter(row => row.peers.length);

  async function submit(row, decision, peer) {
    if (!alive.current || !visible() || current.current !== data || writing.current) return;
    if (decision && !live(row)) { refresh(); return; }
    const [expected, success] = decision ? outcomes[decision] : ['PENDING', 'Handover request sent.'];
    const payload = decision ? { decision } : { [table ? 'tabId' : 'jobId']: job(row), toUserId: peer.id };
    if (!table) payload.kind = kind;
    writing.current = true;
    current.current = null;
    setPending('write');
    setChoosing(false);
    setNotice('');
    let confirmed = false;
    try {
      const answer = await workplaceRequest(request, businessId)(decision ? base + '/' + encodeURIComponent(row.id) : base, {
        method: 'POST', body: JSON.stringify(payload),
      });
      confirmed = answer?.success === true && answer.status === expected && validId(answer.id)
        && (!decision || answer.id === row.id);
    } catch (error) {
      if (alive.current && hidden(error)) {
        setData(null);
        setPending('');
        return;
      }
    } finally {
      writing.current = false;
    }
    if (!alive.current || !visible()) return;
    setData(null);
    refresh(confirmed ? success : 'Handover not confirmed. Check the assignment before trying again.');
    if (confirmed) changed.current?.();
  }

  if (!pending && !notice && !data) return null;
  const button = { type: 'button', style: buttonStyle, disabled: Boolean(pending) };
  return (
    <Card role="region" aria-label="Handovers">
      <CardHead>
        <span>Handovers</span>
        <Button {...button} variant="ghost" onClick={() => refresh()}>Refresh handovers</Button>
      </CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 8, overflowWrap: 'anywhere' }}>
          {pending && <span role="status">{pending === 'write' ? 'Waiting for confirmation…' : 'Checking handovers…'}</span>}
          {notice && <span role="status">{notice}</span>}
          {review.map(row => (
            <div key={job(row)} style={rowStyle}>
              <span>Review cover for {label(row)}.</span>
              {typeof row.reason === 'string' && Object.hasOwn(reviewReasons, row.reason) && (
                <span className="i-small" style={{ color: 'var(--hold)' }}>{reviewReasons[row.reason]}</span>
              )}
            </div>
          ))}
          {missingReview && <span role="status">Some cover details are unavailable. Refresh to check the assignment.</span>}
          {offers.map(o => (
            <div key={o.id} style={rowStyle} role="group" aria-label={label(o)}>
              <span>{o.direction === 'IN'
                ? (text(o.peer.username) || 'A teammate') + ' offered you ' + label(o)
                : label(o) + ' stays with you until ' + (text(o.peer.username) || 'your teammate') + ' accepts.'}</span>
              <time className="i-small" dateTime={o.expiresAt}>
                Expires {deadline.format(Date.parse(o.expiresAt))} GMT
              </time>
              {o.direction === 'IN' ? <>
                <Button {...button} variant="primary" onClick={() => submit(o, 'ACCEPT')}>Accept</Button>
                <Button {...button} onClick={() => submit(o, 'DECLINE')}>Decline</Button>
              </> : <Button {...button} onClick={() => submit(o, 'CANCEL')}>Cancel request</Button>}
            </div>
          ))}
          {jobs.length > 0 && <div style={rowStyle}>
            <Button {...button} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
              {choosing ? 'Close handover' : 'Offer a ' + NOUN[kind]}
            </Button>
            {choosing && <>
              <span>You keep the assignment until your teammate accepts.</span>
              {jobs.map(row => row.peers.map(peer => (
                <Button {...button} key={JSON.stringify([job(row), peer.id])} disabled={Boolean(pending) || !text(peer.username)}
                  onClick={() => submit(row, null, peer)}>
                  Offer {label(row)} to {text(peer.username) || '—'}
                </Button>
              )))}
            </>}
          </div>}
          {!pending && data && !notice && !jobs.length && !missingReview && !review.length && !offers.length && <span>No handovers waiting.</span>}
        </div>
      </CardBody>
    </Card>
  );
}
