import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { FUEL_RIGHT } from '@/lib/fuelBoard';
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

function Queue({ businessId, userId }) {
  const client = useQueryClient();
  const key = ['stationRequests', businessId, userId];
  const api = useMemo(() => fuelRequestsFor(businessId), [businessId]);
  const [notice, setNotice] = useState('');
  const [, tick] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const sending = useRef(false);
  const query = useQuery({
    ...ASK_NOW, queryKey: key, queryFn: api.list, retry: false, gcTime: 0,
    placeholderData: () => undefined, staleTime: 0, refetchOnMount: 'always',
    refetchInterval: q => isRefusal(q.state.error) ? false : 12_000,
  });
  const change = useMutation({
    ...SEND_NOW, retry: false,
    mutationFn: api.acknowledge,
    onMutate: async () => {
      setNotice('');
      await client.cancelQueries({ queryKey: key, exact: true });
    },
    onSuccess: receipt => {
      setNotice(receipt.reference + ' acknowledged. The driver can check the request in Azaman.');
      client.setQueryData(key, rows => rows?.filter(row => row.id !== receipt.id));
    },
    onError: error => {
      if (isRefusal(error)) {
        setBlocked(true);
        setNotice('This request is no longer available here.');
      } else {
        setNotice((error.statusCode ?? error.status) === 409
          ? 'The request changed. Check the updated queue.'
          : 'Acknowledgement uncertain. Check the queue before trying again.');
      }
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: key, exact: true });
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
  const refused = isRefusal(query.error);
  return <Card data-testid="station-requests">
    <CardHead style={{ flexWrap: 'wrap', gap: 8 }}>
      <span>Driver requests</span>
      <Button variant="ghost" style={{ minHeight: 48 }} onClick={async () => { const result = await query.refetch(); if (result.isSuccess) setBlocked(false); }}
        disabled={query.isFetching || change.isPending}>Refresh requests</Button>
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
                  <small>Expires at {new Date(row.expiresAt).toLocaleTimeString('en-GB', { timeZone: 'Africa/Accra', hour: '2-digit', minute: '2-digit' })} GMT</small>
                </div>
                <Button style={{ minHeight: 48 }} disabled={change.isPending}
                  aria-label={'Acknowledge ' + row.reference}
                  onClick={() => {
                    if (sending.current || change.isPending) return;
                    if (Date.parse(row.expiresAt) <= Date.now()) { tick(value => value + 1); return; }
                    sending.current = true;
                    change.mutate(row);
                  }}>Acknowledge</Button>
              </div>)}
            </>}
    </CardBody>
  </Card>;
}
