import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ASK_NOW, isRefusal } from '@/lib/liveRead';
import { usePaneActive } from '@/lib/paneActive';
import { eventsFor, eventIssue, inGhana, validPass } from '@/lib/stayEvents';
import { Button, CardBody, Input } from '@/components/instrument';
import CameraScan from '@/components/CameraScan';

const actions = { display: 'flex', gap: 8, flexWrap: 'wrap' };
const hit = { minHeight: 48 };
const titleOf = row => row.caption?.replace(/(^|\s)#event(?=\s|$)/gi, ' ').trim() || 'Event';
const doorLabel = row => row.eventLocation ? titleOf(row) + ' · ' + row.eventLocation : titleOf(row);
const eventKey = row => JSON.stringify([row.id, row.eventStartsAt, row.eventEndsAt, row.eventLocation]);

// Use the report's clock. Include the round trip, and account for sleep
// on browsers whose monotonic clock pauses while the device is suspended.
function remaining(snapshot, row) {
  const elapsed = Math.max(0, performance.now() - snapshot.started, Date.now() - snapshot.wall);
  return Date.parse(row.eventEndsAt) - Date.parse(snapshot.asOf) - elapsed;
}

export default function StayEvents({ businessId, userId, canManage = false, canAdmit = false }) {
  const [selected, setSelected] = useState(null);
  const active = usePaneActive();
  if (!businessId || !userId || (!canAdmit && !canManage)) return null;
  const mode = !canManage ? 'attendance' : selected === 'attendance' && !canAdmit ? null : selected;
  return <CardBody>
    {canManage && <div style={actions}>
      <Button variant="ghost" style={hit} aria-expanded={mode === 'manage'}
        onClick={() => setSelected(mode === 'manage' ? null : 'manage')}>Upcoming events</Button>
      {canAdmit && <Button variant="ghost" style={hit} aria-expanded={mode === 'attendance'}
        onClick={() => setSelected(mode === 'attendance' ? null : 'attendance')}>Check-in & attendance</Button>}
    </div>}
    {mode && active && <EventList key={JSON.stringify([businessId, userId, mode])} {...{ mode, businessId, userId }} />}
  </CardBody>;
}

function EventList({ mode, businessId, userId }) {
  const api = useMemo(() => eventsFor(businessId), [businessId]);
  const client = useQueryClient();
  const query = useQuery({
    ...ASK_NOW, queryKey: ['stay-events', businessId, userId, mode],
    queryFn: async () => {
      const started = performance.now();
      const wall = Date.now();
      return { ...await api.list(mode), started, wall };
    },
    gcTime: 0, retry: false, placeholderData: () => undefined, refetchOnMount: 'always', refetchOnWindowFocus: 'always',
  });
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState('');
  const [blocked, setBlocked] = useState(false);
  const report = mode === 'attendance';
  const snapshot = query.isFetchedAfterMount && !query.isError && !blocked ? query.data : null;
  const [closed, setClosed] = useState(() => new Set());
  const { refetch } = query;
  const closeEntry = useCallback(ids => {
    setClosed(previous => new Set([...previous, ...ids]));
    setSelected(previous => ids.includes(previous) ? null : previous);
  }, []);

  useEffect(() => {
    if (!report || !snapshot) return undefined;
    const live = snapshot.events.filter(row => !closed.has(eventKey(row))
      && Date.parse(row.eventEndsAt) > Date.parse(snapshot.asOf));
    if (!live.length) return undefined;
    let timer;
    function check() {
      clearTimeout(timer);
      const waits = live.map(row => remaining(snapshot, row));
      const ended = live.filter((_, i) => waits[i] <= 0);
      if (ended.length) {
        closeEntry(ended.map(eventKey));
        // A submission already refreshes the attendance report on settlement.
        if (!busy.current) refetch({ cancelRefetch: false });
        return;
      }
      timer = setTimeout(check, Math.ceil(Math.min(2_147_483_647, ...waits)));
    }
    check();
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [report, snapshot, closed, closeEntry, refetch]);

  // Passes stay out of the mutation cache and are discarded on submission.
  async function submit(row, value) {
    if (busy.current || !snapshot || query.isFetching) return;
    // A key press can arrive before a delayed expiry timer runs.
    if (report && (closed.has(eventKey(row)) || remaining(snapshot, row) <= 0)) {
      closeEntry([eventKey(row)]);
      setNotice('Entry has closed for this event.');
      refetch({ cancelRefetch: false });
      return;
    }
    busy.current = true;
    setPending(true);
    setNotice('');
    setSelected(null);
    try {
      if (report) {
        const at = await api.admit(row, value);
        setNotice('Guest checked in for ' + doorLabel(row) + ' at ' + inGhana(at) + ' Ghana time.');
      } else {
        await api.change(row, value);
        setNotice('Schedule updated for ' + titleOf(row) + '.');
      }
    } catch (error) {
      const denied = isRefusal(error);
      if (report && error?.code === 'ENTRY_CLOSED') closeEntry([eventKey(row)]);
      setBlocked(denied);
      setNotice(denied ? 'Check your venue permissions.' : error?.code === 'ENTRY_INVALID'
        ? 'Pass invalid, expired or already used. Ask the guest to check their pass.'
        : error?.statusCode === 409 ? 'The event changed or entry is closed. Check the schedule.'
          : 'Could not confirm this action. Check the latest records before trying again.');
    } finally {
      await client.invalidateQueries({ queryKey: ['stay-events', businessId, userId, mode] });
      if (!report) await client.invalidateQueries({ queryKey: ['stories-up', businessId] });
      busy.current = false;
      setPending(false);
    }
  }
  return <section aria-label={report ? 'Attendance' : 'Scheduled events'}>
    <Button style={hit} variant="ghost" disabled={pending || query.isFetching}
      onClick={async () => {
        setSelected(null);
        setNotice('');
        const result = await query.refetch();
        if (result.isSuccess) setBlocked(false);
      }}>Refresh events</Button>
    {notice && <p role="status" style={{ overflowWrap: 'anywhere' }}>{notice}</p>}
    {query.isError || blocked ? <p role="alert">Could not verify events for this venue.</p>
      : !snapshot ? <p>Checking events…</p> : <>
        {report && <p className="i-small">Attendance as of {inGhana(snapshot.asOf)} Ghana time. Includes up to 50 archived events.</p>}
        {!snapshot.events.length && <p>{report ? 'No attendance records yet.' : 'No upcoming events.'}</p>}
        {snapshot.events.map(row => {
          const id = eventKey(row);
          const open = !report || (!closed.has(id) && remaining(snapshot, row) > 0);
          const disabled = query.isFetching || pending;
          return <article key={id} style={{ marginBlock: 12, overflowWrap: 'anywhere' }}>
            <strong>{titleOf(row)}</strong>
            <div className="i-small">{inGhana(row.eventStartsAt)} to {inGhana(row.eventEndsAt)} Ghana time</div>
            {row.eventLocation && <div>{row.eventLocation}</div>}
            <div>{row.attending} RSVPs{report ? ' · ' + row.admitted + ' checked in'
              : row.eventCapacity === null ? ' · No limit' : ' · ' + (row.eventCapacity - row.attending) + ' spaces left'}</div>
            {open && (selected === id
              ? <Editor {...{ row, report, disabled }} close={() => setSelected(null)} save={value => submit(row, value)} />
              : <Button style={hit} disabled={disabled}
                aria-label={report && row.eventLocation ? 'Check in guest for ' + doorLabel(row) : undefined}
                onClick={() => { setSelected(id); setNotice(''); }}>
                {report ? 'Check in guest' : 'Reschedule'}
              </Button>)}
          </article>;
        })}
      </>}
  </section>;
}

function Editor({ row, report, disabled, close, save }) {
  const [start, setStart] = useState(row.eventStartsAt.slice(0, 16));
  const [end, setEnd] = useState(row.eventEndsAt.slice(0, 16));
  const [pass, setPass] = useState('');
  const [camera, setCamera] = useState(false);
  const [problem, setProblem] = useState('');
  const scan = useCallback(value => {
    setCamera(false);
    setPass(validPass(value) ? value : '');
    setProblem(validPass(value) ? '' : 'Scan an Azaman event pass.');
  }, []);
  function submit(e) {
    e.preventDefault();
    if (disabled) return;
    if (report) {
      if (!validPass(pass)) return setProblem('Scan an Azaman event pass.');
      setPass('');
      save(pass);
      return;
    }
    const issue = eventIssue(start, end);
    if (issue) return setProblem(issue);
    const eventStartsAt = new Date(start + 'Z').toISOString();
    const eventEndsAt = new Date(end + 'Z').toISOString();
    if (eventStartsAt === row.eventStartsAt && eventEndsAt === row.eventEndsAt) return setProblem('Choose a different time.');
    save({ eventStartsAt, eventEndsAt });
  }
  return <form onSubmit={submit} autoComplete="off" aria-label={report ? 'Entry for ' + doorLabel(row) : undefined}
    style={{ display: 'grid', gap: 8 }}>
    {report ? <>
      <p className="i-small">Confirm <strong>{doorLabel(row)}</strong> with the guest before scanning their one-time RSVP pass.</p>
      {camera ? <CameraScan onRead={scan} onClose={() => setCamera(false)} /> : <>
        <Button type="button" style={hit} onClick={() => { setPass(''); setCamera(true); }}>Scan guest QR</Button>
        <Input type="password" autoComplete="off" label="Guest pass from scanner" value={pass}
          onChange={e => { setProblem(''); setPass(e.target.value.trim()); }} />
      </>}
    </> : <>
      <Input type="datetime-local" required label="New start (Ghana time)" value={start} onChange={e => setStart(e.target.value)} />
      <Input type="datetime-local" required label="New end (Ghana time)" value={end} onChange={e => setEnd(e.target.value)} />
      <p className="i-small">Guests with an RSVP will be notified of the new time.</p>
    </>}
    {problem && <p role="alert">{problem}</p>}
    <div style={actions}>
      <Button type="submit" style={hit} disabled={disabled || (report && (!pass || camera))}>{report ? 'Confirm entry' : 'Save and notify guests'}</Button>
      <Button type="button" variant="ghost" style={hit} onClick={close}>Cancel</Button>
    </div>
  </form>;
}
