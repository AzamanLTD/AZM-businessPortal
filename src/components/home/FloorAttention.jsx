/**
 * Floor alerts on Home: the tables that need this waiter now, and a way to
 * take one nobody has.
 *
 * Shown to active restaurant staff who may wait tables, while the server says
 * they are on duty. The server chooses the tables (src/lib/floorAttentionApi.js).
 * It is asked on ticket changes and every 15 seconds while this page is visible.
 * What it last said is taken off the screen as soon as a check fails, the page
 * is put away, the job changes or the shift ends.
 *
 * A table shows as taken only once the server confirms it. The three notes and
 * the voice are off until the person turns them on, and each new alert is
 * announced once, however many checks repeat it.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, CardBody, CardHead, Failed, Tag } from '@/components/instrument';
import DutyHandovers from '@/components/DutyHandovers';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { getTypeConfig } from '@/lib/businessTypes';
import { canChime, canSpeak, hush, openChime, speak, spokenFor } from '@/lib/floorAlertSound';
import { readyTime } from '@/lib/kitchenEstimate';
import { alertKey, floorAttentionApi } from '@/lib/floorAttentionApi';
import { usePaneActive } from '@/lib/paneActive';
import { getSocket } from '@/lib/socket';
import { isRefusal, refusalMessage } from '@/lib/refusal';

export const POLL_EVERY = 15_000;
const TICKET_CHANGES = ['waiter_estimate_changed', 'waiter_pass_ready', 'waiter_confirm_needed'];
const TALL = { minHeight: 48 };
const GAP = 'calc(var(--u) * 2)';
const ROW = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: GAP };
// A check held back while offline would leave old alerts on screen, so it fails now.
const NOW_OR_NEVER = { networkMode: 'always', retry: false, placeholderData: () => undefined };

const REASON = {
  ARRIVAL: { text: 'Guests have arrived', tone: 'neutral' },
  BILL: { text: 'Bill asked for', tone: 'hold' },
  READY: { text: 'Food is ready', tone: 'go' },
  ORDER: { text: 'Order to confirm', tone: 'hold' },
};
const estimateDue = (alert, now) => Date.parse(alert.readyBy) <= now;
const estimateText = (alert, now) => {
  const status = estimateDue(alert, now) ? 'Estimate passed' : 'Estimated ready';
  return `Ticket ${alert.ticketNumber ?? '—'} · ${status} ${readyTime(new Date(alert.readyBy))}`;
};
const nameOf = (table) => table.tableName || 'Table without a name';

/** One row for each table, in the server's order, with every reason it gave. */
export function tablesOf(alerts) {
  const tables = new Map();
  for (const alert of alerts) {
    const { tabId, tableName, mine, kind } = alert;
    if (!tables.has(tabId)) tables.set(tabId, { tabId, tableName, mine, kinds: [], estimates: [] });
    if (kind === 'ESTIMATE') tables.get(tabId).estimates.push(alert);
    else tables.get(tabId).kinds.push(kind);
  }
  return [...tables.values()];
}

const watchVisibility = (changed) => {
  document.addEventListener('visibilitychange', changed);
  return () => document.removeEventListener('visibilitychange', changed);
};
const useVisible = () => useSyncExternalStore(watchVisibility, () => document.visibilityState !== 'hidden', () => true);

export default function FloorAttention() {
  const { bizProfile, user, isAdmin, isAdminView } = useAuth() || {};
  const { isOwner } = usePermission();
  const who = { businessId: bizProfile?.id, userId: user?.id };
  const ask = Boolean(who.businessId && who.userId) && !isOwner && !isAdmin && !isAdminView
    && String(user?.role || '').toUpperCase() !== 'ADMIN' && getTypeConfig(bizProfile).type === 'RESTAURANT';
  // Asked for this workplace by name: usePermission answers for a person's
  // first job, which may not be the one on screen.
  const access = useQuery({
    queryKey: ['floor-attention', who.businessId, who.userId, 'may-serve'],
    queryFn: () => floorAttentionApi.mayServe(who),
    enabled: ask,
    refetchInterval: (query) => (query.state.status === 'error' ? POLL_EVERY : false),
    ...NOW_OR_NEVER,
  });
  if (!ask || !access.isSuccess || access.data !== true) return null;
  // Remade for another person or business, so nothing of one is left under the other.
  return <Floor key={`${who.businessId}:${who.userId}`} who={who} />;
}

function Floor({ who }) {
  const { businessId, userId } = who;
  const client = useQueryClient();
  const visible = useVisible();
  const watching = usePaneActive() && visible;
  const attention = useQuery({
    queryKey: ['floor-attention', businessId, userId, 'alerts'],
    queryFn: () => floorAttentionApi.read({ businessId }),
    enabled: watching,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false, // coming back into view already asks
    refetchInterval: (query) => (isRefusal(query.state.error) ? false : POLL_EVERY),
    ...NOW_OR_NEVER,
  });
  const { data, error, isError, refetch } = attention;
  const shown = watching && !isError && data?.onDuty ? data : null;
  const refused = isRefusal(error);

  const [taking, setTaking] = useState(null); // the tabId being asked for
  const [note, setNote] = useState(null);     // { tone, text } about the last table asked for
  const [heard, setHeard] = useState({ id: 0, text: '' }); // what a screen reader is told
  const [sound, setSound] = useState('off');  // 'off' | 'starting' | 'on' | 'blocked'
  const [voice, setVoice] = useState(false);
  const seen = useRef(new Set());
  const chime = useRef(null);
  const alive = useRef(false);
  const looking = useRef(watching);
  const busy = useRef(false);
  const line = useRef(null);
  looking.current = watching;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      chime.current?.close();
      chime.current = null;
      hush();
    };
  }, []);

  // Treat the private socket as an invalidation only. The scoped HTTP read
  // still decides which tables this waiter may see and what time to announce.
  useEffect(() => {
    if (!watching || refused || data?.onDuty === false) return undefined;
    const socket = getSocket();
    if (!socket) return undefined;
    let timer;
    const refresh = () => {
      if (!looking.current || timer != null) return;
      // A pending poll may answer with the previous time during the burst.
      // Leave an active claim's own confirmation read alone.
      if (!busy.current) {
        void client.cancelQueries({ queryKey: ['floor-attention', businessId, userId, 'alerts'], exact: true });
      }
      timer = setTimeout(() => {
        timer = null;
        if (looking.current) void refetch({ cancelRefetch: !busy.current });
      }, 200);
    };
    const changed = (payload) => {
      if (payload?.businessProfileId === businessId) refresh();
    };
    for (const name of TICKET_CHANGES) socket.on(name, changed);
    socket.on('connect', refresh);
    return () => {
      clearTimeout(timer);
      for (const name of TICKET_CHANGES) socket.off(name, changed);
      socket.off('connect', refresh);
    };
  }, [watching, refused, data?.onDuty, client, businessId, userId, refetch]);

  // Put away: forget the answer, so coming back never shows an old one.
  useEffect(() => {
    if (watching) return;
    client.removeQueries({ queryKey: ['floor-attention', businessId, userId, 'alerts'] });
    setNote(null);
  }, [watching, client, businessId, userId]);

  // The right may have been taken away since it was last read.
  useEffect(() => {
    if (refused) client.invalidateQueries({ queryKey: ['floor-attention', businessId, userId, 'may-serve'] });
  }, [refused, client, businessId, userId]);

  const quiet = !shown;
  useEffect(() => {
    if (!quiet) return;
    hush();
    setHeard((last) => (last.text ? { ...last, text: '' } : last));
  }, [quiet]);

  // Only an answer changes what has been seen: a failed check in between does
  // not make the same alert new again.
  useEffect(() => {
    if (!data) return;
    const fresh = data.alerts.filter((alert) => !seen.current.has(alertKey(alert)));
    seen.current = new Set(data.alerts.map(alertKey));
    if (!data.onDuty) { setNote(null); return; }
    if (!fresh.length || !looking.current) {
      // A changed floor can remove a ticket without adding another alert.
      // Retire the previous announcement without repeating the remaining ones.
      setHeard((last) => (last.text ? { ...last, text: '' } : last));
      return;
    }
    setHeard((last) => ({
      id: last.id + 1,
      text: fresh.map((alert) => `${nameOf(alert)}: ${alert.kind === 'ESTIMATE' ? estimateText(alert, Date.now()) : REASON[alert.kind].text}.`).join(' '),
    }));
    if (sound === 'on') {
      chime.current?.play().catch(() => {
        chime.current?.close();
        chime.current = null;
        if (alive.current) setSound('blocked');
      });
    }
    if (voice) speak(spokenFor(fresh));
    // Turning sound or voice on does not announce what is already on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // The button that was pressed may be gone, so the outcome takes the focus.
  useEffect(() => { if (note) line.current?.focus({ preventScroll: true }); }, [note]);

  const switchSound = async () => {
    if (sound === 'on') {
      chime.current?.close();
      chime.current = null;
      setSound('off');
      return;
    }
    setSound('starting');
    let opened = null;
    try {
      opened = await openChime();
      await opened.play(); // lets the person hear what they turned on
      if (!alive.current) { opened.close(); return; }
      chime.current = opened;
      setSound('on');
    } catch {
      opened?.close();
      if (alive.current) setSound('blocked');
    }
  };
  const switchVoice = () => {
    if (voice) hush();
    else speak('Spoken alerts are on.');
    setVoice(!voice);
  };

  const take = useCallback(async (table) => {
    if (busy.current) return;
    busy.current = true;
    setTaking(table.tabId);
    setNote(null);
    const name = table.tableName || 'the table';
    let failure = null;
    try { await floorAttentionApi.claim({ businessId }, table.tabId); } catch (err) { failure = err; }
    // The other pages that show tables read again too, whatever the answer was.
    for (const queryKey of [['openTabs'], ['dineInTab', table.tabId], ['home-today', 'tabs']]) client.invalidateQueries({ queryKey });
    const answer = alive.current && looking.current ? await refetch() : null;
    busy.current = false;
    if (!alive.current) return;
    setTaking(null);
    if (!looking.current) return;
    const row = answer?.isSuccess ? answer.data.alerts.find((alert) => alert.tabId === table.tabId) : null;
    const told = failure?.statusCode >= 400 && failure.statusCode < 500 && failure.statusCode !== 408;
    if (!failure || row?.mine) setNote({ text: `You have taken ${name}.` });
    else if (told) setNote({ tone: 'stop', text: refusalMessage(failure, `Azaman did not give you ${name}.`) });
    else if (row) setNote({ tone: 'stop', text: `Azaman has no record of you taking ${name}. Try again.` });
    else setNote({ tone: 'stop', text: `We do not know if you took ${name}, because Azaman did not answer. Check with your team.` });
  }, [businessId, client, refetch]);

  if (!watching || refused || (!shown && !isError)) return null;

  const tables = shown ? tablesOf(shown.alerts) : [];
  return (
    <Card data-testid="floor-attention" role="region" aria-label="Floor alerts">
      <CardHead>
        <span>Floor alerts</span>
        {tables.length > 0 && <Tag tone="hold">{tables.length === 1 ? '1 table' : `${tables.length} tables`}</Tag>}
      </CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: GAP }}>
          <p key="heard" className="sr-only" role="status" data-testid="floor-attention-heard">
            {shown && heard.text ? <span key={heard.id}>{heard.text}</span> : null}
          </p>
          {isError && (
            <Failed inline testId="floor-attention-failed" title="Floor alerts could not be checked just now." onRetry={() => refetch()} />
          )}
          {shown && tables.length === 0 && <p className="i-text" style={{ margin: 0 }}>No table needs you right now.</p>}
          {tables.length > 0 && (
            <ul style={{ display: 'grid', gap: GAP, listStyle: 'none', margin: 0, padding: 0 }}>
              {tables.map((table) => (
                <li key={table.tabId} style={ROW}>
                  <span className="i-strong" style={{ overflowWrap: 'anywhere' }}>{nameOf(table)}</span>
                  {table.kinds.map((kind) => <Tag key={kind} tone={REASON[kind].tone}>{REASON[kind].text}</Tag>)}
                  {table.estimates.map((alert) => (
                    <span key={alert.ticketId} style={{ display: 'inline-grid', maxWidth: '100%', minWidth: 0, gap: 2 }}>
                      <Tag tone={estimateDue(alert, attention.dataUpdatedAt) ? 'hold' : 'neutral'}>
                        {estimateText(alert, attention.dataUpdatedAt)}
                      </Tag>
                      {alert.dishSummary && (
                        <span className="i-small" style={{ overflowWrap: 'anywhere' }}>{alert.dishSummary}</span>
                      )}
                    </span>
                  ))}
                  {table.mine ? <span className="i-small">Your table</span> : (
                    <Button style={TALL} busy={taking === table.tabId} disabled={taking !== null}
                      aria-label={`Take ${table.tableName || 'table without a name'}`} onClick={() => take(table)}>
                      {taking === table.tabId ? 'Taking table' : 'Take table'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {note && (
            <p ref={line} tabIndex={-1} role={note.tone ? 'alert' : 'status'} data-testid="floor-attention-note" className="i-text"
              style={{ margin: 0, ...(note.tone ? { color: 'var(--stop)' } : {}) }}>{note.text}</p>
          )}
          {shown && (
            <DutyHandovers businessId={businessId} kind="TABLE"
              tableLabels={Object.fromEntries(tables.filter((t) => t.tableName).map((t) => [t.tabId, t.tableName]))}
              onChanged={() => {
                for (const queryKey of [['openTabs'], ['dineInTab'], ['home-today', 'tabs']]) client.invalidateQueries({ queryKey });
                return refetch();
              }} />
          )}
          {shown && (canChime() || canSpeak()) && (
            <div style={ROW}>
              {canChime() && (
                <Button variant="ghost" style={TALL} busy={sound === 'starting'} onClick={switchSound}>
                  {sound === 'on' ? 'Turn sound off' : 'Turn sound on'}
                </Button>
              )}
              {canSpeak() && (
                <Button variant="ghost" style={TALL} onClick={switchVoice}>
                  {voice ? 'Turn spoken alerts off' : 'Turn spoken alerts on'}
                </Button>
              )}
              {sound === 'blocked' && <span role="alert" className="i-small">This browser did not play the sound. Try turning it on again.</span>}
            </div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
