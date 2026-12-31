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
 * action until it can. What is on its way and what is not known are kept with
 * the person and the workplace, not with this card, so leaving the page and
 * coming back never offers a second tap on something not yet settled.
 */
import { qk } from '@/lib/queryKeys';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, CardBody, CardHead, Dialog, Failed, Skel, Tag } from '@/components/instrument';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { endsTrust, isEnded, isOpen, myShiftApi, shiftView } from '@/lib/myShiftApi';
import { usePaneActive } from '@/lib/paneActive';
import { refusalMessage } from '@/lib/refusal';

const TICK = 30_000;
const EVERY = 5 * 60_000;
const TALL = { minHeight: 48 };
// By what was sent, not by the button: the schedule can move on before the answer comes.
const LABEL = { start: 'Starting shift', end: 'Ending shift' };
// A phone that is offline must fail now: a clock-in kept back and sent hours later would be a false record.
const NOW_OR_NEVER = { networkMode: 'always', retry: false };
// 'always' turns off the refresh on reconnecting, so it is asked for. Never one workplace's answer while another's loads.
const READ = { ...NOW_OR_NEVER, refetchOnReconnect: 'always', placeholderData: () => undefined };
const worksHereKey = (who) => ['my-shift', who.businessId, who.userId, 'works-here'];

const clockText = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayText = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const clock = (iso) => clockText.format(new Date(iso));
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
/** "20:00", or "20:00 on Monday 21 December" when it is not today. */
const when = (iso, now) => (sameDay(iso, now) ? clock(iso) : `${clock(iso)} on ${dayText.format(new Date(iso))}`);
const span = (s) => `${clock(s.startTime)} to ${clock(s.endTime)}${sameDay(s.startTime, s.endTime) ? '' : ' the next day'}`;
const lengthOf = (minutes) => (Number.isInteger(minutes) && minutes >= 0 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : '—');

/** Runs `then` each time a folded page is brought forward again, not when it first opens. */
function useOnUnfold(active, then) {
  const folded = useRef(false);
  const latest = useRef(then);
  latest.current = then;
  useEffect(() => {
    if (active && folded.current) latest.current();
    folded.current = !active;
  }, [active]);
}

/**
 * Whether the signed-in person is staff of the business on screen: 'off' | 'loading' | 'failed' | 'no' | 'staff'.
 * @param {{ every?: number|false }} [options]  how often to ask again, for the one card that watches it
 */
export function useMyWork({ every = false } = {}) {
  const { bizProfile, user, isAdmin, isAdminView } = useAuth() || {};
  const { isOwner } = usePermission();
  const who = { businessId: bizProfile?.id, userId: user?.id };
  const ask = Boolean(who.businessId && who.userId) && !isOwner && !isAdmin && !isAdminView
    && String(user?.role || '').toUpperCase() !== 'ADMIN';
  const query = useQuery({
    queryKey: worksHereKey(who),
    queryFn: () => myShiftApi.worksHere(who),
    enabled: ask, refetchInterval: every, ...READ,
  });
  let state = 'off';
  if (ask) state = query.data === undefined || endsTrust(query.error) ? (query.isError ? 'failed' : 'loading') : query.data ? 'staff' : 'no';
  return { who, state, retry: query.refetch };
}

export default function MyShift() {
  const active = usePaneActive(); // a folded page asks for nothing
  // Someone taken off the staff while the page is open must not keep the buttons.
  const { who, state, retry } = useMyWork({ every: active ? EVERY : false });
  const { bizProfile } = useAuth() || {};
  useOnUnfold(active, () => { if (state !== 'off') retry(); });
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

// Ask again on the final review. Leaving this workplace or folding the desk
// releases the active query. The brief never blocks an employee's clock-out.
function ShiftBrief({ who, shiftId, closing = false }) {
  const brief = useQuery({
    ...READ,
    queryKey: ['my-shift', who.businessId, who.userId, 'brief', shiftId, closing],
    queryFn: ({ signal }) => myShiftApi.brief(who, shiftId, signal),
    staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchInterval: closing ? TICK : EVERY,
  });
  if (brief.isFetching || brief.isPending) return <span className="i-small" role="status">Checking your shift summary…</span>;
  if (!brief.isSuccess) return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span className="i-small">Shift summary unavailable. Check outstanding work with your team.</span>
      <Button variant="ghost" style={TALL} onClick={() => brief.refetch()}>Retry summary</Button>
    </div>
  );
  const { metrics, needsReview, station } = brief.data;
  return (
    <div role="group" aria-label="Shift summary" style={{ display: 'grid', gap: 6, marginBottom: closing ? 12 : 0 }}>
      <dl className="i-small" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', margin: 0 }}>
        {metrics.map(({ label, value }) => (
          <div key={label} style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
            <dt>{label}</dt><dd className="i-strong i-num" style={{ margin: 0 }}>{value}</dd>
          </div>
        ))}
      </dl>
      {station && <span className="i-small">The waiting queue is shared. Acknowledgements do not confirm sales.</span>}
      {needsReview && <span className="i-small">Check cover with your team. Ending your shift does not transfer work.</span>}
    </div>
  );
}

function Shift({ who, place }) {
  const client = useQueryClient();
  const active = usePaneActive();
  const key = ['my-shift', who.businessId, who.userId, 'shifts'];
  const read = { queryKey: key, queryFn: () => myShiftApi.list(who), ...READ };
  const actKey = ['my-shift', who.businessId, who.userId, 'act'];
  const shiftsQ = useQuery({ ...read, refetchInterval: active ? EVERY : false });
  const [now, setNow] = useState(() => Date.now());
  const [ending, setEnding] = useState(null);   // the id of the shift the person is asked to confirm ending
  const [said, setSaid] = useState(null);       // { tone, text, id, status, offline } about the last tap
  const [silent, setSilent] = useState(false);  // a check after a lost answer got no answer either
  const [landed, setLanded] = useState(false);  // an outcome is due the focus
  const line = useRef(null);
  const alarm = useRef(null);
  const heading = useRef(null);

  // The last start or end for this person here, from whichever card sent it.
  const last = useMutationState({ filters: { mutationKey: actKey } }).at(-1);
  const sending = last?.status === 'pending' ? last.variables.kind : null;
  // How often and when the schedule was last read: a lost answer stays unknown until it is read again.
  const reading = () => {
    const { dataUpdatedAt = 0, dataUpdateCount = 0 } = client.getQueryState(key) || {};
    return `${dataUpdatedAt}:${dataUpdateCount}`;
  };
  const unsure = last?.status === 'success' && last.data.unsure === true && last.data.reading === reading();

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const online = () => setSaid((s) => (s?.offline ? null : s));
    const timer = window.setInterval(tick, TICK);
    // A hidden tab's timers are held back, so the clock is read again when it is shown.
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', online);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', online);
    };
  }, []);
  useOnUnfold(active, () => { setNow(Date.now()); shiftsQ.refetch({ cancelRefetch: false }); });
  // The question is drawn over the whole window: it does not stay up over another page.
  useEffect(() => { if (!active) setEnding(null); }, [active]);
  // The button that was pressed may be gone, so the outcome takes the focus, but
  // never from someone who has since moved on to another field or page.
  useEffect(() => {
    if (!landed) return;
    const target = line.current || alarm.current || (sending ? null : heading.current);
    if (!target) return;
    setLanded(false);
    const at = document.activeElement;
    const free = !at || at === document.body || target.closest('[data-testid="my-shift"]')?.contains(at);
    if (active && free) target.focus({ preventScroll: true });
  }, [landed, said, unsure, sending, active]);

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
    const refused = failure?.statusCode >= 400 && failure.statusCode < 500 && failure.statusCode !== 408;
    // The server also refuses someone who has just stopped working here.
    if (refused) client.invalidateQueries({ queryKey: worksHereKey(who) });
    await client.cancelQueries({ queryKey: key });
    let rows;
    try { rows = await client.fetchQuery({ ...read, staleTime: 0 }); } catch { return { unsure: true, reading: reading() }; }
    const row = rows.find((s) => s.id === shift.id);
    if (row && (isEnded(row) || (kind === 'start' && isOpen(row)))) return { done: true, row };
    return {
      status: row?.status,
      text: refused
        ? refusalMessage(failure, `Azaman did not ${kind} your shift.`)
        : `Azaman has no record of this, so your shift has not ${kind === 'start' ? 'started' : 'ended'}. Try again.`,
    };
  };

  const act = useMutation({
    mutationKey: actKey,
    ...NOW_OR_NEVER,
    mutationFn: settle,
    onSuccess: ({ done, unsure, row, status, text }, { kind, shift }) => {
      setNow(Date.now());
      setLanded(true);
      if (unsure) setSaid(null);
      else if (done) {
        const ended = kind === 'end' || isEnded(row);
        setSaid({ id: shift.id, status: row.status, text: ended ? `Shift ended at ${clock(row.clockOutTime)}.` : `Shift started at ${clock(row.clockInTime)}.` });
      } else setSaid({ tone: 'stop', id: shift.id, status, text });
    },
    onSettled: async (result) => {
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
    // Asked of the client, not of this card: another card, or this one before it was left, may have sent it.
    if (client.isMutating({ mutationKey: actKey })) return;
    setSilent(false);
    if (navigator.onLine === false) {
      setSaid({ tone: 'stop', offline: true, id: shift.id, status: shift.status,
        text: `You are offline, so nothing was sent and your shift has not ${kind === 'start' ? 'started' : 'ended'}. Try again once you are connected.` });
      setLanded(true);
      return;
    }
    setSaid(null);
    act.mutate({ kind, shift });
  };

  const rows = endsTrust(shiftsQ.error) ? undefined : shiftsQ.data;
  if (!rows && !unsure) {
    return (
      <Frame>
        {shiftsQ.isError
          ? <Failed inline testId="my-shift-failed" title="Your shifts could not be loaded just now." onRetry={() => shiftsQ.refetch()} />
          : <div role="status" aria-label="Loading your shift"><Skel h={48} /></div>}
      </Frame>
    );
  }

  const { open, startable, next, ended } = shiftView(rows || [], now);
  const shown = open || startable || next;
  // Said about a shift that has since moved on, it would contradict the card.
  const note = said && rows?.find((s) => s.id === said.id)?.status === said.status ? said : null;

  const check = async () => {
    const answer = await shiftsQ.refetch();
    setSilent(!answer.isSuccess);
    setLanded(true);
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
          <div ref={alarm} tabIndex={-1} role="alert" data-testid="my-shift-unsure">
            <div className="i-strong">We do not know if that was recorded</div>
            <p className="i-text" style={{ margin: 0 }}>{silent ? 'There is still no answer.' : 'Azaman did not answer.'} Check your connection, then check your shift before trying again.</p>
          </div>
        ) : (
          <div>
            <div ref={heading} tabIndex={-1} className="i-strong" data-testid="my-shift-title">{title}</div>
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
        {active && !unsure && !sending && open && open.id !== ending && !shiftsQ.isError && (
          <ShiftBrief who={who} shiftId={open.id} />
        )}
        {unsure && <div><Button style={TALL} busy={shiftsQ.isFetching} onClick={check}>Check my shift</Button></div>}
        {!unsure && open && (
          <div><Button variant="danger" style={TALL} busy={Boolean(sending)} onClick={() => setEnding(open.id)}>{LABEL[sending] || 'End shift'}</Button></div>
        )}
        {!unsure && startable && (
          <div><Button variant="primary" style={TALL} busy={Boolean(sending)} onClick={() => start(startable)}>{LABEL[sending] || 'Start shift'}</Button></div>
        )}
      </div>
      <Dialog open={active && !unsure && Boolean(ending) && open?.id === ending} onClose={() => setEnding(null)} title="End your shift?">
        <p className="i-text" style={{ marginTop: 0 }}>
          {open && Date.parse(open.endTime) > now ? `It is scheduled until ${when(open.endTime, now)}. ` : ''}
          Once it ends you cannot start this shift again.
        </p>
        {active && !unsure && !sending && open && open.id === ending && (
          <ShiftBrief who={who} shiftId={open.id} closing />
        )}
        <div style={{ display: 'flex', gap: 'calc(var(--u) * 2)', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Button style={TALL} onClick={() => setEnding(null)}>Stay on shift</Button>
          <Button variant="danger" style={TALL} onClick={() => { setEnding(null); send('end', open); }}>End shift now</Button>
        </div>
      </Dialog>
    </Frame>
  );
}
