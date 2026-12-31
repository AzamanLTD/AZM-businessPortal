/**
 * Housekeeping: the rooms to clean and inspect, as the server keeps them.
 *
 * Built on what the server does today:
 *   - the board is GET .../hotel/housekeeping: { board: { pending, inProgress,
 *     completed, inspected, failed } }, each task with its room (a task in
 *     progress or done also with its employee);
 *   - an assigned cleaner reviews the versioned checklist locally. Mark done
 *     submits the ordered checks together with any note. Legacy unversioned
 *     boards still save each tick and complete the clean on the last one.
 *     Older servers may leave the room off sale, so the page repeats the
 *     room step and keeps "Mark done" while it still shows as being cleaned;
 *   - assigning a housekeeper starts the task (status IN_PROGRESS);
 *   - "complete" marks it COMPLETED; an inspector then passes it (INSPECTED) or
 *     fails it, which sends it back to IN_PROGRESS with the inspector's note.
 *     Those have their own column, "Sent back", with the reason on the card;
 *   - assigning needs the employees list (employees.view), inspecting needs
 *     hotel.housekeeping.inspect; a housekeeper without the first can take a
 *     task for themselves;
 *   - only the person a task is with (`userId`, the signed-in user's id) may
 *     tick its checklist or mark it done, and only while it is IN_PROGRESS;
 *     the server answers anyone else 409 NOT_YOUR_TASK. Others see the list
 *     and who has it, and take it over or reassign it if they may. A finished
 *     task whose room was not made ready can be completed again by anyone.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckSquare, ClipboardList, Clock, Plus, RotateCcw, Sparkles, Square, UserCheck } from '@/components/icons';

import { employeeApi, hotelOpsApiFor } from '@/lib/marketplaceApi';
import { isSentBack, sentBackReason } from '@/lib/housekeepingState';
import { useAuth } from '@/lib/AuthContext';
import DutyHandovers from '@/components/DutyHandovers';
import { usePermission } from '@/hooks/usePermission';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { usePaneActive } from '@/lib/paneActive';
import { safeImageUrl } from '@/lib/safeUrl';
import { toast } from '@/lib/toast';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Progress, Select, Skel, StatCard, Switch, Tag, Textarea,
} from '@/components/instrument';
import {
  ASSIGNABLE_ROLES, STAFF_TASK_TYPES, TASK_COLUMNS, TASK_TYPES, assignable, checklistOf, columnOf, employeeName, floorLabel, isOverdue, loadFailure, minutesOpen,
  openFor, priorityOf, readBoard, readEmployees, readRooms, readTemplates, roomStatus, roomTypeLabel, taskTypeLabel, useRights, whenLabel,
} from '@/lib/hotelModel';


export default function HotelHousekeeping() {
  const auth = useAuth();
  const businessId = auth?.bizProfile?.id;
  const { allowed, resolving } = useRights();
  const { status } = usePermission();
  const can = {
    board: allowed('hotel.housekeeping.manage'),
    transfer: status === 'resolved' && !auth?.isAdminView && !auth?.isAdmin,
    inspect: allowed('hotel.housekeeping.inspect'),
    employees: allowed('employees.view'),
    rooms: allowed('hotel.rooms.view'),
  };

  // Discard task selections, assignment choices and drafts on a role change.
  const scope = JSON.stringify([businessId, auth?.user?.id, resolving, can]);
  return <HotelHousekeepingBoard key={scope} businessId={businessId} can={can} resolving={resolving} />;
}

// The same task can be sent back and completed again. Match both the room
// and the clean the inspector saw before accepting an acknowledgement.
function matchesTask(answer, task, businessId) {
  const saved = answer?.task;
  return answer?.success === true && businessId && task.id && task.room?.id &&
    saved?.businessProfileId === businessId && saved.id === task.id && saved.roomId === task.room.id;
}

const validItem = item => typeof item?.task === 'string' && item.task.trim() && typeof item.done === 'boolean';

// Null is the database value for a task without a checklist. A missing field
// or an invalid list is not permission to bypass the review.
function checklistMode(task) {
  const raw = task.checklistItems;
  if (raw === null || (Array.isArray(raw) && !raw.length)) {
    return task.checklistVersion === undefined ? 'empty' : 'invalid';
  }
  if (!Array.isArray(raw) || !raw.every(validItem)) return 'invalid';
  // Older boards also carry updatedAt but do not honour a checklistReview.
  if (task.checklistVersion === undefined) return 'legacy';
  if (task.checklistVersion !== task.updatedAt) return 'invalid';
  if (!task.roomId || task.roomId !== task.room?.id || typeof task.updatedAt !== 'string'
    || !Number.isFinite(Date.parse(task.updatedAt)) || new Date(task.updatedAt).toISOString() !== task.updatedAt) return 'invalid';
  return 'review';
}

const matchesReview = (saved, items) => Array.isArray(saved) && saved.length === items.length &&
  saved.every((entry, i) => validItem(entry) && entry.done && entry.task.trim() === items[i].task.trim());

const unclaimed = task => !task.employeeId && task.userId == null &&
  (task.status === 'PENDING' || (task.status === 'IN_PROGRESS' && task.inspectionPassed === false));

function HotelHousekeepingBoard({ businessId, can, resolving }) {
  const queryClient = useQueryClient();
  const inUse = usePaneActive();
  const hotelOpsApi = hotelOpsApiFor(businessId);
  const auth = useAuth();
  const myUserId = auth?.user?.id ?? null;
  const theOwner = Boolean(auth?.isOwner && !auth?.isAdminView);
  const currentBoard = useRef(true);
  const assigning = useRef(false);
  useEffect(() => {
    currentBoard.current = true;
    return () => { currentBoard.current = false; };
  }, []);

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


  // ── What the server holds ────────────────────────────────────────────────
  const boardQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['hotelBoard', businessId, myUserId],
    placeholderData: () => undefined,
    queryFn: async () => readBoard(await hotelOpsApi.getHousekeepingTasks()),
    enabled: can.board && !resolving,
    refetchInterval: inUse ? 30_000 : false,
  });
  const hasBoard = can.board && !resolving && !isLost(boardQuery);
  const tasks = hasBoard ? boardQuery.data || [] : [];
  useEffect(() => {
    if (!hasBoard) {
      setCreating(false);
      setSelectedId(null);
    }
  }, [hasBoard]);

  // Only people who may read the team are asked for it.
  const employeesQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['hotelEmployees', businessId, myUserId],
    placeholderData: () => undefined,
    queryFn: async () => readEmployees(await employeeApi.list({}, businessId)),
    enabled: can.employees && can.board && !resolving,
    staleTime: 60_000,
  });
  const employees = hasBoard && can.employees && !isLost(employeesQuery) ? employeesQuery.data : undefined;
  const housekeepers = assignable(employees || []);

  // Someone who can be given tasks can also take one. The team list says which
  // row is theirs; without the right to read it, their own employment does.
  const meQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['hotelMyEmployment', businessId, myUserId],
    placeholderData: () => undefined,
    queryFn: async () => (await employeeApi.me(businessId))?.employee || null,
    enabled: can.board && !resolving && !can.employees,
    staleTime: 5 * 60_000,
  });
  const me = can.employees
    ? housekeepers.find((e) => isUser(e.userId, myUserId)) || null
    : (meQuery.isSuccess && meQuery.data && ASSIGNABLE_ROLES.includes(meQuery.data.role) ? meQuery.data : null);

  const roomsQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['hotelRooms', businessId, myUserId],
    placeholderData: () => undefined,
    queryFn: async () => readRooms(await hotelOpsApi.getRooms()),
    enabled: creating && hasBoard && can.rooms,
    staleTime: 30_000,
  });
  const templatesQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['hotelTemplates', businessId, myUserId],
    placeholderData: () => undefined,
    queryFn: async () => readTemplates(await hotelOpsApi.getHousekeepingTemplates()),
    enabled: creating && hasBoard,
    staleTime: 60_000,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['hotelBoard'] });
    queryClient.invalidateQueries({ queryKey: ['hotelRooms'] });
  };
  const selected = tasks.find((t) => t.id === selectedId) || null;

  // ── Changes ──────────────────────────────────────────────────────────────
  // A refusal often means the task moved on (taken over, finished), so the board is read again.
  const complete = async (task, notes, checklistReview) => {
    const payload = checklistReview ? { checklistReview, ...(notes && { notes }) } : notes ? { notes } : undefined;
    const answer = await hotelOpsApi.completeTask(task.id, payload);
    if (!matchesTask(answer, task, businessId) || answer.task.status !== 'COMPLETED' ||
        typeof answer.task.completedAt !== 'string' || !Number.isFinite(Date.parse(answer.task.completedAt)) ||
        (checklistReview && (!matchesReview(answer.task.checklistItems, checklistReview.items)
          || !isUser(answer.task.userId, task.userId) || answer.task.employeeId !== task.employeeId)) ||
        (task.status === 'COMPLETED' && answer.task.completedAt !== task.completedAt)) {
      throw new Error('Could not confirm completion. Check the housekeeping board.');
    }
    return answer.task.completedAt;
  };
  const inspect = async ({ task, passed, notes, expectedCompletedAt = task.completedAt }) => {
    if (typeof expectedCompletedAt !== 'string' || !Number.isFinite(Date.parse(expectedCompletedAt))) {
      throw new Error('The completion time is missing. Check the housekeeping board.');
    }
    const answer = await hotelOpsApi.inspectTask(task.id, { passed, notes, expectedCompletedAt });
    if (!matchesTask(answer, task, businessId) || answer.task.completedAt !== expectedCompletedAt ||
        answer.task.inspectionPassed !== passed || answer.task.status !== (passed ? 'INSPECTED' : 'IN_PROGRESS')) {
      throw new Error('Could not confirm the inspection. Check the housekeeping board.');
    }
  };
  const assignMutation = useMutation({
    ...SEND_NOW,
    retry: false,
    mutationFn: async ({ task, employee, claim }) => {
      const uncertain = () => new Error('Could not confirm the assignment. Check the housekeeping board.');
      if (!businessId || !task.id || !task.room?.id || task.businessProfileId !== businessId) throw uncertain();
      if (claim) {
        // Unlike reassignment, /take cannot displace a colleague who
        // claimed the task after this board was read.
        const answer = await hotelOpsApi.takeTask(task.id);
        const saved = answer?.data;
        if (answer?.success !== true || saved?.id !== task.id || saved.room?.id !== task.room.id ||
            saved.mine !== true || saved.status !== 'IN_PROGRESS') throw uncertain();
      } else {
        if (!employee?.id || employee.userId == null) throw uncertain();
        const answer = await hotelOpsApi.assignTask(task.id, employee.id);
        if (!matchesTask(answer, task, businessId) || answer.task.status !== 'IN_PROGRESS' ||
            answer.task.employeeId !== employee.id || !isUser(answer.task.userId, employee.userId)) throw uncertain();
      }
    },
    onSuccess: (_answer, { claim }) => {
      if (currentBoard.current) toast.go(claim ? 'It is yours, and started' : 'Assigned, and started');
    },
    onError: error => {
      if (currentBoard.current) toast.stop(error.message || 'Could not confirm the assignment. Check the housekeeping board.');
    },
    onSettled: async () => {
      try {
        await queryClient.invalidateQueries({ queryKey: ['hotelBoard', businessId, myUserId] });
      } finally {
        assigning.current = false;
      }
    },
  });
  const assign = (task, employee) => {
    if (assigning.current || !currentBoard.current || !boardQuery.isSuccess) return;
    assigning.current = true;
    const claim = unclaimed(task) && (!employee || isUser(employee.userId, myUserId));
    assignMutation.mutate({ task, employee, claim });
  };
  const tickMutation = useMutation({
    ...SEND_NOW,
    mutationFn: async ({ task, index, done }) => {
      const answer = await hotelOpsApi.setChecklistItem(task.id, index, done);
      if (!matchesTask(answer, task, businessId) || answer.task.checklistItems?.[index]?.done !== done) {
        throw new Error('Could not confirm the checklist item. Check the housekeeping board.');
      }
      // Older servers need this idempotent room step after the last tick.
      if (answer?.task?.status !== 'COMPLETED') return { completed: false };
      try { await complete({ ...answer.task, room: task.room }); return { completed: true, freed: true }; }
      catch (error) { return { completed: true, freed: false, error }; }
    },
    onSuccess: (outcome) => {
      refresh();
      if (outcome.completed && outcome.freed) toast.go('Checklist done: marked done, waiting for an inspector');
      else if (outcome.completed) toast.stop('The checklist is done, but the room was not made ready', { description: outcome.error?.message || 'Use "Mark done" to try again.' });
    },
    onError: (error) => { toast.stop(error.message || 'The checklist item was not saved.'); refresh(); },
  });
  const completeMutation = useMutation({
    ...SEND_NOW,
    retry: false,
    mutationFn: async ({ task, notes, selfInspect, checklistReview }) => {
      const board = queryClient.getQueryState(['hotelBoard', businessId, myUserId]);
      const current = board?.data?.find(t => t.id === task.id);
      if (!currentBoard.current || board?.status !== 'success' || current !== task ||
          task.businessProfileId !== businessId || !task.room?.id || task.roomId !== task.room.id) {
        throw new Error('Refresh the board and check this room again.');
      }
      if (task.status !== 'COMPLETED') {
        const mode = checklistMode(task);
        if (task.status !== 'IN_PROGRESS' || !isUser(task.userId, myUserId) || mode === 'invalid'
          || (mode === 'legacy' && !task.checklistItems.every(i => i.done))
          || (mode === 'review' && (!checklistReview || checklistReview.version !== task.checklistVersion
            || checklistReview.roomId !== task.roomId || !matchesReview(checklistReview.items, task.checklistItems)))) {
          throw new Error('Review every item on the current checklist first.');
        }
      }
      const expectedCompletedAt = await complete(task, notes, checklistReview);
      if (!selfInspect || !currentBoard.current) return { inspected: null };
      try { await inspect({ task, passed: true, notes: 'Self-inspected', expectedCompletedAt }); return { inspected: true }; }
      catch (error) { return { inspected: false, error }; }
    },
    onSuccess: async (outcome) => {
      await queryClient.invalidateQueries({ queryKey: ['hotelBoard'] });
      queryClient.invalidateQueries({ queryKey: ['hotelRooms'] });
      if (!currentBoard.current) return;
      if (outcome.inspected === false) toast.stop('Marked done, but the inspection could not be confirmed', { description: outcome.error?.message || 'Check the housekeeping board.' });
      else toast.go(outcome.inspected ? 'Done and inspected' : 'Marked done, waiting for an inspector');
    },
    onError: async (error) => {
      if (currentBoard.current) toast.stop(error.message || 'The task was not marked done.');
      await queryClient.invalidateQueries({ queryKey: ['hotelBoard'] });
      queryClient.invalidateQueries({ queryKey: ['hotelRooms'] });
    },
  });
  const inspectMutation = useMutation({
    ...SEND_NOW,
    mutationFn: inspect,
    onSuccess: (_a, { passed }) => { toast.go(passed ? 'Passed inspection' : 'Failed, and sent back to housekeeping'); refresh(); },
    onError: (error) => { toast.stop(error.message || 'The inspection was not recorded.'); refresh(); },
  });

  if (resolving) {
    return (
      <div>
        <PageHead title="Housekeeping" lede="Rooms to clean and inspect." />
        <div className="i-stack"><Skel className="h-24" /><Skel className="h-72" /></div>
      </div>
    );
  }

  const failure = isLost(boardQuery) ? loadFailure(boardQuery.error, { what: 'the housekeeping board', right: 'the housekeeping right (Manage housekeeping)' }) : null;
  const loading = can.board && boardQuery.isLoading;
  const failedFigures = Boolean(failure) || !can.board;

  // ── Filters ──────────────────────────────────────────────────────────────
  const floors = [...new Set(tasks.map((t) => t.room?.floor ?? null))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  const staff = employees
    ? housekeepers.map((e) => ({ value: e.id, label: employeeName(e) }))
    : [...new Map(tasks.filter((t) => t.employee).map((t) => [t.employee.id, { value: t.employee.id, label: employeeName(t.employee) }])).values()];
  const shown = tasks.filter((t) => (
    (floorFilter === '' || String(t.room?.floor ?? 'none') === floorFilter)
    && (!typeFilter || t.taskType === typeFilter)
    && (!assigneeFilter || t.employeeId === assigneeFilter)
  ));
  const filtering = floorFilter !== '' || typeFilter || assigneeFilter;
  const count = (column) => tasks.filter((t) => columnOf(t) === column).length;

  return (
    <div data-testid="housekeeping">
      <PageHead
        title="Housekeeping"
        lede="Rooms to clean and inspect, who has them, and how long they have been open."
        actions={hasBoard && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="new-task">Add a task</Button>}
      />

      <div className="i-stack">

        {can.board && (
        <div className="i-stat-row">
          <StatCard label="Sent back" icon={RotateCcw} tone={count('FAILED') > 0 ? 'stop' : undefined} value={count('FAILED')} hint="failed inspection, to clean again" loading={loading} failed={failedFigures} />
          <StatCard label="To do" icon={Sparkles} value={count('PENDING')} loading={loading} failed={failedFigures} />
          <StatCard label="In progress" icon={Clock} value={count('IN_PROGRESS')} loading={loading} failed={failedFigures} />
          <StatCard label="Done, to inspect" icon={ClipboardList} tone={count('COMPLETED') > 0 ? 'hold' : undefined} value={count('COMPLETED')} loading={loading} failed={failedFigures} />
          <StatCard label="Overdue" icon={AlertTriangle} tone={tasks.some((t) => isOverdue(t, now)) ? 'stop' : undefined} value={tasks.filter((t) => isOverdue(t, now)).length} hint="past their target time" loading={loading} failed={failedFigures} />
        </div>
        )}

        {can.board && <OutOfDate query={boardQuery} subject="The housekeeping board" />}

        {can.board && can.transfer && inUse && boardQuery.isSuccess && (
          <DutyHandovers businessId={businessId} kind="ROOM" onChanged={refresh} />
        )}

        {can.board && !failure && (
          <div className="i-toolbar">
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
            {filtering && <Button variant="ghost" icon={RotateCcw} onClick={() => { setFloorFilter(''); setTypeFilter(''); setAssigneeFilter(''); }}>Reset filters</Button>}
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
            <div className="hk-board" data-parts="off" data-none={shown.length === 0 || undefined}>
              {TASK_COLUMNS.map((column) => {
                const inColumn = shown.filter((t) => columnOf(t) === column.key);
                return (
                  <Card key={column.key} data-testid={`column-${column.key}`} data-empty={inColumn.length === 0 || undefined} style={{ background: 'var(--surface-sunk)' }}>
                    <CardHead>
                      <span>{column.label}</span>
                      <span className="i-count" style={{ background: 'var(--surface)' }}>{inColumn.length}</span>
                    </CardHead>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, minHeight: 120 }}>
                      {inColumn.length === 0 && <p className="i-small" style={{ textAlign: 'center', margin: '18px 0' }}>{filtering ? 'None match the filters.' : 'Nothing here.'}</p>}
                      {inColumn.map((task) => <TaskCard myUserId={myUserId} key={task.id} task={task} now={now} employees={employees} onOpen={() => setSelectedId(task.id)} />)}
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <TaskDialog
        task={selected} now={now} onClose={() => setSelectedId(null)}
        roomHasOpenTask={Boolean(selected && tasks.some((t) => t.id !== selected.id && t.roomId === selected.roomId && (t.status === 'PENDING' || t.status === 'IN_PROGRESS')))}
        can={can} housekeepers={housekeepers} employeesQuery={employeesQuery} me={me} theOwner={theOwner} myUserId={myUserId} employees={employees}
        mutations={{ assign: { start: assign, busy: assignMutation.isPending, stale: !boardQuery.isSuccess }, tick: tickMutation, complete: completeMutation, inspect: inspectMutation }}
      />
      <CreateDialog
        open={creating && hasBoard} onClose={() => setCreating(false)} canRooms={can.rooms}
        roomsQuery={roomsQuery} templatesQuery={templatesQuery} onCreated={() => { setCreating(false); refresh(); }}
      />
    </div>
  );
}

// ── A task on the board ──────────────────────────────────────────────────────

const isUser = (id, myUserId) => id != null && myUserId != null && String(id) === String(myUserId);

function assigneeName(task, employees, myUserId) {
  if (task.employee) return employeeName(task.employee);
  const known = employees?.find((e) => e.id === task.employeeId);
  if (known) return employeeName(known);
  // The owner is not on the staff list: a task they took carries only their user id.
  if (!task.employeeId && isUser(task.userId, myUserId)) return 'You';
  return task.employeeId || task.userId != null ? 'Assigned' : null;
}

function TaskCard({ task, now, employees, myUserId, onOpen }) {
  const items = checklistOf(task);
  const done = isSentBack(task) && checklistMode(task) === 'review' ? 0 : items.filter((i) => i.done).length;
  const priority = priorityOf(task.priority);
  const overdue = isOverdue(task, now);
  const open = minutesOpen(task, now);
  const who = assigneeName(task, employees, myUserId);
  const sentBack = isSentBack(task);
  return (
    <button
      type="button" onClick={onOpen} data-testid="task-card" className="i-card"
      style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 10, padding: 14, borderRadius: 'var(--r4)', width: '100%' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <div>
          <div className="i-h3">Room {task.room?.roomNumber ?? '—'}</div>
          <div className="i-small">{floorLabel(task.room?.floor)}</div>
        </div>
        <Tag tone={priority.tone} mark={priority.mark}>{priority.label}</Tag>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Tag tone="neutral">{taskTypeLabel(task.taskType)}</Tag>
        {sentBack && <Tag tone="stop">Sent back</Tag>}
        {overdue && <Tag tone="stop">Overdue</Tag>}
      </div>
      {sentBack && (
        <div
          className="i-small" data-testid="sent-back-reason"
          style={{ color: 'var(--text)', overflowWrap: 'anywhere', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 3, overflow: 'hidden' }}
        >
          {sentBackReason(task) || 'No reason was written.'}
        </div>
      )}
      {items.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          <div className="i-small" style={{ display: 'flex', justifyContent: 'space-between' }}><span>Checklist</span><span className="i-num">{done}/{items.length}</span></div>
          <Progress value={done} max={items.length} tone={done === items.length ? 'go' : 'accent'} />
        </div>
      )}
      <div className="i-small" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <span>{who || 'Not assigned'}</span>
        {(task.status === 'PENDING' || task.status === 'IN_PROGRESS') && open != null && <span>{task.status === 'PENDING' ? 'Waiting' : 'Open'} {openFor(open)}</span>}
      </div>
    </button>
  );
}

// ── One task ─────────────────────────────────────────────────────────────────

function TaskDialog({ task, now, onClose, can, housekeepers, employeesQuery, me, theOwner, myUserId, employees, mutations, roomHasOpenTask }) {
  const [assignee, setAssignee] = useState('');
  const [note, setNote] = useState('');
  const [selfInspect, setSelfInspect] = useState(false);
  const [draft, setDraft] = useState(null);
  const revision = task && JSON.stringify([task.id, task.roomId, task.room?.id, task.employeeId,
    task.userId, task.status, task.updatedAt, task.checklistVersion, task.inspectionPassed, task.checklistItems]);
  useEffect(() => {
    if (draft && draft.revision !== revision) {
      setDraft(null);
      setSelfInspect(false);
      if (task?.status === 'IN_PROGRESS') toast.stop('The task changed. Review the current checklist again.');
    }
  }, [draft, revision, task?.status]);
  useEffect(() => { setAssignee(''); setNote(''); setSelfInspect(false); }, [task?.id, task?.completedAt, task?.employeeId, task?.userId, task?.status]);

  if (!task) return <Dialog open={false} onClose={onClose} />;
  const mode = checklistMode(task);
  // Ticks from the failed clean cannot sign off the rework.
  const saved = mode === 'review' && isSentBack(task)
    ? checklistOf(task).map(item => ({ ...item, done: false })) : checklistOf(task);
  const items = draft?.revision === revision ? draft.items : saved;
  const blocked = mutations.assign.stale || mutations.assign.busy || mutations.tick.isPending || mutations.complete.isPending;
  const ready = !blocked && mode !== 'invalid' && items.every(i => i.done);
  const tick = index => {
    if (blocked || mode === 'invalid') return;
    if (mode === 'review') {
      const next = items.map((item, i) => i === index ? { ...item, done: !item.done } : item);
      setDraft({ revision, items: next });
    } else mutations.tick.mutate({ task, index, done: !items[index].done });
  };
  const finish = () => {
    if (!ready) return;
    const checklistReview = mode === 'review' ? {
      version: task.checklistVersion, roomId: task.roomId,
      items: items.map(item => ({ task: item.task.trim(), done: item.done })),
    } : undefined;
    mutations.complete.mutate({ task, notes: note.trim(), selfInspect: can.inspect && selfInspect, checklistReview });
  };
  const inProgress = task.status === 'IN_PROGRESS';
  const mine = isUser(task.userId, myUserId);
  const working = inProgress && mine;
  const canAssign = task.status === 'PENDING' || task.status === 'FAILED' || inProgress;
  const type = TASK_TYPES[task.taskType];
  const priority = priorityOf(task.priority);
  const room = task.room ? roomStatus(task.room.status) : null;
  const who = assigneeName(task, employees, myUserId);
  const sentBack = isSentBack(task);
  const holder = task.employee || employees?.some((e) => e.id === task.employeeId) ? who : null;
  // The owner of a small hotel cleans too, with nobody on the staff list.
  const chosen = housekeepers.find(e => e.id === assignee);
  const takeButton = !me && theOwner && unclaimed(task) ? (
    <Button icon={UserCheck} disabled={blocked} busy={mutations.assign.busy} onClick={() => mutations.assign.start(task, null)}>I will do it</Button>
  ) : me && !working && (
    <Button variant={can.employees ? undefined : 'primary'} icon={UserCheck} disabled={blocked} busy={mutations.assign.busy}
      onClick={() => mutations.assign.start(task, { id: me.id, userId: myUserId })}>
      {inProgress && !unclaimed(task) ? 'Take it over' : 'Take it and start'}
    </Button>
  );

  return (
    <Dialog open onClose={onClose} title={`Room ${task.room?.roomNumber ?? ''} · ${taskTypeLabel(task.taskType)}`} width={600}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} data-testid="task-dialog">
        <dl className="i-kv">
          <dt>Priority</dt><dd><Tag tone={priority.tone} mark={priority.mark}>{priority.label}</Tag></dd>
          <dt>Room now</dt><dd>{room ? <Tag tone={room.tone} mark={room.mark}>{room.label}</Tag> : '—'}</dd>
          <dt>Target</dt><dd className="i-num">{type ? `${type.minutes} min` : '—'}</dd>
          <dt>Housekeeper</dt><dd>{who || 'Not assigned'}</dd>
        </dl>

        {sentBack && (
          <div role="status" className="i-banner i-banner--stop">
            <AlertTriangle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">Sent back after an inspection{sentBackReason(task) ? `: ${sentBackReason(task)}` : '. No reason was written.'}</div>
          </div>
        )}

        {inProgress && !mine && (
          <p className="i-text" data-testid="not-your-task">
            {task.userId == null && !task.employeeId ? 'Nobody has this task yet. ' : `${holder || 'Someone else'} has this task. `}
            Only the person it is assigned to can tick the checklist and mark it done.{' '}
            {me ? 'If you are doing the work now, take it over below.'
              : can.employees ? 'To change who does it, reassign it below.'
                : 'To change who does it, ask someone who can assign tasks.'}
          </p>
        )}

        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span className="i-h3">Checklist</span>
            <span className="i-small">{items.filter((i) => i.done).length} of {items.length} done</span>
          </div>
          {working && mode === 'review' && <p className="i-small" role="status">
            {sentBack ? 'Check every item again' : 'Check every item'}, then select Mark done to save. Closing this task discards unsaved checks.
          </p>}
          {working && mode === 'legacy' && <p className="i-small">The last check finishes the task immediately.</p>}
          {mode === 'invalid' && working ? (
            <p className="i-small" role="alert">This checklist could not be verified. Refresh the board before finishing.</p>
          ) : items.length === 0 ? (
            <p className="i-small">This task has no checklist.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 2, maxHeight: 220, overflowY: 'auto' }}>
              {items.map((item, index) => {
                const row = { display: 'flex', gap: 10, alignItems: 'flex-start', width: '100%', textAlign: 'left', padding: '7px 4px', color: item.done ? 'var(--text-3)' : 'var(--text)', textDecoration: item.done ? 'line-through' : 'none', font: '400 14px/1.45 var(--font)' };
                const content = (
                  <>
                    {item.done ? <CheckSquare size={16} strokeWidth={1.75} style={{ color: 'var(--accent-ink)', flex: 'none', marginTop: 2 }} /> : <Square size={16} strokeWidth={1.75} style={{ color: 'var(--text-3)', flex: 'none', marginTop: 2 }} />}
                    <span>{item.task || `Item ${index + 1}`}</span>
                  </>
                );
                return (
                  <li key={`${index}-${item.task}`}>
                    {working ? (
                      <button
                        type="button" aria-pressed={item.done} disabled={blocked}
                        onClick={() => tick(index)}
                        style={{ ...row, minHeight: 48, background: 'none', border: 0, cursor: 'pointer' }}
                      >
                        {content}
                      </button>
                    ) : <div style={row}>{content}{item.done && <span className="sr-only">(done)</span>}</div>}
                  </li>
                );
              })}
            </ul>
          )}
          {!inProgress && items.length > 0 && task.status === 'PENDING' && <p className="i-small" style={{ marginTop: 8 }}>The list can be ticked off once somebody has started.</p>}
        </section>

        {(task.beforePhotoUrl || task.afterPhotoUrl) && (
          <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {[['Before', task.beforePhotoUrl], ['After', task.afterPhotoUrl]].map(([label, url]) => (
              <div key={label}>
                <div className="i-caption" style={{ marginBottom: 6 }}>{label}</div>
                {safeImageUrl(url) ? <img src={safeImageUrl(url)} alt={`${label} cleaning`} style={{ width: '100%', height: 110, objectFit: 'cover', borderRadius: 'var(--r4)', border: '1px solid var(--line)' }} /> : <p className="i-small">No photo.</p>}
              </div>
            ))}
          </section>
        )}

        {task.description && (
          <div><div className="i-caption">Note</div><p className="i-text" style={{ marginTop: 4 }}>{task.description}</p></div>
        )}
        {task.status === 'INSPECTED' && (
          <div>
            <div className="i-caption">Inspection</div>
            <p className="i-text" style={{ marginTop: 4 }}>
              Passed{task.inspectedAt ? ` · ${whenLabel(task.inspectedAt)}` : ''}{task.inspectionNote ? ` · ${task.inspectionNote}` : ''}
            </p>
          </div>
        )}

        {canAssign && (can.employees || !working) && (
          <section style={{ display: 'grid', gap: 8 }}>
            <span className="i-h3">{inProgress ? 'Reassign' : 'Assign and start'}</span>
            {can.employees ? (
              employeesQuery.isError ? (
                <Failed inline title="The team could not be loaded just now." onRetry={() => employeesQuery.refetch()} />
              ) : employeesQuery.isSuccess && housekeepers.length === 0 ? (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  {takeButton}
                  <span className="i-small">Nobody on your team can be given a task yet. Add a housekeeper under Employees.</span>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                  <div style={{ flex: 1 }}>
                    <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}
                      options={[{ value: '', label: employeesQuery.isLoading ? 'Loading the team…' : 'Choose a housekeeper' }, ...housekeepers.map((h) => ({ value: h.id, label: employeeName(h) }))]} />
                  </div>
                  <Button variant="primary" icon={UserCheck} disabled={!chosen || blocked} busy={mutations.assign.busy}
                    onClick={() => mutations.assign.start(task, chosen)}>
                    {inProgress ? 'Reassign' : 'Assign and start'}
                  </Button>
                  {takeButton}
                </div>
              )
            ) : me ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {takeButton}
                <span className="i-small">Choosing someone else needs the employees right.</span>
              </div>
            ) : (
              <p className="i-small">Choosing a housekeeper needs the employees right. Ask the owner.</p>
            )}
          </section>
        )}

        {working && (
          <section style={{ display: 'grid', gap: 10 }}>
            <Textarea label="Note for the inspector (optional)" disabled={mutations.complete.isPending} value={note} onChange={(e) => setNote(e.target.value)} />
            {can.inspect && (
              <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--text)' }}>
                <Switch disabled={blocked} checked={selfInspect} onChange={setSelfInspect} /> Complete and inspect it myself
              </label>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="primary" busy={mutations.complete.isPending} disabled={!ready}
                onClick={finish}>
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
            <span className="i-small">The task is done, but the room still shows as being cleaned.</span>
            <Button busy={mutations.complete.isPending}
              onClick={() => mutations.complete.mutate({ task, notes: '', selfInspect: false })}>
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
                  onClick={() => mutations.inspect.mutate({ task, passed: false, notes: note.trim() })}>Fail inspection</Button>
                <Button variant="primary" busy={mutations.inspect.isPending}
                  onClick={() => mutations.inspect.mutate({ task, passed: true, notes: note.trim() || undefined })}>Pass inspection</Button>
              </div>
            </section>
          ) : (
            <p className="i-small">Done, and waiting for an inspector. Inspecting needs the inspect right.</p>
          )
        )}
      </div>
    </Dialog>
  );
}

// ── A new task ───────────────────────────────────────────────────────────────

function CreateDialog({ open, onClose, canRooms, roomsQuery, templatesQuery, onCreated }) {
  const hotelOpsApi = hotelOpsApiFor(useAuth()?.bizProfile?.id);
  const blank = { roomId: '', taskType: 'CHECKOUT_CLEAN', priority: '5', notes: '', useTemplate: true, custom: '' };
  const [form, setForm] = useState(blank);
  const [problem, setProblem] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const close = () => { setForm(blank); setProblem(null); onClose(); };

  const templates = templatesQuery.data || {};
  const rooms = roomsQuery.data || [];
  const create = useMutation({
    ...SEND_NOW,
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
      ? 'Creating a task by hand is not available yet. It is a fault on our side, not something you did.'
      : (error.message || 'The task was not created.')),
  });

  return (
    <Dialog open={open} onClose={close} title="New housekeeping task" width={480}>
      <form onSubmit={(e) => { e.preventDefault(); if (form.roomId) create.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!canRooms ? (
          <p className="i-small">Choosing a room needs the rooms right (View rooms). Ask the owner.</p>
        ) : roomsQuery.isError ? (
          <Failed inline title="The rooms could not be loaded just now." onRetry={() => roomsQuery.refetch()} />
        ) : (
          <Select label="Room" value={form.roomId} onChange={set('roomId')}
            options={[{ value: '', label: roomsQuery.isLoading ? 'Loading the rooms…' : 'Choose a room' }, ...rooms.map((r) => ({ value: r.id, label: `Room ${r.roomNumber} · ${roomTypeLabel(r.roomType)} · ${roomStatus(r.status).label}` }))]} />
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Select label="Task type" value={form.taskType} onChange={set('taskType')}
            options={Object.entries(STAFF_TASK_TYPES).map(([value, t]) => ({ value, label: `${t.label} (${t.minutes} min)` }))} />
          <Select label="Priority" value={form.priority} onChange={set('priority')}
            options={[{ value: '1', label: '1 · Urgent' }, { value: '2', label: '2 · High' }, { value: '3', label: '3 · High' }, { value: '4', label: '4 · High' }, { value: '5', label: '5 · Normal' }]} />
        </div>
        <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--text)' }}>
          <Switch checked={form.useTemplate} onChange={(v) => setForm((f) => ({ ...f, useTemplate: v }))} /> Use the hotel's checklist for this type
        </label>
        {form.useTemplate ? (
          templatesQuery.isError ? <Failed inline title="The checklist templates could not be loaded just now." onRetry={() => templatesQuery.refetch()} />
            : <p className="i-small">{templatesQuery.isLoading ? 'Loading the checklist…' : `${(templates[form.taskType] || []).length} items from the hotel's template.`}</p>
        ) : (
          <Textarea label="Checklist, one item per line" value={form.custom} onChange={set('custom')} />
        )}
        <Input label="Note" placeholder="e.g. guest asked for extra pillows" value={form.notes} onChange={set('notes')} />
        {problem && <p role="alert" className="i-small" style={{ color: 'var(--stop)' }}>{problem}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending} disabled={!form.roomId}>Create task</Button>
        </div>
      </form>
    </Dialog>
  );
}
