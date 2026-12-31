import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { FUEL_RIGHT, fuelBoardApiFor, fuelState } from '@/lib/fuelBoard';
import { fmtGhs } from '@/lib/cedi';
import { fuelRequestsFor, grades } from '@/lib/fuelRequests';
import { usePaneActive } from '@/lib/paneActive';
import { ASK_NOW, SEND_NOW, isRefusal } from '@/lib/liveRead';
import { Button, Card, CardBody, CardHead } from '@/components/instrument';

export default function StationRequests({ collapsible = false }) {
  const { bizProfile, user, isAdminView } = useAuth();
  const { hasPermission, status } = usePermission();
  const active = usePaneActive();
  if (!active || isAdminView || !user?.id || !bizProfile?.id ||
    status !== 'resolved' || !hasPermission(FUEL_RIGHT)) return null;
  const key = JSON.stringify([bizProfile.id, user.id]);
  const queue = <Queue key={key} businessId={bizProfile.id} userId={user.id} />;
  return collapsible ? <Disclosure key={key}>{queue}</Disclosure> : queue;
}

function Disclosure({ children }) {
  const [open, setOpen] = useState(false);
  return <div style={{ marginBottom: 16 }}>
    <Button variant="ghost" style={{ minHeight: 48 }} aria-expanded={open}
      onClick={() => setOpen(value => !value)}>{open ? 'Hide driver requests' : 'View driver requests'}</Button>
    {open && children}
  </div>;
}

const stockKey = row => JSON.stringify([row.locationId, row.grade]);
const canRead = () => !document.hidden && navigator.onLine !== false;
const refreshInProgress = new Error('Check the updated queue.');

function Queue({ businessId, userId }) {
  const client = useQueryClient();
  const generation = useRef(0);
  const [visit, setVisit] = useState(() => canRead() ? 0 : null);
  const scope = ['stationRequests', businessId, userId];
  const key = [...scope, visit];
  const api = useMemo(() => fuelRequestsFor(businessId), [businessId]);
  const [notice, setNotice] = useState('');
  const [, tick] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [soldOut, setSoldOut] = useState(new Set());
  const [checkingStock, setCheckingStock] = useState(false);
  const sending = useRef(false);
  const active = useRef(false);
  const current = id => active.current && generation.current === id && canRead();
  useEffect(() => {
    active.current = true;
    // Each return needs its own fresh list, even if a suspended fetch
    // finishes late or a write was already on its way to the station.
    const pause = () => {
      generation.current++;
      setVisit(null);
      setNotice('');
      setCheckingStock(false);
    };
    const resume = () => {
      if (canRead()) setVisit(generation.current);
      else pause();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', resume);
    window.addEventListener('offline', pause);
    window.addEventListener('online', resume);
    return () => {
      active.current = false;
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('offline', pause);
      window.removeEventListener('online', resume);
    };
  }, []);
  // A driver can cancel a pending request even when the station is out.
  // Seeing that request again does not establish that stock has returned.
  async function checkStock(stops) {
    if (!stops.size || !current(visit)) return;
    setCheckingStock(true);
    const queryKey = ['fuelBoard', businessId, userId];
    try {
      await client.cancelQueries({ queryKey, exact: true });
      if (!current(visit)) return;
      const board = await client.fetchQuery({
        ...ASK_NOW, queryKey, queryFn: fuelBoardApiFor(businessId).read, staleTime: 0, retry: false,
      });
      if (!current(visit)) return;
      const remaining = new Set(stops);
      for (const station of board.stations) {
        for (const line of station.board) {
          if (fuelState(line, board.freshHours, Date.now()) === 'AVAILABLE') {
            remaining.delete(stockKey({ locationId: station.id, grade: line.grade }));
          }
        }
      }
      setSoldOut(remaining);
    } catch (error) {
      if (!current(visit)) return;
      if (isRefusal(error)) setBlocked(true);
      setNotice('Stock could not be checked. Refresh requests before acknowledging that fuel.');
    } finally {
      if (current(visit)) setCheckingStock(false);
    }
  }
  const query = useQuery({
    ...ASK_NOW, queryKey: key, enabled: visit !== null, queryFn: api.list, retry: false, gcTime: 0,
    placeholderData: () => undefined, staleTime: 0, refetchOnMount: 'always',
    refetchInterval: q => isRefusal(q.state.error) ? false : 12_000,
  });
  // Query observers render asynchronously. Check the cache itself both
  // on tap and just before sending, so a newer read always wins.
  const canAcknowledge = (row, from) => {
    const latest = client.getQueryState(key);
    return current(from) && !blocked && !soldOut.has(stockKey(row)) && latest?.status === 'success' &&
      latest.fetchStatus === 'idle' && latest.data.includes(row);
  };
  const change = useMutation({
    ...SEND_NOW, retry: false,
    mutationFn: ({ row, from }) => {
      if (!canAcknowledge(row, from)) throw refreshInProgress;
      return api.acknowledge(row, () => current(from));
    },
    onSuccess: (receipt, { from }) => {
      if (!current(from)) return;
      setNotice(receipt.reference + ' acknowledged. The driver can check the request in Azaman.');
      client.setQueryData(key, rows => rows?.filter(row => row.id !== receipt.id));
    },
    onError: async (error, { row, from }) => {
      if (!current(from) || error === refreshInProgress) return;
      const status = error.statusCode ?? error.status;
      if (status === 409 && error.code === 'GRADE_FINISHED') {
        const stops = new Set(soldOut).add(stockKey(row));
        setSoldOut(stops);
        setNotice(row.station + ' reported ' + grades.get(row.grade) + ' sold out. The request was not accepted.');
        await checkStock(stops);
      } else if (isRefusal(error) || error.code === 'REQUEST_CONTEXT_CHANGED') {
        setBlocked(true);
        setNotice(status === 404 ? 'This station or request is no longer available here.' : 'This request is no longer available here.');
      } else {
        setNotice(status === 409
          ? 'The request changed. Check the updated queue.'
          : 'Acknowledgement uncertain. Check the queue before trying again.');
      }
    },
    onSettled: async (_receipt, error, { from }) => {
      // A returning tab may still be fetching its first list from before
      // this write settled. Start that read again after the answer.
      if (active.current && error !== refreshInProgress) {
        if (generation.current !== from) await client.cancelQueries({ queryKey: scope });
        await client.invalidateQueries({ queryKey: scope });
      }
      sending.current = false;
    },
  });

  // Expiry is independent of polling. A suspended browser can also wake
  // between polls, so the write checks the clock again before it leaves.
  const now = Date.now();
  const rows = (query.data ?? []).filter(row => Date.parse(row.expiresAt) > now);
  const nextExpiry = rows.reduce((next, row) => Math.min(next, Date.parse(row.expiresAt)), Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const refreshClock = () => tick(value => value + 1);
    const timer = window.setTimeout(refreshClock, Math.max(0, Math.min(2147483647, nextExpiry - Date.now())));
    document.addEventListener('visibilitychange', refreshClock);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refreshClock); };
  }, [nextExpiry]);
  if (visit === null) return <Card data-testid="station-requests">
    <CardHead>Driver requests</CardHead>
    <CardBody><p role="status">Requests will refresh when you return online.</p></CardBody>
  </Card>;
  const refused = isRefusal(query.error);
  return <Card data-testid="station-requests">
    <CardHead style={{ flexWrap: 'wrap', gap: 8 }}>
      <span>Driver requests</span>
      <Button variant="ghost" style={{ minHeight: 48 }} onClick={async () => {
        const result = await query.refetch();
        if (!current(visit) || !result.isSuccess) return;
        setBlocked(false);
        setNotice('');
        const waiting = result.data.filter(row => soldOut.has(stockKey(row))).map(stockKey);
        const stops = new Set(waiting);
        setSoldOut(stops);
        await checkStock(stops);
      }} disabled={query.isFetching || checkingStock || change.isPending}>Refresh requests</Button>
    </CardHead>
    <CardBody>
      <p className="i-small">Match the code with the driver. Acknowledging only tells them you saw the request. Take payment at the station.</p>
      {notice && <p role="status">{notice}</p>}
      {blocked ? <p role="alert">Refresh before reviewing any more requests.</p> : query.isError ? <p role="alert">{refused ? 'Check your station access.' : 'Could not check driver requests. Refresh to try again.'}</p>
        : !query.isFetchedAfterMount || !query.data ? <p>Checking for requests…</p>
          : !rows.length ? <p role="status">No drivers waiting.</p>
            : <>
              <p role="status">{rows.length === 100 ? 'Showing the first 100 requests' : rows.length === 1 ? '1 driver waiting' : rows.length + ' drivers waiting'}</p>
              {rows.map(row => <div key={row.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingBlock: 12 }}>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <strong>{fmtGhs(row.amountGhs)} · {grades.get(row.grade)}</strong>
                  <p>{row.station} · <b>{row.reference}</b></p>
                  {soldOut.has(stockKey(row)) && <p className="i-small">Sold out. Refresh requests after restocking.</p>}
                  <small>Expires at {new Date(row.expiresAt).toLocaleTimeString('en-GB', { timeZone: 'Africa/Accra', hour: '2-digit', minute: '2-digit' })} GMT</small>
                </div>
                <Button style={{ minHeight: 48 }} disabled={query.isFetching || change.isPending || checkingStock || soldOut.has(stockKey(row))}
                  aria-label={'Acknowledge ' + row.reference}
                  onClick={() => {
                    if (sending.current || change.isPending || checkingStock || !canAcknowledge(row, visit)) return;
                    if (Date.parse(row.expiresAt) <= Date.now()) { tick(value => value + 1); return; }
                    sending.current = true;
                    setNotice('');
                    change.mutate({ row, from: visit });
                  }}>Acknowledge</Button>
              </div>)}
            </>}
    </CardBody>
  </Card>;
}
