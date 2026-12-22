/**
 * My shift: a member of staff starts and ends their own shift from Home.
 *
 * Shown to active staff of the business on screen, whatever kind it is (a
 * fuel attendant has little else here), and never to its owner or an admin.
 * The server decides who that is (src/lib/myShiftApi.js); no right is needed.
 *
 * Nothing shows as started or ended before the server says so. When a start or
 * an end gets no clear answer the schedule is read again, and that record
 * decides. If it cannot be read either, the card says so and offers neither
 * action until it can.
 */
import { qk } from '@/lib/queryKeys';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, CardBody, CardHead, Dialog, Failed, Skel, Tag } from '@/components/instrument';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { isEnded, isOpen, myShiftApi, shiftView } from '@/lib/myShiftApi';
import { usePaneActive } from '@/lib/paneActive';
import { refusalMessage } from '@/lib/refusal';

const TICK = 30_000;
const EVERY = 5 * 60_000;
const TALL = { minHeight: 48 };
// A phone that is offline must fail now: a clock-in kept back and sent hours later would be a false record.
const NOW_OR_NEVER = { networkMode: 'always', retry: false };

const clockText = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayText = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const clock = (iso) => clockText.format(new Date(iso));
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
/** "20:00", or "20:00 on Monday 21 December" when it is not today. */
const when = (iso, now) => (sameDay(iso, now) ? clock(iso) : `${clock(iso)} on ${dayText.format(new Date(iso))}`);
const span = (s) => `${clock(s.startTime)} to ${clock(s.endTime)}${sameDay(s.startTime, s.endTime) ? '' : ' the next day'}`;
const lengthOf = (minutes) => (Number.isInteger(minutes) && minutes >= 0 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : '—');

/** Whether the signed-in person is staff of the business on screen: 'off' | 'loading' | 'failed' | 'no' | 'staff'. */
export function useMyWork() {
  const { bizProfile, user, isAdmin, isAdminView } = useAuth() || {};
  const { isOwner } = usePermission();
  const who = { businessId: bizProfile?.id, userId: user?.id };
  const ask = Boolean(who.businessId && who.userId) && !isOwner && !isAdmin && !isAdminView
    && String(user?.role || '').toUpperCase() !== 'ADMIN';
  const query = useQuery({
    queryKey: ['my-shift', who.businessId, who.userId, 'works-here'],
    queryFn: () => myShiftApi.worksHere(who),
    enabled: ask, ...NOW_OR_NEVER,
  });
  let state = 'off';
  if (ask) state = query.data === undefined ? (query.isError ? 'failed' : 'loading') : query.data ? 'staff' : 'no';
  return { who, state, retry: query.refetch };
}

export default function MyShift() {
  const { who, state, retry } = useMyWork();
  const { bizProfile } = useAuth() || {};
  if (state === 'staff') {
    // Remade for another person or business, so nothing of one is ever left under the other.
    return <Shift key={`${who.businessId}:${who.userId}`} who={who} place={bizProfile?.businessName || bizProfile?.business_name || 'this business'} />;
  }
  if (state === 'failed') {
    return <Frame><Failed inline testId="my-shift-failed" title="Your shift could not be checked just now." onRetry={() => retry()} /></Frame>;
  }
  return null;
}

function Frame({ tag, children }) {
  return (
    <Card data-testid="my-shift" role="region" aria-label="My shift">
      <CardHead><span>My shift</span>{tag}</CardHead>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

function Shift({ who, place }) {
  const client = useQueryClient();
  const active = usePaneActive(); // a folded page asks for nothing
  const key = ['my-shift', who.businessId, who.userId, 'shifts'];
  const read = { queryKey: key, queryFn: () => myShiftApi.list(who), ...NOW_OR_NEVER };
  const shiftsQ = useQuery({ ...read, refetchInterval: active ? EVERY : false });
  const [now, setNow] = useState(() => Date.now());
  const [ending, setEnding] = useState(null);   // the shift the person is asked to confirm ending
  const [said, setSaid] = useState(null);       // { tone, text, id, status } about the last tap
  const [unsureAt, setUnsureAt] = useState(null); // the age of the schedule when an answer was lost
  const busy = useRef(false);
  const line = useRef(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK);
    return () => window.clearInterval(timer);
  }, []);
  // The button that was pressed may be gone, so the outcome takes the focus.
  useEffect(() => { if (said) line.current?.focus({ preventScroll: true }); }, [said]);

  const settle = async ({ kind, shift }) => {
    let failure;
    try {
      const row = await myShiftApi[kind](who, shift.id);
      // A read sent before this answer would bring the old state back.
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, (rows) => rows?.map((s) => (s.id === row.id ? { ...s, ...row } : s)));
      client.invalidateQueries({ queryKey: key });
      return { done: true, row };
    } catch (error) { failure = error; }
    await client.cancelQueries({ queryKey: key });
    let rows;
    try { rows = await client.fetchQuery({ ...read, staleTime: 0 }); } catch { return { unsure: true }; }
    const row = rows.find((s) => s.id === shift.id);
    if (row && (isEnded(row) || (kind === 'start' && isOpen(row)))) return { done: true, row };
    const refused = failure?.statusCode >= 400 && failure.statusCode < 500 && failure.statusCode !== 408;
    return {
      status: row?.status,
      text: refused
        ? refusalMessage(failure, `The server did not ${kind} your shift.`)
        : `The server has no record of this, so your shift has not ${kind === 'start' ? 'started' : 'ended'}. Try again.`,
    };
  };

  const act = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: settle,
    onSuccess: ({ done, unsure, row, status, text }, { kind, shift }) => {
      setNow(Date.now());
      if (unsure) {
        setUnsureAt(client.getQueryState(key)?.dataUpdatedAt ?? 0);
        setSaid(null);
      } else if (done) {
        const ended = kind === 'end' || isEnded(row);
        setSaid({ id: shift.id, status: row.status, text: ended ? `Shift ended at ${clock(row.clockOutTime)}.` : `Shift started at ${clock(row.clockInTime)}.` });
      } else setSaid({ tone: 'stop', id: shift.id, status, text });
    },
    onSettled: async (result) => {
      busy.current = false;
      const members = qk.teamChat.members(who.businessId, who.userId);
      const unread = qk.teamChat.unread(who.userId);
      if (result?.unsure || isEnded(result?.row || {})) {
        // Do not leave the previous shift's conversations available during a refresh.
        await Promise.all([members, unread].map(queryKey => client.cancelQueries({ queryKey })));
        client.setQueryData(members, old => old?.members ? { ...old, canChat: false,
          members: old.members.map(m => ({ ...m, unreadCount: null })) } : old);
        client.removeQueries({ queryKey: qk.teamChat.thread(who.businessId, who.userId).slice(0, -1) });
        client.setQueryData(unread, old => old?.filter(b => b.businessId !== who.businessId));
      }
      client.invalidateQueries({ queryKey: members });
      client.invalidateQueries({ queryKey: unread });
    },
  });
  const send = (kind, shift) => {
    if (busy.current) return;
    busy.current = true;
    setSaid(null);
    act.mutate({ kind, shift });
  };

  const rows = shiftsQ.data;
  if (!rows) {
    return (
      <Frame>
        {shiftsQ.isError
          ? <Failed inline testId="my-shift-failed" title="Your shifts could not be loaded just now." onRetry={() => shiftsQ.refetch()} />
          : <div role="status" aria-label="Loading your shift"><Skel h={48} /></div>}
      </Frame>
    );
  }

  const { open, startable, next, ended } = shiftView(rows, now);
  const unsure = unsureAt !== null && shiftsQ.dataUpdatedAt === unsureAt;
  const sending = act.isPending ? act.variables.kind : null;
  const shown = open || startable || next;
  // Said about a shift that has since moved on, it would contradict the card.
  const note = said && rows.find((s) => s.id === said.id)?.status === said.status ? said : null;

  const check = async () => {
    const answer = await shiftsQ.refetch();
    if (answer.isSuccess) setUnsureAt(null);
  };
  const start = (shift) => {
    // The page may have been left open past the end of the shift.
    const at = Date.now();
    if (shiftView(rows, at).startable?.id !== shift.id) { setNow(at); shiftsQ.refetch(); return; }
    send('start', shift);
  };

  let title;
  let body;
  if (open) {
    title = `On shift since ${when(open.clockInTime, now)}`;
    const over = Date.parse(open.endTime) <= now;
    body = `At ${place}. ${over ? 'It was due to end' : 'It ends'} at ${when(open.endTime, now)}.`;
  } else if (startable) {
    title = `Your shift is ${span(startable)}`;
    body = Date.parse(startable.startTime) < now
      ? `At ${place}. It was due to start at ${when(startable.startTime, now)}, so starting now is recorded as late.`
      : `At ${place}, today.`;
  } else if (next) {
    title = `Your next shift is on ${dayText.format(new Date(next.startTime))}`;
    body = `${span(next)}, at ${place}. You can start it on the day.`;
  } else {
    title = 'No shift is scheduled for you';
    body = `Ask your manager at ${place} to add you to the schedule.`;
  }

  return (
    <Frame tag={!unsure && open && (
      <Tag tone={open.status === 'LATE' ? 'hold' : 'go'} live>{open.status === 'LATE' ? 'On shift, started late' : 'On shift'}</Tag>
    )}>
      <div style={{ display: 'grid', gap: 'calc(var(--u) * 3)' }}>
        {unsure ? (
          <div role="alert" data-testid="my-shift-unsure">
            <div className="i-strong">We do not know if that was recorded</div>
            <p className="i-text" style={{ margin: 0 }}>The server did not answer. Check your connection, then check your shift before trying again.</p>
          </div>
        ) : (
          <div>
            <div className="i-strong" data-testid="my-shift-title">{title}</div>
            <p className="i-text" style={{ margin: 0 }}>{shown?.shiftLabel ? `${shown.shiftLabel}. ` : ''}{body}</p>
            {ended && !open && (
              <p className="i-small" data-testid="my-shift-ended" style={{ margin: 0 }}>
                Your last shift ended at {clock(ended.clockOutTime)}, {lengthOf(ended.actualMinutes)} after it started.
              </p>
            )}
          </div>
        )}
        {note && (
          <p ref={line} tabIndex={-1} role={note.tone ? 'alert' : 'status'} data-testid="my-shift-note" className="i-text"
            style={{ margin: 0, ...(note.tone ? { color: 'var(--stop)' } : {}) }}>{note.text}</p>
        )}
        {shiftsQ.isError && !unsure && (
          <Failed inline testId="my-shift-old" title="This could not be refreshed, so it may be out of date." onRetry={() => shiftsQ.refetch()} />
        )}
        {unsure && <div><Button style={TALL} busy={shiftsQ.isFetching} onClick={check}>Check my shift</Button></div>}
        {!unsure && open && (
          <div><Button variant="danger" style={TALL} busy={Boolean(sending)} onClick={() => setEnding(open)}>{sending ? 'Ending shift' : 'End shift'}</Button></div>
        )}
        {!unsure && startable && (
          <div><Button variant="primary" style={TALL} busy={Boolean(sending)} onClick={() => start(startable)}>{sending ? 'Starting shift' : 'Start shift'}</Button></div>
        )}
      </div>
      <Dialog containFocus open={Boolean(ending) && open?.id === ending.id} onClose={() => setEnding(null)} title="End your shift?">
        <p className="i-text" style={{ marginTop: 0 }}>
          {ending && Date.parse(ending.endTime) > now ? `It is scheduled until ${when(ending.endTime, now)}. ` : ''}
          Once it ends you cannot start this shift again.
        </p>
        <div style={{ display: 'flex', gap: 'calc(var(--u) * 2)', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Button style={TALL} onClick={() => setEnding(null)}>Stay on shift</Button>
          <Button variant="danger" style={TALL} onClick={() => { const shift = ending; setEnding(null); send('end', shift); }}>End shift now</Button>
        </div>
      </Dialog>
    </Frame>
  );
}
