/**
 * Housekeeping: the rooms to clean and inspect, as the server keeps them.
 *
 * Built on what the server does today:
 *   - the board is GET .../hotel/housekeeping: { board: { pending, inProgress,
 *     completed, inspected, failed } }, each task with its room (a task in
 *     progress or done also with its employee);
 *   - a task's checklist is `checklistItems`, [{ task, done }]; ticking an item
 *     sends { itemIndex, done }, and the last tick completes the task, but
 *     does not make the room ready (only "complete" does that), so the page
 *     follows the last tick with "complete" itself, and keeps "Mark done"
 *     offered while the room still shows as being cleaned;
 *   - assigning a housekeeper starts the task (status IN_PROGRESS);
 *   - "complete" marks it COMPLETED; an inspector then passes it (INSPECTED) or
 *     fails it, which sends it back to IN_PROGRESS with the inspector's note;
 *   - assigning needs the employees list (employees.view), inspecting needs
 *     hotel.housekeeping.inspect; a housekeeper without the first can take a
 *     task for themselves.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckSquare, ClipboardList, Clock, Filter, Plus, RotateCcw, Sparkles, Square, UserCheck } from 'lucide-react';

import { employeeApi, hotelOpsApi } from '@/lib/marketplaceApi';
import { usePaneActive } from '@/lib/paneActive';
import { safeImageUrl } from '@/lib/safeUrl';
import { toast } from '@/lib/toast';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Progress, Select, Skel, StatCard, Switch, Tag, Textarea,
} from '@/components/instrument';
import {
  ASSIGNABLE_ROLES, TASK_COLUMNS, TASK_TYPES, assignable, checklistOf, employeeName, floorLabel, isOverdue, loadFailure, minutesOpen,
  openFor, priorityOf, readBoard, readEmployees, readRooms, readTemplates, roomStatus, roomTypeLabel, taskTypeLabel, useRights, whenLabel,
} from '@/lib/hotelModel';

const SUB = { font: '400 var(--t-sm)/1.45 var(--font)', color: 'var(--text-3)' };
const FACT = { font: '600 var(--t-xs, 11px)/1.3 var(--font)', color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.04em' };

export default function HotelHousekeeping() {
  const queryClient = useQueryClient();
  const { allowed, resolving } = useRights();
  const inUse = usePaneActive();

  const [floorFilter, setFloorFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!inUse) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [inUse]);

  const can = {
    board: allowed('hotel.housekeeping.manage'),
    inspect: allowed('hotel.housekeeping.inspect'),
    employees: allowed('employees.view'),
    rooms: allowed('hotel.rooms.view'),
  };

  // ── What the server holds ────────────────────────────────────────────────
  const boardQuery = useQuery({
    queryKey: ['hotelBoard'],
    queryFn: async () => readBoard(await hotelOpsApi.getHousekeepingTasks()),
    enabled: can.board && !resolving,
    refetchInterval: inUse ? 30_000 : false,
  });
  const tasks = boardQuery.data || [];

  // Only people who may read the team are asked for it.
  const employeesQuery = useQuery({
    queryKey: ['hotelEmployees'],
    queryFn: async () => readEmployees(await employeeApi.list()),
    enabled: can.employees && can.board && !resolving,
    staleTime: 60_000,
  });
  const housekeepers = assignable(employeesQuery.data || []);

  // A housekeeper who cannot read the team can still take a task: their own employment says who they are.
  const meQuery = useQuery({
    queryKey: ['hotelMyEmployment'],
    queryFn: async () => (await employeeApi.me())?.employee || null,
    enabled: can.board && !resolving && !can.employees,
    staleTime: 5 * 60_000,
  });
  const me = meQuery.data && ASSIGNABLE_ROLES.includes(meQuery.data.role) ? meQuery.data : null;

  const roomsQuery = useQuery({
    queryKey: ['hotelRooms'],
    queryFn: async () => readRooms(await hotelOpsApi.getRooms()),
    enabled: creating && can.rooms,
    staleTime: 30_000,
  });
  const templatesQuery = useQuery({
    queryKey: ['hotelTemplates'],
    queryFn: async () => readTemplates(await hotelOpsApi.getHousekeepingTemplates()),
    enabled: creating && can.board,
    staleTime: 60_000,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['hotelBoard'] });
    queryClient.invalidateQueries({ queryKey: ['hotelRooms'] });
  };
  const selected = tasks.find((t) => t.id === selectedId) || null;

  // ── Changes ──────────────────────────────────────────────────────────────
  const assignMutation = useMutation({
    mutationFn: ({ taskId, employeeId }) => hotelOpsApi.assignTask(taskId, employeeId),
    onSuccess: () => { toast.go('Assigned, and started'); refresh(); },
    onError: (error) => toast.stop(error.message || 'The task was not assigned.'),
  });
  const tickMutation = useMutation({
    mutationFn: async ({ taskId, index, done }) => {
      const answer = await hotelOpsApi.setChecklistItem(taskId, index, done);
      // The last tick completes the task on the server, but leaves its room
      // "being cleaned": only POST .../complete makes the room ready (and it
      // may be called on a task already completed). So the page completes it,
      // as "Mark done" would.
      if (answer?.task?.status !== 'COMPLETED') return { completed: false };
      try { await hotelOpsApi.completeTask(taskId); return { completed: true, freed: true }; }
      catch (error) { return { completed: true, freed: false, error }; }
    },
    onSuccess: (outcome) => {
      refresh();
      if (outcome.completed && outcome.freed) toast.go('Checklist done: marked done, waiting for an inspector');
      else if (outcome.completed) toast.stop('The checklist is done, but the room was not made ready', { description: outcome.error?.message || 'Use "Mark done" to try again.' });
    },
    onError: (error) => toast.stop(error.message || 'The checklist item was not saved.'),
  });
  const completeMutation = useMutation({
    mutationFn: async ({ taskId, notes, selfInspect }) => {
      await hotelOpsApi.completeTask(taskId, notes ? { notes } : undefined);
      if (!selfInspect) return { inspected: null };
      try { await hotelOpsApi.inspectTask(taskId, { passed: true, notes: 'Self-inspected' }); return { inspected: true }; }
      catch (error) { return { inspected: false, error }; }
    },
    onSuccess: (outcome) => {
      refresh();
      if (outcome.inspected === false) toast.stop('Marked done, but the inspection was not recorded', { description: outcome.error?.message || 'An inspector can pass it.' });
      else toast.go(outcome.inspected ? 'Done and inspected' : 'Marked done, waiting for an inspector');
    },
    onError: (error) => toast.stop(error.message || 'The task was not marked done.'),
  });
  const inspectMutation = useMutation({
    mutationFn: ({ taskId, passed, notes }) => hotelOpsApi.inspectTask(taskId, { passed, notes }),
    onSuccess: (_a, { passed }) => { toast.go(passed ? 'Passed inspection' : 'Failed, and sent back to housekeeping'); refresh(); },
    onError: (error) => toast.stop(error.message || 'The inspection was not recorded.'),
  });

  if (resolving) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHead title="Housekeeping" lede="Rooms to clean and inspect." />
        <Skel className="h-24" /><Skel className="h-72" />
      </div>
    );
  }

  const failure = boardQuery.isError ? loadFailure(boardQuery.error, { what: 'the housekeeping board', right: 'the housekeeping right (Manage housekeeping)' }) : null;
  const loading = can.board && boardQuery.isLoading;
  const failedFigures = boardQuery.isError || !can.board;

  // ── Filters ──────────────────────────────────────────────────────────────
  const floors = [...new Set(tasks.map((t) => t.room?.floor ?? null))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  const staff = employeesQuery.data
    ? housekeepers.map((e) => ({ value: e.id, label: employeeName(e) }))
    : [...new Map(tasks.filter((t) => t.employee).map((t) => [t.employee.id, { value: t.employee.id, label: employeeName(t.employee) }])).values()];
  const shown = tasks.filter((t) => (
    (floorFilter === '' || String(t.room?.floor ?? 'none') === floorFilter)
    && (!typeFilter || t.taskType === typeFilter)
    && (!assigneeFilter || t.employeeId === assigneeFilter)
  ));
  const filtering = floorFilter !== '' || typeFilter || assigneeFilter;
  const count = (status) => tasks.filter((t) => t.status === status).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} data-testid="housekeeping">
      <PageHead
        title="Housekeeping"
        lede="Rooms to clean and inspect, who has them, and how long they have been open."
        actions={can.board && <Button variant="primary" size="sm" icon={Plus} onClick={() => setCreating(true)} data-testid="new-task">New task</Button>}
      />

      {can.board && (
      <div className="i-stat-row">
        <StatCard label="To do" icon={Sparkles} value={count('PENDING')} loading={loading} failed={failedFigures} />
        <StatCard label="In progress" icon={Clock} value={count('IN_PROGRESS')} loading={loading} failed={failedFigures} />
        <StatCard label="Done, to inspect" icon={ClipboardList} tone={count('COMPLETED') > 0 ? 'hold' : undefined} value={count('COMPLETED')} loading={loading} failed={failedFigures} />
        <StatCard label="Overdue" icon={AlertTriangle} tone={tasks.some((t) => isOverdue(t, now)) ? 'stop' : undefined} value={tasks.filter((t) => isOverdue(t, now)).length} hint="past their target time" loading={loading} failed={failedFigures} />
      </div>
      )}

      {can.board && !failure && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
          <span style={{ ...FACT, display: 'inline-flex', alignItems: 'center', gap: 6, paddingBottom: 10 }}><Filter size={13} /> Filter</span>
          <div style={{ width: 160 }}>
            <Select label="Floor" value={floorFilter} onChange={(e) => setFloorFilter(e.target.value)}
              options={[{ value: '', label: 'All floors' }, ...floors.map((f) => ({ value: String(f ?? 'none'), label: floorLabel(f) }))]} />
          </div>
          <div style={{ width: 180 }}>
            <Select label="Task type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}
              options={[{ value: '', label: 'All task types' }, ...Object.entries(TASK_TYPES).map(([value, t]) => ({ value, label: t.label }))]} />
          </div>
          <div style={{ width: 200 }}>
            <Select label="Housekeeper" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}
              options={[{ value: '', label: 'Everyone' }, ...staff]} />
          </div>
          {filtering && <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => { setFloorFilter(''); setTypeFilter(''); setAssigneeFilter(''); }}>Reset filters</Button>}
        </div>
      )}

      {!can.board ? (
        <Card><CardBody><Failed title="You do not have access to housekeeping." body="It needs the housekeeping right (Manage housekeeping). Ask the owner to add it in Settings, under Team Access." /></CardBody></Card>
      ) : failure ? (
        <Card><CardBody><Failed title={failure.title} body={failure.body} onRetry={failure.refused ? undefined : () => boardQuery.refetch()} /></CardBody></Card>
      ) : loading ? (
        <Skel className="h-72" />
      ) : tasks.length === 0 ? (
        <Card><Empty icon={Sparkles} title="No housekeeping tasks" body="Tasks appear here when a room needs cleaning or inspecting." /></Card>
      ) : (
        <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(230px, 1fr))', gap: 12, alignItems: 'start', minWidth: 1180 }}>
            {TASK_COLUMNS.map((column) => {
              const inColumn = shown.filter((t) => t.status === column.key);
              return (
                <Card key={column.key} flush data-testid={`column-${column.key}`}>
                  <CardHead style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ font: '620 var(--t-md)/1.3 var(--font)' }}>{column.label}</span>
                    <Tag tone={column.tone}>{inColumn.length}</Tag>
                  </CardHead>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, minHeight: 120 }}>
                    {inColumn.length === 0 && <p style={{ ...SUB, textAlign: 'center', margin: '18px 0' }}>{filtering ? 'None match the filters.' : 'Nothing here.'}</p>}
                    {inColumn.map((task) => <TaskCard key={task.id} task={task} now={now} employees={employeesQuery.data} onOpen={() => setSelectedId(task.id)} />)}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      <TaskDialog
        task={selected} now={now} onClose={() => setSelectedId(null)}
        roomHasOpenTask={Boolean(selected && tasks.some((t) => t.id !== selected.id && t.roomId === selected.roomId && (t.status === 'PENDING' || t.status === 'IN_PROGRESS')))}
        can={can} housekeepers={housekeepers} employeesQuery={employeesQuery} me={me} employees={employeesQuery.data}
        mutations={{ assign: assignMutation, tick: tickMutation, complete: completeMutation, inspect: inspectMutation }}
      />
      <CreateDialog
        open={creating} onClose={() => setCreating(false)} canRooms={can.rooms}
        roomsQuery={roomsQuery} templatesQuery={templatesQuery} onCreated={() => { setCreating(false); refresh(); }}
      />
    </div>
  );
}

// ── A task on the board ──────────────────────────────────────────────────────

function assigneeName(task, employees) {
  if (task.employee) return employeeName(task.employee);
  const known = employees?.find((e) => e.id === task.employeeId);
  if (known) return employeeName(known);
  return task.employeeId ? 'Assigned' : null;
}

function TaskCard({ task, now, employees, onOpen }) {
  const items = checklistOf(task);
  const done = items.filter((i) => i.done).length;
  const priority = priorityOf(task.priority);
  const overdue = isOverdue(task, now);
  const open = minutesOpen(task, now);
  const who = assigneeName(task, employees);
  const sentBack = task.status === 'IN_PROGRESS' && task.inspectionPassed === false;
  return (
    <button
      type="button" onClick={onOpen} data-testid="task-card"
      style={{
        textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 8, padding: 12, cursor: 'pointer',
        background: 'var(--surface)', border: `1px solid ${overdue ? 'var(--stop-edge)' : 'var(--line)'}`, borderRadius: 'var(--r3)', color: 'var(--text)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <div>
          <div style={{ font: '640 var(--t-md)/1.3 var(--font)' }}>Room {task.room?.roomNumber ?? '—'}</div>
          <div style={SUB}>{floorLabel(task.room?.floor)}</div>
        </div>
        <Tag tone={priority.tone}>{priority.label}</Tag>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Tag tone="neutral">{taskTypeLabel(task.taskType)}</Tag>
        {sentBack && <Tag tone="stop">Sent back</Tag>}
        {overdue && <Tag tone="stop">Overdue</Tag>}
      </div>
      {items.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', ...SUB }}><span>Checklist</span><span className="i-num">{done}/{items.length}</span></div>
          <Progress value={done} max={items.length} tone={done === items.length ? 'go' : 'accent'} />
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, ...SUB }}>
        <span>{who || 'Not assigned'}</span>
        {(task.status === 'PENDING' || task.status === 'IN_PROGRESS') && open != null && <span>{task.status === 'PENDING' ? 'Waiting' : 'Open'} {openFor(open)}</span>}
      </div>
    </button>
  );
}

// ── One task ─────────────────────────────────────────────────────────────────

function TaskDialog({ task, now, onClose, can, housekeepers, employeesQuery, me, employees, mutations, roomHasOpenTask }) {
  const [assignee, setAssignee] = useState('');
  const [note, setNote] = useState('');
  const [selfInspect, setSelfInspect] = useState(false);
  useEffect(() => { setAssignee(''); setNote(''); setSelfInspect(false); }, [task?.id]);

  if (!task) return <Dialog open={false} onClose={onClose} />;
  const items = checklistOf(task);
  const inProgress = task.status === 'IN_PROGRESS';
  const canAssign = task.status === 'PENDING' || task.status === 'FAILED' || inProgress;
  const type = TASK_TYPES[task.taskType];
  const priority = priorityOf(task.priority);
  const room = task.room ? roomStatus(task.room.status) : null;
  const who = assigneeName(task, employees);
  const sentBack = inProgress && task.inspectionPassed === false;

  return (
    <Dialog open onClose={onClose} title={`Room ${task.room?.roomNumber ?? ''} · ${taskTypeLabel(task.taskType)}`} width={600}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} data-testid="task-dialog">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12 }}>
          <div><div style={FACT}>Priority</div><Tag tone={priority.tone}>{priority.label}</Tag></div>
          <div><div style={FACT}>Room now</div>{room ? <Tag tone={room.tone}>{room.label}</Tag> : '—'}</div>
          <div><div style={FACT}>Target</div><span>{type ? `${type.minutes} min` : '—'}</span></div>
          <div><div style={FACT}>Housekeeper</div><span>{who || 'Not assigned'}</span></div>
        </div>

        {sentBack && (
          <div role="status" style={{ padding: '10px 12px', borderRadius: 'var(--r3)', background: 'var(--stop-bg)', color: 'var(--stop)', font: '500 var(--t-sm)/1.45 var(--font)' }}>
            Sent back after an inspection{task.inspectionNote ? `: ${task.inspectionNote}` : '.'}
          </div>
        )}
        {task.status === 'FAILED' && task.inspectionNote && (
          <div role="status" style={{ padding: '10px 12px', borderRadius: 'var(--r3)', background: 'var(--stop-bg)', color: 'var(--stop)', font: '500 var(--t-sm)/1.45 var(--font)' }}>
            Failed inspection: {task.inspectionNote}
          </div>
        )}

        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={FACT}>Checklist</span>
            <span style={SUB}>{items.filter((i) => i.done).length} of {items.length} done</span>
          </div>
          {items.length === 0 ? (
            <p style={{ ...SUB, margin: 0 }}>This task has no checklist.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 2, maxHeight: 220, overflowY: 'auto' }}>
              {items.map((item, index) => (
                <li key={`${index}-${item.task}`}>
                  <button
                    type="button" disabled={!inProgress || mutations.tick.isPending}
                    onClick={() => mutations.tick.mutate({ taskId: task.id, index, done: !item.done })}
                    style={{ display: 'flex', gap: 10, alignItems: 'flex-start', width: '100%', textAlign: 'left', padding: '6px 4px', background: 'none', border: 0, cursor: inProgress ? 'pointer' : 'default', color: item.done ? 'var(--text-3)' : 'var(--text)', textDecoration: item.done ? 'line-through' : 'none', font: '400 var(--t-sm)/1.4 var(--font)' }}
                  >
                    {item.done ? <CheckSquare size={16} style={{ color: 'var(--accent-ink)', flex: 'none' }} /> : <Square size={16} style={{ color: 'var(--text-3)', flex: 'none' }} />}
                    <span>{item.task || `Item ${index + 1}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!inProgress && items.length > 0 && task.status === 'PENDING' && <p style={{ ...SUB, margin: '8px 0 0' }}>Assign the task to start it; then the list can be ticked off.</p>}
        </section>

        {(task.beforePhotoUrl || task.afterPhotoUrl) && (
          <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {[['Before', task.beforePhotoUrl], ['After', task.afterPhotoUrl]].map(([label, url]) => (
              <div key={label}>
                <div style={{ ...FACT, marginBottom: 6 }}>{label}</div>
                {safeImageUrl(url) ? <img src={safeImageUrl(url)} alt={`${label} cleaning`} style={{ width: '100%', height: 110, objectFit: 'cover', borderRadius: 'var(--r3)', border: '1px solid var(--line)' }} /> : <p style={SUB}>No photo.</p>}
              </div>
            ))}
          </section>
        )}

        {task.description && (
          <div><div style={FACT}>Note</div><p style={{ margin: '4px 0 0', font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' }}>{task.description}</p></div>
        )}
        {task.status === 'INSPECTED' && (
          <div>
            <div style={FACT}>Inspection</div>
            <p style={{ margin: '4px 0 0', font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' }}>
              Passed{task.inspectedAt ? ` · ${whenLabel(task.inspectedAt)}` : ''}{task.inspectionNote ? ` · ${task.inspectionNote}` : ''}
            </p>
          </div>
        )}

        {canAssign && (
          <section style={{ display: 'grid', gap: 8 }}>
            <span style={FACT}>{inProgress ? 'Reassign' : 'Assign and start'}</span>
            {can.employees ? (
              employeesQuery.isError ? (
                <Failed inline title="The team could not be loaded just now." onRetry={() => employeesQuery.refetch()} />
              ) : (
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                  <div style={{ flex: 1 }}>
                    <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}
                      options={[{ value: '', label: employeesQuery.isLoading ? 'Loading the team…' : 'Choose a housekeeper' }, ...housekeepers.map((h) => ({ value: h.id, label: employeeName(h) }))]} />
                  </div>
                  <Button variant="primary" icon={UserCheck} disabled={!assignee} busy={mutations.assign.isPending}
                    onClick={() => mutations.assign.mutate({ taskId: task.id, employeeId: assignee })}>
                    {inProgress ? 'Reassign' : 'Assign and start'}
                  </Button>
                </div>
              )
            ) : me ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Button variant="primary" icon={UserCheck} busy={mutations.assign.isPending} onClick={() => mutations.assign.mutate({ taskId: task.id, employeeId: me.id })}>
                  {inProgress ? 'Take it over' : 'Take it and start'}
                </Button>
                <span style={SUB}>Choosing someone else needs the employees right.</span>
              </div>
            ) : (
              <p style={{ ...SUB, margin: 0 }}>Choosing a housekeeper needs the employees right. Ask the owner.</p>
            )}
          </section>
        )}

        {inProgress && (
          <section style={{ display: 'grid', gap: 10 }}>
            <Textarea label="Note for the inspector (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            {can.inspect && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, font: '400 var(--t-sm)/1.4 var(--font)' }}>
                <Switch checked={selfInspect} onChange={setSelfInspect} /> Complete and inspect it myself
              </label>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="primary" busy={mutations.complete.isPending}
                onClick={() => mutations.complete.mutate({ taskId: task.id, notes: note.trim(), selfInspect: can.inspect && selfInspect })}>
                Mark done
              </Button>
            </div>
          </section>
        )}

        {/* Done, but the room still shows as being cleaned (a finished checklist
            completes the task without making the room ready): the way out stays
            offered, unless another open task is still cleaning that room. */}
        {task.status === 'COMPLETED' && task.room?.status === 'CLEANING' && !roomHasOpenTask && (
          <section data-testid="room-still-cleaning" style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span style={SUB}>The task is done, but the room still shows as being cleaned.</span>
            <Button variant="primary" busy={mutations.complete.isPending}
              onClick={() => mutations.complete.mutate({ taskId: task.id, notes: '', selfInspect: false })}>
              Mark done
            </Button>
          </section>
        )}

        {task.status === 'COMPLETED' && (
          can.inspect ? (
            <section style={{ display: 'grid', gap: 10 }}>
              <Input label="Inspection note (needed to fail)" placeholder="What you saw in the room" value={note} onChange={(e) => setNote(e.target.value)} />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Button variant="danger" disabled={!note.trim() || mutations.inspect.isPending}
                  onClick={() => mutations.inspect.mutate({ taskId: task.id, passed: false, notes: note.trim() })}>Fail inspection</Button>
                <Button variant="primary" busy={mutations.inspect.isPending}
                  onClick={() => mutations.inspect.mutate({ taskId: task.id, passed: true, notes: note.trim() || undefined })}>Pass inspection</Button>
              </div>
            </section>
          ) : (
            <p style={{ ...SUB, margin: 0 }}>Done, and waiting for an inspector. Inspecting needs the inspect right.</p>
          )
        )}
      </div>
    </Dialog>
  );
}

// ── A new task ───────────────────────────────────────────────────────────────

function CreateDialog({ open, onClose, canRooms, roomsQuery, templatesQuery, onCreated }) {
  const blank = { roomId: '', taskType: 'CHECKOUT_CLEAN', priority: '5', notes: '', useTemplate: true, custom: '' };
  const [form, setForm] = useState(blank);
  const [problem, setProblem] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const close = () => { setForm(blank); setProblem(null); onClose(); };

  const templates = templatesQuery.data || {};
  const rooms = roomsQuery.data || [];
  const create = useMutation({
    mutationFn: () => {
      const lines = form.useTemplate ? (templates[form.taskType] || []) : form.custom.split('\n').map((x) => x.trim()).filter(Boolean);
      return hotelOpsApi.createTask({
        roomId: form.roomId, taskType: form.taskType, priority: Number(form.priority), notes: form.notes.trim() || undefined,
        checklistItems: lines.map((task) => ({ task, done: false })),
      });
    },
    onSuccess: () => { toast.go('Task created'); setForm(blank); setProblem(null); onCreated(); },
    // The server's route for this throws before it writes anything ("businessProfileId is not defined").
    onError: (error) => setProblem(/is not defined/.test(error.message || '')
      ? 'Creating a task by hand is not available yet. It is a fault on the server, not something you did.'
      : (error.message || 'The task was not created.')),
  });

  return (
    <Dialog open={open} onClose={close} title="New housekeeping task" width={480}>
      <form onSubmit={(e) => { e.preventDefault(); if (form.roomId) create.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!canRooms ? (
          <p style={{ ...SUB, margin: 0 }}>Choosing a room needs the rooms right (View rooms). Ask the owner.</p>
        ) : roomsQuery.isError ? (
          <Failed inline title="The rooms could not be loaded just now." onRetry={() => roomsQuery.refetch()} />
        ) : (
          <Select label="Room" value={form.roomId} onChange={set('roomId')}
            options={[{ value: '', label: roomsQuery.isLoading ? 'Loading the rooms…' : 'Choose a room' }, ...rooms.map((r) => ({ value: r.id, label: `Room ${r.roomNumber} · ${roomTypeLabel(r.roomType)} · ${roomStatus(r.status).label}` }))]} />
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Select label="Task type" value={form.taskType} onChange={set('taskType')}
            options={Object.entries(TASK_TYPES).map(([value, t]) => ({ value, label: `${t.label} (${t.minutes} min)` }))} />
          <Select label="Priority" value={form.priority} onChange={set('priority')}
            options={[{ value: '1', label: '1 · Urgent' }, { value: '2', label: '2 · High' }, { value: '3', label: '3 · High' }, { value: '4', label: '4 · High' }, { value: '5', label: '5 · Normal' }]} />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, font: '400 var(--t-sm)/1.4 var(--font)' }}>
          <Switch checked={form.useTemplate} onChange={(v) => setForm((f) => ({ ...f, useTemplate: v }))} /> Use the hotel's checklist for this type
        </label>
        {form.useTemplate ? (
          templatesQuery.isError ? <Failed inline title="The checklist templates could not be loaded just now." onRetry={() => templatesQuery.refetch()} />
            : <p style={{ ...SUB, margin: 0 }}>{templatesQuery.isLoading ? 'Loading the checklist…' : `${(templates[form.taskType] || []).length} items from the hotel's template.`}</p>
        ) : (
          <Textarea label="Checklist, one item per line" value={form.custom} onChange={set('custom')} />
        )}
        <Input label="Note" placeholder="e.g. guest asked for extra pillows" value={form.notes} onChange={set('notes')} />
        {problem && <p role="alert" style={{ ...SUB, color: 'var(--stop)', margin: 0 }}>{problem}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending} disabled={!form.roomId}>Create task</Button>
        </div>
      </form>
    </Dialog>
  );
}
