/**
 * Scheduling: who works when. The week's shifts, the swap requests waiting for
 * a decision, who is on duty now, and the rotations that lay shifts out ahead.
 *
 * It is built on what the server really answers:
 *   - GET /shifts            { shifts }   each with the employee and their username
 *   - GET /shifts/team/on-duty { team }   shifts that are clocked in (or late)
 *   - GET /shifts/swaps      { swaps }    each with the requester and, once a
 *                                         colleague has taken it, the claimer
 *   - PATCH /shifts/:id      changes only times, break, label, location, notes:
 *                            the person and the day are fixed once it is made
 *   - POST /shifts/rotation  wants the whole list of shifts to make
 * A person is known by their username (the server holds no full name).
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, Clock, Lock, Plus, Repeat, UserX,
} from '@/components/icons';

import { shiftApi, employeeApi } from '@/lib/marketplaceApi';
import { clock, dateOnly, dateTime, failure, personName, said, useRights } from '@/lib/peopleKit';
import {
  Avatar, Button, Card, CardBody, CardHead, ConfirmRail, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';

const KEY = ['people', 'scheduling'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// The server's own words for each state (prisma ShiftStatus, ShiftSwapStatus).
const SHIFT_STATUS = {
  SCHEDULED: ['neutral', 'Scheduled'], CLOCKED_IN: ['go', 'On duty'], LATE: ['hold', 'On duty, late'],
  CLOCKED_OUT: ['neutral', 'Finished'], NO_SHOW: ['stop', 'No-show'],
};
const SWAP_STATUS = {
  PENDING: ['hold', 'Waiting'], APPROVED: ['go', 'Approved'], REJECTED: ['stop', 'Rejected'],
  CANCELLED: ['neutral', 'Cancelled'], EXPIRED: ['neutral', 'Expired'],
};

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (date) => {
  const d = new Date(date); const day = d.getDay();
  d.setDate(d.getDate() - day + (day === 0 ? -6 : 1)); d.setHours(0, 0, 0, 0);
  return d;
};
const at = (date, time) => new Date(`${date}T${time}`);
const timeOf = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const uuid = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `rot_${Date.now().toString(36)}_${Math.floor(performance.now() * 1000).toString(36)}`);

/** The list under `key` in an answer, or a thrown error: a wrong shape must show as a failure, never as nothing. */
function listOf(answer, key) {
  if (!answer || !Array.isArray(answer[key])) throw new Error(`Azaman's answer was not complete. Try again.`);
  return answer[key];
}

/** The engine's own text is not for people; say what is true instead. */
const looksLikeEngine = (message) => /^Invalid `|invocation/i.test(String(message || ''));
const swapRefusal = (error, fallback) => (looksLikeEngine(error?.message)
  ? 'This is not available yet. Azaman could not settle this swap.'
  : said(error, fallback));

/** A toggle (a weekday, a mark): the business colour behind it when it is on. */
// One tap fills both times; they can still be changed below.
const USUAL_SHIFTS = [['Morning', '06:00', '14:00'], ['Day', '08:00', '17:00'], ['Evening', '14:00', '22:00'], ['Night', '22:00', '06:00']];
const chosenLook = {
  '--btn-bg': 'var(--accent-soft)', '--btn-hover': 'var(--accent-soft)', '--btn-line': 'var(--accent-ink)', '--btn-fg': 'var(--accent-ink)',
};
const actionsRow = { display: 'flex', justifyContent: 'flex-end', gap: 8 };

const lengthSince = (iso) => {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
};

const weekLabel = (weekStart) => {
  const end = addDays(weekStart, 6);
  const a = weekStart.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const b = end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${a} – ${b}`;
};

/** Everything the server needs to lay a rotation out: one entry per shift, from today on. */
function rotationPattern({ employeeId, days, startTime, endTime, weeks, label }) {
  const rotationId = uuid();
  const first = mondayOf(new Date());
  const entries = [];
  for (let w = 0; w < weeks; w += 1) {
    for (const d of [...days].sort((a, b) => a - b)) {
      const date = dayKey(addDays(first, w * 7 + d));
      const start = at(date, startTime);
      let end = at(date, endTime);
      if (end <= start) end = addDays(end, 1);
      if (Number.isNaN(start.getTime()) || start.getTime() <= Date.now()) continue;
      entries.push({
        employeeId, date: new Date(`${date}T00:00`).toISOString(),
        startTime: start.toISOString(), endTime: end.toISOString(), ...(label ? { label } : {}), rotationId,
      });
    }
  }
  return entries;
}

// ── The page ─────────────────────────────────────────────────────────────────
export default function Scheduling() {
  const queryClient = useQueryClient();
  const { can, unresolved, isOwner } = useRights();
  const canView = can('shifts.view');
  const canCreate = can('shifts.create');
  const canRotate = can(['shifts.create', 'shifts.publish']);
  const canUpdate = can('shifts.update');
  const canDelete = can('shifts.delete');
  const canDecide = can('shifts.approve_swap');
  const canListPeople = can('employees.view');

  const [tab, setTab] = useState('week');
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [dialog, setDialog] = useState(null);       // { mode: 'add' } | { mode: 'open', shift }
  const [rejecting, setRejecting] = useState(null); // the swap being turned down
  const [note, setNote] = useState('');

  // The window asks a day either side: the server reads dates as UTC days.
  const from = dayKey(addDays(weekStart, -1));
  const to = dayKey(addDays(weekStart, 8));
  const shiftsQ = useQuery({
    queryKey: [...KEY, 'shifts', from, to],
    queryFn: async () => listOf(await shiftApi.list({ startDate: from, endDate: to }), 'shifts'),
    enabled: !unresolved && canView,
  });
  const dutyQ = useQuery({
    queryKey: [...KEY, 'on-duty'],
    queryFn: async () => listOf(await shiftApi.teamOnDuty(), 'team'),
    enabled: !unresolved && canView,
  });
  const swapsQ = useQuery({
    queryKey: [...KEY, 'swaps'],
    queryFn: async () => listOf(await shiftApi.listSwaps(), 'swaps'),
    enabled: !unresolved && canView,
  });
  // The people to choose from: the directory when this person may read it,
  // otherwise only the people already on the schedule.
  const wantsPeople = dialog?.mode === 'add' || tab === 'rotations';
  const peopleQ = useQuery({
    queryKey: [...KEY, 'people'],
    queryFn: async () => listOf(await employeeApi.list(), 'employees'),
    enabled: !unresolved && canListPeople && wantsPeople,
  });

  const week = useMemo(() => {
    const keys = new Set(Array.from({ length: 7 }, (_, i) => dayKey(addDays(weekStart, i))));
    return (shiftsQ.data || []).filter((s) => keys.has(dayKey(new Date(s.startTime))));
  }, [shiftsQ.data, weekStart]);

  const choices = useMemo(() => {
    if (canListPeople) return (peopleQ.data || []).filter((e) => e.status === 'ACTIVE');
    const seen = new Map();
    [...(shiftsQ.data || []).map((s) => s.employee), ...(swapsQ.data || []).map((s) => s.requestingEmployee)]
      .forEach((e) => { if (e && e.status === 'ACTIVE' && !seen.has(e.id)) seen.set(e.id, e); });
    return [...seen.values()];
  }, [canListPeople, peopleQ.data, shiftsQ.data, swapsQ.data]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  // Moving to another week keeps the last week's shifts on show while the new ones load: that is loading, not "no shifts".
  const shiftsLoading = shiftsQ.isLoading || shiftsQ.isPlaceholderData;
  const pendingSwaps = (swapsQ.data || []).filter((s) => s.status === 'PENDING');
  const pastSwaps = (swapsQ.data || []).filter((s) => s.status !== 'PENDING');
  const noShows = week.filter((s) => s.status === 'NO_SHOW').length;

  const approve = useMutation({
    mutationFn: (id) => shiftApi.approveSwap(id),
    onSuccess: () => { refresh(); toast.go('Swap approved. The two shifts have changed hands.'); },
    onError: (error) => toast.stop(swapRefusal(error, 'The swap was not approved.')),
  });
  const reject = useMutation({
    mutationFn: ({ id, text }) => shiftApi.rejectSwap(id, text),
    onSuccess: () => { refresh(); setRejecting(null); setNote(''); toast.go('Swap turned down'); },
    onError: (error) => toast.stop(swapRefusal(error, 'The swap was not turned down.')),
  });

  if (unresolved) {
    return (
      <div data-testid="scheduling">
        <PageHead title="Scheduling" lede="Shifts, swap requests and who is on duty." />
        <div className="i-stat-row">{[0, 1, 2, 3].map((i) => <StatCard key={i} label="" loading />)}</div>
      </div>
    );
  }
  if (!canView) {
    return (
      <div data-testid="scheduling">
        <PageHead title="Scheduling" lede="Shifts, swap requests and who is on duty." />
        <Card><Empty icon={Lock} title="The schedule is not open to you"
          body="Seeing shifts needs “shifts.view”. Ask the owner to add it in Settings, under Team Access." /></Card>
      </div>
    );
  }

  return (
    <div data-testid="scheduling">
      <PageHead
        title="Scheduling"
        lede="Lay out shifts, settle swap requests, and see who is on duty right now."
        actions={(
          <>
            {canRotate && <Button icon={Repeat} onClick={() => setTab('rotations')}>Plan a rotation</Button>}
            {/* The rotation form has its own main action; one ink button to a view. */}
            {canCreate && <Button variant={tab === 'rotations' ? 'default' : 'primary'} icon={Plus} onClick={() => setDialog({ mode: 'add' })}>Add a shift</Button>}
          </>
        )}
      >
        <Tabs
          value={tab} onValueChange={setTab} label="Scheduling"
          options={[
            { value: 'week', label: 'Week' },
            { value: 'swaps', label: 'Swap requests', count: pendingSwaps.length },
            { value: 'duty', label: 'On duty now', count: (dutyQ.data || []).length },
            ...(canRotate ? [{ value: 'rotations', label: 'Rotations' }] : []),
          ]}
        />
      </PageHead>

      <div className="i-stat-row" style={{ marginBottom: 32 }}>
        <StatCard label="Shifts this week" icon={CalendarClock} value={week.length} hint="on the schedule"
          loading={shiftsLoading} failed={shiftsQ.isError} />
        <StatCard label="Swap requests" icon={ArrowLeftRight} value={pendingSwaps.length} hint="waiting for a decision"
          tone={pendingSwaps.length ? 'hold' : 'neutral'} loading={swapsQ.isLoading} failed={swapsQ.isError} />
        <StatCard label="On duty now" icon={Clock} value={(dutyQ.data || []).length} hint="clocked in"
          loading={dutyQ.isLoading} failed={dutyQ.isError} />
        <StatCard label="No-shows this week" icon={UserX} value={noShows} hint="marked after the shift ended"
          tone={noShows ? 'stop' : 'neutral'} loading={shiftsLoading} failed={shiftsQ.isError} />
      </div>

      {tab === 'week' && (
        <section className="i-section" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">{weekLabel(weekStart)}</h2>
              <p className="i-section__lede">Select a shift to see it{canUpdate ? ', change its times' : ''} or take it off the schedule.</p>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <Button size="sm" iconOnly icon={ChevronLeft} aria-label="Previous week" onClick={() => setWeekStart((d) => addDays(d, -7))} />
              <Button size="sm" onClick={() => setWeekStart(mondayOf(new Date()))}>This week</Button>
              <Button size="sm" iconOnly icon={ChevronRight} aria-label="Next week" onClick={() => setWeekStart((d) => addDays(d, 7))} />
            </div>
          </div>
          {shiftsQ.isError ? (
            <Card><Failed {...failure(shiftsQ.error, { what: 'the schedule', right: 'shifts.view' })} onRetry={() => shiftsQ.refetch()} /></Card>
          ) : shiftsLoading ? (
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))' }}>
              {Array.from({ length: 7 }).map((_, i) => <Skel key={i} h={150} />)}
            </div>
          ) : (
            <WeekGrid weekStart={weekStart} shifts={week} onOpen={(shift) => setDialog({ mode: 'open', shift })} />
          )}
        </section>
      )}

      {tab === 'swaps' && (
        <SwapRequests
          query={swapsQ} pending={pendingSwaps} past={pastSwaps} canDecide={canDecide}
          busyId={approve.isPending ? approve.variables : null}
          onApprove={(id) => approve.mutate(id)} onReject={(swap) => { setRejecting(swap); setNote(''); }}
        />
      )}

      {tab === 'duty' && <OnDuty query={dutyQ} />}

      {tab === 'rotations' && canRotate && (
        <RotationForm choices={choices} peopleQ={canListPeople ? peopleQ : null} onMade={() => { refresh(); setTab('week'); setWeekStart(mondayOf(new Date())); }} />
      )}

      {dialog && (
        <ShiftDialog
          key={dialog.shift?.id || 'add'} state={dialog} choices={choices} peopleQ={canListPeople ? peopleQ : null}
          rights={{ canUpdate, canDelete, isOwner }}
          onClose={() => setDialog(null)} onChanged={() => { refresh(); setDialog(null); }}
        />
      )}

      <Dialog open={!!rejecting} onClose={() => setRejecting(null)} title="Turn down this swap">
        <div className="i-stack">
          <p className="i-text">
            {rejecting ? `${personName(rejecting.requestingEmployee?.user)} keeps the shift. ` : ''}Add a note they will see.
          </p>
          <Input label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why the swap cannot happen" />
          <div style={actionsRow}>
            <Button variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="danger" busy={reject.isPending} onClick={() => reject.mutate({ id: rejecting.id, text: note.trim() || undefined })}>
              Turn down
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// ── The week ─────────────────────────────────────────────────────────────────
function WeekGrid({ weekStart, shifts, onOpen }) {
  const today = dayKey(new Date());
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const byDay = useMemo(() => {
    const map = {};
    shifts.forEach((s) => { (map[dayKey(new Date(s.startTime))] ||= []).push(s); });
    Object.values(map).forEach((list) => list.sort((a, b) => new Date(a.startTime) - new Date(b.startTime)));
    return map;
  }, [shifts]);
  return (
    <div data-testid="scheduling-week" style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', alignItems: 'start' }}>
      {days.map((d, i) => {
        const key = dayKey(d);
        const list = byDay[key] || [];
        return (
          <div key={key} style={{ display: 'grid', gap: 8, minWidth: 0 }}>
            <div style={{
              display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', paddingBottom: 8,
              borderBottom: `2px solid ${key === today ? 'var(--accent-ink)' : 'var(--line)'}`,
            }}>
              <span className="i-caption" style={key === today ? { color: 'var(--accent-ink)' } : undefined}>{WEEKDAYS[i]}</span>
              <span className="i-num" style={{ fontSize: 18, fontWeight: 600, lineHeight: 1, color: key === today ? 'var(--accent-ink)' : 'var(--text)' }}>{d.getDate()}</span>
            </div>
            {list.length === 0 ? (
              <p className="i-small">No shifts</p>
            ) : list.map((s) => <ShiftTile key={s.id} shift={s} onOpen={onOpen} />)}
          </div>
        );
      })}
    </div>
  );
}

function ShiftTile({ shift, onOpen }) {
  const [tone, label] = SHIFT_STATUS[shift.status] || ['neutral', shift.status];
  const overnight = new Date(shift.endTime).toDateString() !== new Date(shift.startTime).toDateString();
  return (
    <Card
      role="button" tabIndex={0} data-testid="shift-tile" data-press=""
      onClick={() => onOpen(shift)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(shift); } }}
      style={{ padding: 12, display: 'grid', gap: 4, minWidth: 0, borderRadius: 'var(--r4)' }}
    >
      <span style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {personName(shift.employee?.user)}
      </span>
      <span className="i-num" style={{ fontSize: 13, lineHeight: 1.4, color: 'var(--text-2)' }}>
        {clock(shift.startTime)}–{clock(shift.endTime)}{overnight ? ' +1' : ''}
      </span>
      {shift.shiftLabel && <span className="i-small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shift.shiftLabel}</span>}
      <span style={{ marginTop: 4 }}><Tag tone={tone}>{label}</Tag></span>
    </Card>
  );
}

// ── One shift: add, see, change, remove ─────────────────────────────────────
function ShiftDialog({ state, choices, peopleQ, rights, onClose, onChanged }) {
  const shift = state.shift || null;
  const adding = state.mode === 'add';
  // The server lets only the times, break, label and notes change once a shift is made.
  const editable = adding || (rights.canUpdate && shift?.status === 'SCHEDULED');
  const [form, setForm] = useState(() => (adding
    ? { employeeId: '', date: dayKey(new Date()), start: '', end: '', breakMinutes: '30', label: '', notes: '' }
    : {
      employeeId: shift.employeeId, date: dayKey(new Date(shift.startTime)), start: timeOf(shift.startTime), end: timeOf(shift.endTime),
      breakMinutes: String(shift.breakMinutes ?? 30), label: shift.shiftLabel || '', notes: shift.notes || '',
    }));
  const [error, setError] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const start = at(form.date, form.start);
  let end = at(form.date, form.end);
  const overnight = !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end <= start;
  if (overnight) end = addDays(end, 1);
  const breakMinutes = Number.parseInt(form.breakMinutes, 10);

  const save = useMutation({
    mutationFn: () => {
      const common = {
        startTime: start.toISOString(), endTime: end.toISOString(),
        breakMinutes: Number.isFinite(breakMinutes) && breakMinutes >= 0 ? breakMinutes : 30,
        shiftLabel: form.label.trim() || null, notes: form.notes.trim() || null,
      };
      return adding
        ? shiftApi.create({ employeeId: form.employeeId, shiftDate: start.toISOString(), locationId: null, ...common })
        : shiftApi.update(shift.id, common);
    },
    onSuccess: () => { toast.go(adding ? 'Shift added' : 'Shift updated'); onChanged(); },
    onError: (e) => setError(said(e, 'The shift was not saved.')),
  });
  const remove = useMutation({
    mutationFn: () => shiftApi.remove(shift.id),
    onSuccess: () => { toast.go('Shift removed'); onChanged(); },
    onError: (e) => setError(said(e, 'The shift was not removed.')),
  });
  const noShow = useMutation({
    mutationFn: () => shiftApi.markNoShow(shift.id),
    onSuccess: () => { toast.go('Marked as a no-show'); onChanged(); },
    onError: (e) => setError(said(e, 'The no-show was not recorded.')),
  });

  const submit = () => {
    setError(null);
    if (adding && !form.employeeId) return setError('Choose who works this shift.');
    if (!form.date || !form.start || !form.end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return setError('Give the day and both times.');
    return save.mutate();
  };

  const canRemove = !adding && rights.canDelete && !['CLOCKED_IN', 'LATE'].includes(shift.status);
  const canNoShow = !adding && rights.isOwner && rights.canUpdate && shift.status === 'SCHEDULED' && new Date(shift.endTime).getTime() < Date.now();
  const [tone, label] = shift ? (SHIFT_STATUS[shift.status] || ['neutral', shift.status]) : [];
  const person = adding ? null : personName(shift.employee?.user);

  return (
    <Dialog open onClose={onClose} width={480} title={adding ? 'Add a shift' : (editable ? 'Change shift' : 'Shift')}>
      <div className="i-stack" style={{ gap: 14 }}>
        {adding ? (
          <>
            <Select label="Who works" value={form.employeeId} onChange={set('employeeId')} disabled={peopleQ?.isLoading}
              options={[{ value: '', label: peopleQ?.isLoading ? 'Loading people…' : 'Choose someone…' }, ...choices.map((e) => ({ value: e.id, label: `${personName(e.user)}${e.title ? `, ${e.title}` : ''}` }))]} />
            {peopleQ?.isError && <Failed inline title="The list of people could not be loaded just now." onRetry={() => peopleQ.refetch()} />}
          </>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Avatar name={person} size={36} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="i-h3">{person}</div>
              <div className="i-small">
                {dateOnly(shift.startTime)}{shift.employee?.title ? `, ${shift.employee.title}` : ''}
              </div>
            </div>
            <Tag tone={tone}>{label}</Tag>
          </div>
        )}

        {adding && <Input label="Day" type="date" value={form.date} onChange={set('date')} />}
        {!adding && editable && (
          <p className="i-small">
            The person and the day are fixed once a shift is made. To move it, remove it and add it again.
          </p>
        )}
        {editable ? (
          <>
            {adding && (
              <div role="group" aria-label="Usual times" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {USUAL_SHIFTS.map(([name, from, to]) => {
                  const on = form.start === from && form.end === to;
                  return (
                    <Button key={name} size="sm" aria-pressed={on} style={on ? chosenLook : undefined} title={`${from} to ${to}`}
                      onClick={() => setForm((f) => ({ ...f, start: from, end: to }))}>{name}</Button>
                  );
                })}
              </div>
            )}
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Starts" type="time" value={form.start} onChange={set('start')} />
              <Input label="Ends" type="time" value={form.end} onChange={set('end')}
                hint={overnight ? 'Runs past midnight and ends the next day.' : undefined} />
            </div>
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 2fr' }}>
              <Input label="Break (minutes)" type="number" min="0" value={form.breakMinutes} onChange={set('breakMinutes')} />
              <Input label="Label" value={form.label} onChange={set('label')} placeholder="e.g. Morning A" />
            </div>
            <Input label="Notes" value={form.notes} onChange={set('notes')} placeholder="Anything the person should know" />
          </>
        ) : (
          <dl className="i-kv">
            <dt>Shift</dt><dd>{dateTime(shift.startTime)} to {dateTime(shift.endTime)}</dd>
            <dt>Break</dt><dd>{shift.breakMinutes} minutes</dd>
            {shift.shiftLabel && (<><dt>Label</dt><dd>{shift.shiftLabel}</dd></>)}
            {shift.clockInTime && (<><dt>Clocked in</dt><dd>{dateTime(shift.clockInTime)}{shift.isLate ? `, ${shift.lateMinutes} min late` : ''}</dd></>)}
            {shift.clockOutTime && (<><dt>Clocked out</dt><dd>{dateTime(shift.clockOutTime)}</dd></>)}
            {shift.notes && (<><dt>Notes</dt><dd>{shift.notes}</dd></>)}
          </dl>
        )}

        {error && <Failed inline title={error} />}

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            {canRemove && <ConfirmRail label="Remove shift" confirmLabel="Yes, remove" onConfirm={() => { setError(null); remove.mutate(); }} />}
            {canNoShow && <ConfirmRail label="Mark no-show" confirmLabel="Yes, no-show" onConfirm={() => { setError(null); noShow.mutate(); }} />}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={onClose}>{editable ? 'Cancel' : 'Close'}</Button>
            {editable && <Button variant="primary" busy={save.isPending} onClick={submit}>{adding ? 'Add shift' : 'Save changes'}</Button>}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

// ── Swap requests ────────────────────────────────────────────────────────────
function SwapRequests({ query, pending, past, canDecide, busyId, onApprove, onReject }) {
  if (query.isError) {
    return <Card><Failed {...failure(query.error, { what: 'the swap requests' })} onRetry={() => query.refetch()} /></Card>;
  }
  if (query.isLoading) return <Skel h={120} />;
  if (pending.length === 0 && past.length === 0) {
    return <Card><Empty icon={ArrowLeftRight} title="No swap requests" body="When someone asks to hand a shift to a colleague, it appears here for a decision." /></Card>;
  }
  return (
    <>
      <section className="i-section" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="i-section__head"><div>
          <h2 className="i-h2">Waiting for a decision</h2>
          <p className="i-section__lede">A swap can be approved once a colleague has agreed to take the shift.</p>
        </div></div>
        {pending.length === 0 ? (
          <Card><CardBody><p className="i-muted">Nothing is waiting.</p></CardBody></Card>
        ) : pending.map((swap) => {
          const asker = personName(swap.requestingEmployee?.user);
          const taker = swap.claimingEmployee ? personName(swap.claimingEmployee.user) : null;
          return (
            <Card key={swap.id} data-testid="swap-row">
              <CardBody>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', minWidth: 0 }}>
                    <Avatar name={asker} size={36} />
                    <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                      <div className="i-h3">{asker}</div>
                      <div className="i-small i-num">
                        {swap.requestingShift ? `${dateOnly(swap.requestingShift.startTime)}, ${clock(swap.requestingShift.startTime)}–${clock(swap.requestingShift.endTime)}` : 'The shift is no longer on the schedule'}
                      </div>
                      {swap.reason && <div className="i-text" style={{ marginTop: 4 }}>“{swap.reason}”</div>}
                      <div className="i-small" style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginTop: 4, color: taker ? 'var(--text-2)' : 'var(--text-3)' }}>
                        {taker
                          ? <CheckCircle2 size={16} strokeWidth={1.75} style={{ flex: 'none', color: 'var(--go)' }} aria-hidden />
                          : <Clock size={16} strokeWidth={1.75} style={{ flex: 'none' }} aria-hidden />}
                        <span>{taker ? `${taker} will take it${swap.claimingShift ? ' and give back another shift' : ''}.` : 'Waiting for a colleague to take it'}</span>
                      </div>
                    </div>
                  </div>
                  {canDecide && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Button variant="ghost" size="sm" onClick={() => onReject(swap)}>Turn down</Button>
                      <Button size="sm" disabled={!taker} busy={busyId === swap.id} onClick={() => onApprove(swap.id)}>Approve</Button>
                    </div>
                  )}
                </div>
              </CardBody>
            </Card>
          );
        })}
      </section>
      {past.length > 0 && (
        <section className="i-section" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="i-section__head"><h2 className="i-h2">Settled</h2></div>
          <Card>
            <div className="i-table-wrap">
              <table className="i-table">
                <thead><tr><th>Person</th><th>Shift</th><th>Asked</th><th>Result</th></tr></thead>
                <tbody>
                  {past.slice(0, 15).map((swap) => {
                    const [tone, label] = SWAP_STATUS[swap.status] || ['neutral', swap.status];
                    return (
                      <tr key={swap.id} data-testid="swap-row">
                        <td style={{ color: 'var(--text)' }}>{personName(swap.requestingEmployee?.user)}</td>
                        <td className="i-num">{swap.requestingShift ? `${dateOnly(swap.requestingShift.startTime)}, ${clock(swap.requestingShift.startTime)}` : '—'}</td>
                        <td className="i-num">{dateOnly(swap.requestedAt)}</td>
                        <td><Tag tone={tone}>{label}</Tag>{swap.managerNote ? <span className="i-small" style={{ marginLeft: 8 }}>{swap.managerNote}</span> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </section>
      )}
    </>
  );
}

// ── Who is on duty ───────────────────────────────────────────────────────────
function OnDuty({ query }) {
  if (query.isError) {
    return <Card><Failed {...failure(query.error, { what: 'who is on duty', right: 'shifts.view' })} onRetry={() => query.refetch()} /></Card>;
  }
  if (query.isLoading) return <Skel h={120} />;
  const team = query.data || [];
  if (team.length === 0) {
    return <Card><Empty icon={Clock} title="No one is on duty" body="People who have clocked in and not yet out appear here." /></Card>;
  }
  return (
    <div className="i-grid-3">
      {team.map((s) => {
        const who = personName(s.employee?.user);
        return (
          <Card key={s.id} data-testid="duty-row">
            <CardBody>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <Avatar name={who} size={40} squircle />
                <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2 }}>
                  <div className="i-h3">{who}</div>
                  <div className="i-small i-num">
                    Since {clock(s.clockInTime || s.startTime)}, {lengthSince(s.clockInTime || s.startTime)} so far
                  </div>
                </div>
                <Tag tone={s.status === 'LATE' ? 'hold' : 'go'} live>{s.status === 'LATE' ? 'Late' : 'On duty'}</Tag>
              </div>
              <div className="i-small i-num" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)', color: 'var(--text-2)' }}>
                Shift {clock(s.startTime)}–{clock(s.endTime)}{s.shiftLabel ? `, ${s.shiftLabel}` : ''}
              </div>
            </CardBody>
          </Card>
        );
      })}
    </div>
  );
}

// ── Rotations ────────────────────────────────────────────────────────────────
/** Why one shift could not be made, in words that fit after its day. */
const LEFT_OUT = {
  ON_LEAVE: 'day off',
  SHIFT_OVERLAP: 'another shift then',
  PERSON_NOT_ACTIVE: 'does not work here now',
  PERSON_NOT_FOUND: 'does not work here now',
};

function RotationForm({ choices, peopleQ, onMade }) {
  const [form, setForm] = useState({ employeeId: '', days: [], start: '09:00', end: '17:00', breakMinutes: '30', weeks: '4', label: '' });
  const [error, setError] = useState(null);
  const [leftOut, setLeftOut] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const weeks = Math.min(12, Math.max(1, Number.parseInt(form.weeks, 10) || 1));
  const entries = form.employeeId && form.days.length
    ? rotationPattern({ employeeId: form.employeeId, days: form.days, startTime: form.start, endTime: form.end, weeks, label: form.label.trim() })
    : [];

  const make = useMutation({
    mutationFn: () => {
      const breakMinutes = Number.parseInt(form.breakMinutes, 10);
      return shiftApi.createRotation({
        rotationPattern: entries, shiftLabel: form.label.trim() || undefined,
        breakMinutes: Number.isFinite(breakMinutes) && breakMinutes >= 0 ? breakMinutes : 30,
        skipRefused: true,
      });
    },
    onSuccess: (answer) => {
      const made = Array.isArray(answer?.shifts) ? answer.shifts.length : entries.length;
      const skipped = (Array.isArray(answer?.skipped) ? answer.skipped : []).filter((one) => entries[one.index]);
      if (skipped.length) {
        setLeftOut({ made, rows: skipped.map((one) => ({ start: entries[one.index].startTime, why: LEFT_OUT[one.code] || one.message })) });
        return;
      }
      toast.go(`${made} shift${made === 1 ? '' : 's'} added`);
      onMade();
    },
    onError: (e) => setError(said(e, 'The rotation was not created.')),
  });

  const toggle = (d) => setForm((f) => ({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] }));
  if (leftOut) {
    return (
      <Card>
        <CardHead>{leftOut.made === 0 ? 'No shifts were added' : `${leftOut.made} shift${leftOut.made === 1 ? '' : 's'} added`}</CardHead>
        <CardBody>
          <div style={{ display: 'grid', gap: 12, maxWidth: 560 }} role="status">
            <p className="i-muted">{leftOut.rows.length === 1 ? 'One day could not be planned:' : `${leftOut.rows.length} days could not be planned:`}</p>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
              {leftOut.rows.map((row) => (
                <li key={row.start}>
                  {new Date(row.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}: {row.why}
                </li>
              ))}
            </ul>
            <div><Button variant="primary" onClick={onMade}>Show the schedule</Button></div>
          </div>
        </CardBody>
      </Card>
    );
  }
  return (
    <Card>
      <CardHead>New rotation</CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 16, maxWidth: 560 }}>
          <p className="i-muted">Repeats the same shift on the chosen weekdays for several weeks. Only days still ahead are made.</p>
          <Select label="Who works" value={form.employeeId} onChange={set('employeeId')}
            options={[{ value: '', label: 'Choose someone…' }, ...choices.map((e) => ({ value: e.id, label: personName(e.user) }))]} />
          {peopleQ?.isError && <Failed inline title="The list of people could not be loaded just now." onRetry={() => peopleQ.refetch()} />}
          <div className="i-field">
            <div className="i-label">Days</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {WEEKDAYS.map((name, d) => (
                <Button key={name} size="sm" aria-pressed={form.days.includes(d)} onClick={() => toggle(d)}
                  style={form.days.includes(d) ? chosenLook : undefined}>{name}</Button>
              ))}
            </div>
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Starts" type="time" value={form.start} onChange={set('start')} />
            <Input label="Ends" type="time" value={form.end} onChange={set('end')} hint={form.end <= form.start ? 'Runs past midnight and ends the next day.' : undefined} />
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr 2fr' }}>
            <Input label="Break (minutes)" type="number" min="0" value={form.breakMinutes} onChange={set('breakMinutes')} />
            <Input label="Weeks" type="number" min="1" max="12" value={form.weeks} onChange={set('weeks')} />
            <Input label="Label" value={form.label} onChange={set('label')} placeholder="e.g. Morning A" />
          </div>
          {error && <Failed inline title={error} />}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
            <Button variant="primary" icon={Repeat} busy={make.isPending} disabled={entries.length === 0}
              onClick={() => { setError(null); make.mutate(); }}>
              Create {entries.length || ''} shift{entries.length === 1 ? '' : 's'}
            </Button>
            <span className="i-small">
              {!form.employeeId || !form.days.length ? 'Choose a person and at least one day.' : entries.length === 0 ? 'None of those days are still ahead.' : 'A day off or another shift is left out and named.'}
            </span>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
