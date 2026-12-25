/**
 * Reservations: who is booked, what is waiting for an answer, and the days
 * ahead.
 *
 * Built on what the server really sends:
 *   - GET /api/reservations/business/:bizId answers `{ reservations, hasMore,
 *     nextCursor }`, OLDEST start first, at most 50 a page, and reads only
 *     `status`, `limit` and `cursor`. So the page walks the cursor (up to a
 *     bound) and filters by branch, search and dates on what it loaded, and
 *     says so when part of the list is not loaded.
 *   - A row has `reservationRef`, `customer { username, phoneNumber }` (or, for
 *     a guest without an account, `guest { name, phone }`), `startDatetime` /
 *     `endDatetime`, `partySize`, `amountGhs` (an older one only `amountUsdc`),
 *     `status` (ReservationStatus) and, when a new time is on the table,
 *     `proposedStartDatetime` / `proposedEndDatetime` / `counterProposeMessage`.
 *   - A hotel's row also says its `kind`: NIGHT, kept by its dates, or DAY, by
 *     its hours (`from`, `until`). Any other business sends null.
 *   - A new time is offered by the business and answered by the guest: the
 *     business can only take its offer back.
 *   - The business cancels with PATCH .../decline; .../cancel is the guest's.
 *   - Who may do what (the server's keys): read = reservations.view,
 *     reservations.manage, hotel.front_desk.manage or hotel.guests.view;
 *     confirm, check in/out, no-show, decline, offer a new time and take it
 *     back = reservations.manage or hotel.front_desk.manage;
 *     opening hours and the overbooking setting's value = reservations.view;
 *     changing overbooking = settings.manage.
 *
 * Two server faults sit under this page and are shown as "not available yet",
 * never as an empty or a switched-off state: the booking dashboard (the only
 * place the overbooking setting is read) is a 400 for everyone, and the
 * opening-hours preview reports every day closed.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Clock, Info, RefreshCw, Search, UserX, Users, CheckCircle2,
} from '@/components/icons';

import { toast } from '@/lib/toast';
import { describeNoShowOutcome } from '@/lib/mutationOutcome';
import { locations } from '@/lib/api';
import { reservations, bookingOpsApi } from '@/lib/marketplaceApi';
import { fmtCount, fmtUsdcAsCedi, toNumber } from '@/lib/commerceMoney';
import { formatDateTime } from '@/lib/utils';
import { fmtGhs } from '@/lib/cedi';
import { addDays, dayLabel as dateLabel, guestOf, hoursLine, isDayStay, nightsOf, stayLine } from '@/lib/hotelModel';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import {
  Avatar, Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tabs, Tag, Textarea, Well,
} from '@/components/instrument';
import { PaymentChip, usePaymentsOf } from '@/components/payments/PaymentLink';
import QueryFailed from '@/components/commerce/QueryFailed';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { useCediRate } from '@/lib/CediRate';

// The server's keys (reservationController.js, businessRoutes.js, businessOSRoutes.js).
const READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
const WORK = ['reservations.manage', 'hotel.front_desk.manage'];
const BRANCH_READ = ['locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage'];

const PAGE_SIZE = 50;   // the most the server gives at a time
const MAX_PAGES = 12;   // so at most 600 reservations are loaded

const LEDE = 'Who is booked, what is waiting for your answer, and the days ahead.';

// ReservationStatus (schema.prisma): every value, with the tone it carries.
const STATUS = {
  PENDING: { label: 'Pending', tone: 'hold' },
  CONFIRMED: { label: 'Confirmed', tone: 'cool' },
  CHECKED_IN: { label: 'Checked in', tone: 'go' },
  CHECKED_OUT: { label: 'Checked out', tone: 'neutral' },
  COMPLETED: { label: 'Completed', tone: 'go' },
  CANCELLED_CUSTOMER: { label: 'Cancelled by guest', tone: 'stop' },
  CANCELLED_BUSINESS: { label: 'Cancelled by business', tone: 'stop' },
  NO_SHOW: { label: 'No-show', tone: 'stop' },
};
const statusOf = (status) => STATUS[status] || { label: status ? String(status) : 'Unknown status', tone: 'neutral' };
const STATUS_OPTIONS = [
  { value: 'all', label: 'Every status' },
  ...Object.entries(STATUS).map(([value, meta]) => ({ value, label: meta.label })),
];

// A booking on the calendar takes the colour of its status, flat; its title says the status in words.
const CHIP = {
  go: { bg: 'var(--go-bg)', fg: 'var(--go)', edge: 'var(--go-edge)' },
  hold: { bg: 'var(--hold-bg)', fg: 'var(--hold)', edge: 'var(--hold-edge)' },
  stop: { bg: 'var(--stop-bg)', fg: 'var(--stop)', edge: 'var(--stop-edge)' },
  cool: { bg: 'var(--cool-bg)', fg: 'var(--cool)', edge: 'var(--cool-edge)' },
  neutral: { bg: 'var(--surface-sunk)', fg: 'var(--text-2)', edge: 'var(--line)' },
};

/** A code or an ID (a booking reference): the one place for the monospace face. */
const Code = ({ children }) => <span className="i-code" style={{ color: 'var(--text-2)' }}>{children}</span>;

// ── Small helpers ───────────────────────────────────────────────────────────

/** Every reservation (status as asked), walking the cursor up to a bound. */
async function everyReservation(status) {
  const found = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await reservations.list({
      limit: PAGE_SIZE, ...(status ? { status } : {}), ...(cursor ? { cursor } : {}),
    });
    found.push(...(answer?.reservations || []));
    if (!answer?.hasMore || !answer?.nextCursor) return { rows: found, partial: false };
    cursor = answer.nextCursor;
  }
  return { rows: found, partial: true };
}

const stamp = (value) => {
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t;
};
const pad = (n) => String(n).padStart(2, '0');
/** A date-time-local input's value, in the person's own time zone. */
const toLocalInput = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** How long it runs, said after the start: "until 21:30" or "until 4 Dec 2026, 12:00". */
const untilText = (start, end) => {
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(e.getTime())) return null;
  return s.toDateString() === e.toDateString() ? `until ${clock(end)}` : `until ${formatDateTime(end)}`;
};
/** noShowPenaltyPct is a fraction (Decimal(5,4)): 0.25 is 25%. */
const percentOf = (fraction) => `${Number((fraction * 100).toFixed(2))}%`;

/** Upcoming and under way first (soonest first), then the past (latest first). */
function orderForReading(rows, now) {
  const ended = (r) => !((stamp(r.endDatetime) ?? -Infinity) >= now);
  const start = (r) => stamp(r.startDatetime) ?? 0;
  return [
    ...rows.filter((r) => !ended(r)).sort((a, b) => start(a) - start(b)),
    ...rows.filter(ended).sort((a, b) => start(b) - start(a)),
  ];
}

/** A hotel's stay: nights are kept by their dates, a day by its hours. */
const isStay = (r) => r.kind === 'NIGHT' || r.kind === 'DAY';
const nameOf = (r) => guestOf(r) || 'Unknown guest';
const phoneOf = (r) => r.customer?.phoneNumber || r.guest?.phone || r.guestPhone || null;
/** What it costs, from the server's own cedis; a booking from before them is kept in USDC and shown in cedis. */
const priceOf = (r, rate) => (r.amountGhs != null ? fmtGhs(r.amountGhs) : fmtUsdcAsCedi(r.amountUsdc, rate));
const dateOf = (iso) => new Date(iso).toISOString().slice(0, 10);
/** The new time on the table, in the booking's own terms. */
const offeredText = (r) => {
  if (!isStay(r) || !r.proposedEndDatetime) return formatDateTime(r.proposedStartDatetime);
  return stayLine({ kind: r.kind, startDatetime: r.proposedStartDatetime, endDatetime: r.proposedEndDatetime });
};

const hasProposal = (r) => Boolean(r.proposedStartDatetime);
const isPaidIn = (r) => Boolean(r.escrowId);

// ── The page ────────────────────────────────────────────────────────────────

export default function Reservations() {
  const qc = useQueryClient();
  const auth = useAuth();
  const isAdminView = Boolean(auth?.isAdminView);
  const { hasPermission, status: rightsStatus } = usePermission();
  // 'unresolved' is still finding out; 'unavailable' is unknown, so the server decides.
  const resolving = rightsStatus === 'unresolved';
  const allow = (keys) => rightsStatus === 'unavailable' || hasPermission(keys);
  const can = {
    read: allow(READ),
    work: allow(WORK),
    negotiate: allow(WORK),
    // the check-in page answers the owner and reservations.manage
    byQr: allow('reservations.manage'),
    peek: allow('reservations.view'),
    branches: allow(BRANCH_READ),
    settings: allow('settings.manage'),
  };
  const live = !isAdminView && !resolving;

  const [view, setView] = useState('list');
  const [statusFilter, setStatusFilter] = useState('all');
  const [branchId, setBranchId] = useState('all');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [month, setMonth] = useState(() => new Date());
  const [showSlots, setShowSlots] = useState(false);

  const [cancelling, setCancelling] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [moving, setMoving] = useState(null);
  const [moveTo, setMoveTo] = useState('');
  const [moveUntil, setMoveUntil] = useState('');   // a hotel's nights: the new check-out date
  const [moveNote, setMoveNote] = useState('');
  const [noShowing, setNoShowing] = useState(null);
  const [overbookingSet, setOverbookingSet] = useState(null);

  // ── What the server holds ─────────────────────────────────────────────────
  const statsQuery = useQuery({
    queryKey: ['reservation-stats'],
    queryFn: () => reservations.stats(),
    enabled: live && can.read,
  });
  const listQuery = useQuery({
    queryKey: ['reservations', 'list', statusFilter],
    queryFn: () => everyReservation(statusFilter === 'all' ? undefined : statusFilter),
    enabled: live && can.read,
  });
  const branchesQuery = useQuery({
    queryKey: ['reservations', 'branches'],
    queryFn: () => locations.list(),
    enabled: live && can.read && can.branches,
  });
  // The only place the overbooking setting is read. It is a 400 on the server today.
  const dashboardQuery = useQuery({
    queryKey: ['reservations', 'dashboard'],
    queryFn: () => bookingOpsApi.bookingDashboard(),
    enabled: live && can.peek,
    retry: false,
  });
  const slotsQuery = useQuery({
    queryKey: ['reservations', 'slots', 7],
    queryFn: () => bookingOpsApi.slotsPreview({ days: 7 }),
    enabled: live && can.peek && showSlots,
  });

  const stats = statsQuery.data?.stats;
  const branches = branchesQuery.data?.locations || [];
  const branchName = (id) => branches.find((b) => b.id === id)?.label;
  const everything = listQuery.data?.rows || [];
  const partial = Boolean(listQuery.data?.partial);

  const dashboardSays = dashboardQuery.data?.overbookingAllowed;
  const overbooking = typeof dashboardSays === 'boolean' ? dashboardSays : overbookingSet;

  // ── Changes ───────────────────────────────────────────────────────────────
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['reservations'] });
    qc.invalidateQueries({ queryKey: ['reservation-stats'] });
  };
  const failed = (fallback) => (error) => toast.stop(error?.message || fallback);

  const confirmM = useMutation({
    mutationFn: ({ id }) => reservations.confirm(id),
    onSuccess: () => { toast.go('Reservation confirmed'); refresh(); },
    onError: failed('The reservation was not confirmed.'),
  });
  const checkInM = useMutation({
    mutationFn: ({ id }) => reservations.checkIn(id),
    onSuccess: () => { toast.go('Guest checked in'); refresh(); },
    onError: failed('The guest was not checked in.'),
  });
  const checkOutM = useMutation({
    mutationFn: ({ id }) => reservations.checkOut(id),
    onSuccess: () => { toast.go('Guest checked out'); refresh(); },
    onError: failed('The guest was not checked out.'),
  });
  const noShowM = useMutation({
    mutationFn: ({ id }) => reservations.markNoShow(id),
    onSuccess: (data) => {
      // The server decides whether a penalty applied; say what it recorded.
      const outcome = describeNoShowOutcome(data);
      toast.go(outcome.message, { description: outcome.description });
      setNoShowing(null);
      refresh();
    },
    onError: failed('The reservation was not marked as a no-show.'),
  });
  const cancelM = useMutation({
    // The business's own route; `reservations.cancel` is the guest's.
    mutationFn: ({ id, reason }) => reservations.decline(id, reason),
    onSuccess: () => {
      toast.go('Booking cancelled');
      setCancelling(null); setCancelReason('');
      refresh();
    },
    onError: failed('The booking was not cancelled.'),
  });
  const proposeM = useMutation({
    mutationFn: ({ id, data }) => bookingOpsApi.proposeReschedule(id, data),
    onSuccess: () => {
      toast.go('New time proposed to the guest');
      closeMove();
      refresh();
    },
    onError: failed('The new time was not proposed.'),
  });
  const takeBackM = useMutation({
    mutationFn: ({ id }) => bookingOpsApi.respondReschedule(id, false),
    onSuccess: () => { toast.go('Your offer is taken back'); refresh(); },
    onError: failed('The offer was not taken back.'),
  });
  const overbookingM = useMutation({
    mutationFn: ({ allowed }) => bookingOpsApi.setOverbooking(allowed),
    onSuccess: (data, { allowed }) => {
      const now = typeof data?.allowOverbooking === 'boolean' ? data.allowOverbooking : allowed;
      setOverbookingSet(now);
      qc.setQueryData(['reservations', 'dashboard'], (old) => (old ? { ...old, overbookingAllowed: now } : old));
      toast.go(now ? 'Overbooking is on' : 'Overbooking is off');
    },
    onError: failed('The overbooking setting was not changed.'),
  });
  const busyId = [confirmM, checkInM, checkOutM, noShowM, cancelM, proposeM, takeBackM].find((m) => m.isPending)?.variables?.id;

  // ── What is shown ─────────────────────────────────────────────────────────
  const narrowing = Boolean(search.trim() || from || to || branchId !== 'all');
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const fromAt = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const toAt = to ? new Date(`${to}T23:59:59.999`).getTime() : null;
    const matching = everything.filter((r) => {
      if (branchId !== 'all' && r.locationId !== branchId) return false;
      if (needle) {
        const hay = [r.reservationRef, guestOf(r), phoneOf(r)].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      const startsAt = stamp(r.startDatetime);
      if (fromAt !== null && !(startsAt !== null && startsAt >= fromAt)) return false;
      if (toAt !== null && !(startsAt !== null && startsAt <= toAt)) return false;
      return true;
    });
    return orderForReading(matching, Date.now());
  }, [everything, branchId, search, from, to]);

  const clearNarrowing = () => { setBranchId('all'); setSearch(''); setFrom(''); setTo(''); };

  const openMove = (r) => {
    setMoving(r); setMoveNote('');
    setMoveTo(isStay(r) ? dateOf(r.startDatetime) : toLocalInput(r.startDatetime));
    setMoveUntil(r.kind === 'NIGHT' ? dateOf(r.endDatetime) : '');
  };
  const closeMove = () => { setMoving(null); setMoveTo(''); setMoveUntil(''); setMoveNote(''); };
  const moveNights = moving?.kind === 'NIGHT' && moveTo && moveUntil ? (Date.parse(moveUntil) - Date.parse(moveTo)) / 86_400_000 : null;
  const moveReady = Boolean(moveTo) && !Number.isNaN(new Date(moveTo).getTime()) && (moving?.kind !== 'NIGHT' || moveNights >= 1);
  const sendMove = () => {
    if (!moveReady) return;
    if (isStay(moving)) {
      // The hotel's dates as they are chosen; the server knows a day stay's hours and prices the new dates.
      proposeM.mutate({
        id: moving.id,
        data: { proposedStartDatetime: moveTo, ...(moving.kind === 'NIGHT' ? { proposedEndDatetime: moveUntil } : {}), message: moveNote.trim() || undefined },
      });
      return;
    }
    const start = new Date(moveTo);
    // Keep the booking's own length: the server reads an end of its own.
    const length = (stamp(moving.endDatetime) ?? 0) - (stamp(moving.startDatetime) ?? 0);
    const data = { proposedStartDatetime: start.toISOString(), message: moveNote.trim() || undefined };
    if (length > 0) data.proposedEndDatetime = new Date(start.getTime() + length).toISOString();
    proposeM.mutate({ id: moving.id, data });
  };

  // ── Admin view: the feed is the owner's ───────────────────────────────────
  if (isAdminView) {
    return (
      <div data-testid="reservations-page">
        <PageHead title="Reservations" lede={LEDE} />
        <OwnerOnlyRefusal label="The reservations feed" testId="reservations-owner-only" />
      </div>
    );
  }

  const readable = resolving || can.read;
  const refreshing = statsQuery.isFetching || listQuery.isFetching;

  return (
    <div data-testid="reservations-page">
      <PageHead
        title="Reservations"
        lede={LEDE}
        actions={readable && (
          <>
            {can.peek && (
              <Button icon={CalendarClock} aria-pressed={showSlots} onClick={() => setShowSlots((v) => !v)} data-testid="reservations-slots-toggle">
                {showSlots ? 'Hide the next 7 days' : 'Show the next 7 days'}
              </Button>
            )}
            <Button variant="ghost" icon={RefreshCw} busy={refreshing} onClick={refresh}>Refresh</Button>
          </>
        )}
      >
        {readable && (
          <Tabs value={view} onValueChange={setView} label="View" options={[
            { value: 'list', label: 'List' },
            { value: 'calendar', label: 'Calendar' },
          ]} />
        )}
      </PageHead>

      <div className="i-stack">
        {!readable ? (
          <Card>
            <QueryFailed error={{ statusCode: 403 }} what="the reservations" right={READ} testId="reservations-no-right" />
          </Card>
        ) : (
          <>
            <StatRow stats={stats} loading={resolving || statsQuery.isLoading} failed={statsQuery.isError} />

            {(can.peek || can.settings) && (
              <OverbookingCard
                known={overbooking}
                loading={dashboardQuery.isLoading && overbooking == null}
                canRead={can.peek}
                canChange={can.settings}
                busy={overbookingM.isPending}
                onSet={(allowed) => overbookingM.mutate({ allowed })}
              />
            )}

            {showSlots && can.peek && <SlotsSection query={slotsQuery} onHide={() => setShowSlots(false)} />}

            <section className="i-section" aria-label="Bookings">
              <div className="i-section__head">
                <div>
                  <h2 className="i-h2">Bookings</h2>
                  <p className="i-section__lede">Upcoming ones first, then past ones, latest first.</p>
                </div>
              </div>

              <Toolbar
                search={search} onSearch={setSearch}
                statusFilter={statusFilter} onStatus={setStatusFilter}
                branches={branches} branchId={branchId} onBranch={setBranchId}
                from={from} onFrom={setFrom} to={to} onTo={setTo}
                narrowing={narrowing} onClear={clearNarrowing}
              />
              {branchesQuery.isError && can.branches && (
                <QueryFailed query={branchesQuery} what="the branches" right={BRANCH_READ} inline />
              )}

              {listQuery.isLoading || resolving ? (
                <Card><CardBody><div style={{ display: 'grid', gap: 10 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} h={36} />)}</div></CardBody></Card>
              ) : listQuery.isError ? (
                <Card><QueryFailed query={listQuery} what="the reservations" right={READ} testId="reservations-list-failed" /></Card>
              ) : (
                <>
                  {partial && (
                    <div className="i-banner i-banner--cool" data-testid="reservations-partial">
                      <Info size={16} strokeWidth={1.75} />
                      <div className="i-banner__body">
                        {`Only the first ${fmtCount(everything.length)} reservations (oldest first) are loaded here. `}
                        Pick a status to narrow what is asked for; search, branch and dates only look through what is loaded.
                      </div>
                    </div>
                  )}
                  {everything.length === 0 ? (
                    <Card>
                      <Empty
                        icon={CalendarDays}
                        title={statusFilter === 'all' ? 'No reservations yet' : `No ${statusOf(statusFilter).label.toLowerCase()} reservations`}
                        body={statusFilter === 'all'
                          ? 'Bookings from guests show here as they come in.'
                          : 'None of your reservations have this status.'}
                        action={statusFilter !== 'all' ? <Button size="sm" onClick={() => setStatusFilter('all')}>Show every status</Button> : undefined}
                      />
                    </Card>
                  ) : shown.length === 0 ? (
                    <Card>
                      <Empty
                        icon={Search}
                        title="No reservation matches"
                        body="Nothing in what is loaded matches the search, branch or dates."
                        action={<Button size="sm" onClick={clearNarrowing}>Clear them</Button>}
                      />
                    </Card>
                  ) : (
                    <>
                      {narrowing && (
                        <p className="i-small" data-testid="reservations-count">{`${fmtCount(shown.length)} of ${fmtCount(everything.length)} loaded`}</p>
                      )}
                      {view === 'calendar' ? (
                        <CalendarView rows={shown} month={month} onMonth={setMonth} />
                      ) : (
                        <ReservationTable
                          rows={shown} can={can} busyId={busyId} branchName={branchName}
                          branchesReady={branchesQuery.isSuccess}
                          onConfirm={(r) => confirmM.mutate({ id: r.id })}
                          onCheckIn={(r) => checkInM.mutate({ id: r.id })}
                          onCheckOut={(r) => checkOutM.mutate({ id: r.id })}
                          onNoShow={setNoShowing}
                          onCancel={(r) => { setCancelling(r); setCancelReason(''); }}
                          onMove={openMove}
                          onTakeBack={(r) => takeBackM.mutate({ id: r.id })}
                        />
                      )}
                    </>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>

      {/* Cancel or decline: the business's route, with a reason the guest is told. */}
      <Dialog open={cancelling !== null} onClose={() => { setCancelling(null); setCancelReason(''); }} width={460}
        title={cancelling?.status === 'PENDING' ? 'Decline this booking' : 'Cancel this booking'}>
        {cancelling && (
          <div style={{ display: 'grid', gap: 14 }}>
            <Summary r={cancelling} />
            <Textarea
              label="Reason"
              hint="The guest is told this reason."
              placeholder="Why the booking cannot go ahead"
              maxLength={500}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              data-testid="reservation-cancel-reason"
            />
            <p className="i-small">
              {isPaidIn(cancelling) ? 'What the guest paid in Azaman is refunded to them.'
                : 'If the guest paid you directly, that money is yours to give back: it stays under Payments to check until they have it.'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => { setCancelling(null); setCancelReason(''); }}>Keep the booking</Button>
              <Button variant="danger" busy={cancelM.isPending} disabled={!cancelReason.trim()} data-testid="reservation-cancel-confirm"
                onClick={() => cancelM.mutate({ id: cancelling.id, reason: cancelReason.trim() })}>
                {cancelling.status === 'PENDING' ? 'Decline booking' : 'Cancel booking'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Propose another time. */}
      <Dialog open={moving !== null} onClose={closeMove} width={460} title={moving && isStay(moving) ? 'Offer other dates' : 'Propose another time'}>
        {moving && (
          <div style={{ display: 'grid', gap: 14 }}>
            <Summary r={moving} />
            {moving.kind === 'NIGHT' ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Input type="date" label="New check-in" value={moveTo} data-testid="reservation-move-to"
                  onChange={(e) => {
                    const start = e.target.value;
                    setMoveTo(start);
                    // The stay keeps its length until its end is changed.
                    if (start) setMoveUntil(addDays(start, moveNights >= 1 ? moveNights : nightsOf(moving)));
                  }} />
                <Input type="date" label="New check-out" value={moveUntil} onChange={(e) => setMoveUntil(e.target.value)} data-testid="reservation-move-until"
                  hint={moveNights >= 1 ? `${moveNights} night${moveNights === 1 ? '' : 's'}` : 'After check-in.'} />
              </div>
            ) : moving.kind === 'DAY' ? (
              <Input type="date" label="New day" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} hint="Your hours for the day and the room's price for the day." data-testid="reservation-move-to" />
            ) : (
              <Input type="datetime-local" label="New start" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} data-testid="reservation-move-to" />
            )}
            <Textarea label="Message to the guest" hint="Optional." value={moveNote} maxLength={500} onChange={(e) => setMoveNote(e.target.value)} data-testid="reservation-move-note" />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={closeMove}>Close</Button>
              <Button variant="primary" busy={proposeM.isPending} disabled={!moveReady} onClick={sendMove} data-testid="reservation-move-send">
                {isStay(moving) ? 'Offer these dates' : 'Propose this time'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* No-show: what the booking itself says about a penalty. */}
      <Dialog open={noShowing !== null} onClose={() => setNoShowing(null)} width={460} title="Mark as a no-show">
        {noShowing && (
          <div style={{ display: 'grid', gap: 14 }}>
            <Summary r={noShowing} />
            <NoShowTerms r={noShowing} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setNoShowing(null)}>Close</Button>
              <Button variant="danger" busy={noShowM.isPending} data-testid="reservation-noshow-confirm" onClick={() => noShowM.mutate({ id: noShowing.id })}>
                Mark as a no-show
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function StatRow({ stats, loading, failed }) {
  const tile = (key, label, value, extra = {}) => (
    <StatCard key={key} testId={`reservations-stat-${key}`} label={label} value={stats ? fmtCount(value) : undefined} loading={loading} failed={failed} {...extra} />
  );
  return (
    <div className="i-stat-row" data-testid="reservations-stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))' }}>
      {tile('total', 'All bookings', stats?.total, { icon: CalendarDays, hint: stats ? `${fmtCount(stats.cancelled)} cancelled` : undefined })}
      {tile('pending', 'Pending', stats?.pending, { icon: Clock, tone: stats?.pending > 0 ? 'hold' : 'neutral', hint: 'Waiting for your answer' })}
      {tile('confirmed', 'Confirmed', stats?.confirmed, { icon: CheckCircle2 })}
      {tile('checked-in', 'Checked in', stats?.checkedIn, { icon: Users, tone: stats?.checkedIn > 0 ? 'go' : 'neutral', hint: 'Arrived, not yet out' })}
      {tile('completed', 'Completed', stats?.completed, { icon: CheckCircle2, hint: 'Checked out or completed' })}
      {tile('no-show', 'No-shows', stats?.noShows, { icon: UserX, tone: stats?.noShows > 0 ? 'stop' : 'neutral' })}
    </div>
  );
}

/** The overbooking setting: shown only as what the server told us, never as "off" by default. */
function OverbookingCard({ known, loading, canRead, canChange, busy, onSet }) {
  const unknown = known == null;
  return (
    <Card data-testid="reservations-overbooking">
      <CardBody style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0, flex: '1 1 320px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="i-h3">Overbooking</span>
            {loading ? <Skel w={64} h={19} /> : unknown ? <Tag tone="neutral">Not available yet</Tag> : <Tag tone={known ? 'cool' : 'neutral'}>{known ? 'On' : 'Off'}</Tag>}
          </div>
          <p className="i-muted" style={{ marginTop: 4 }}>
            An opt-in setting for taking more bookings than you have room for, expecting some no-shows.
            {!loading && unknown && (canRead
              ? ' The current setting could not be read, so it is not shown as on or off.'
              : ' Reading it needs reservations.view.')}
            {!canChange && ' Changing it needs settings.manage.'}
          </p>
        </div>
        {canChange && !loading && (
          <div style={{ display: 'flex', gap: 8 }}>
            {(unknown || known === false) && <Button busy={busy} onClick={() => onSet(true)} data-testid="overbooking-on">Turn on</Button>}
            {(unknown || known === true) && <Button busy={busy} onClick={() => onSet(false)} data-testid="overbooking-off">Turn off</Button>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** The next seven days, as the server reports them: {date, dayName, open, windows:[{startTime,endTime,booked}]}. */
function SlotsSection({ query, onHide }) {
  const slots = query.data?.slots || [];
  const reportsNone = query.isSuccess && !slots.some((s) => s.open || (s.windows || []).length > 0);
  return (
    <section className="i-section" aria-label="Next 7 days" data-testid="reservations-slots">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Next 7 days</h2>
          <p className="i-section__lede">Opening hours, and how many bookings fall on each day.</p>
        </div>
        <Button size="sm" variant="ghost" onClick={onHide}>Hide</Button>
      </div>
      <Card>
        {query.isLoading ? (
          <CardBody><div style={{ display: 'grid', gap: 8 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} h={30} />)}</div></CardBody>
        ) : query.isError ? (
          <QueryFailed query={query} what="the opening hours" right="reservations.view" />
        ) : reportsNone ? (
          <Empty
            icon={CalendarClock}
            title="No opening hours to show yet"
            body="The server reports no day as open and no booking windows for the next 7 days. If you have set opening hours, they are not available here yet."
          />
        ) : (
          <div className="i-rows" style={{ padding: '0 20px' }}>
            {slots.map((slot, i) => (
              <div key={slot.date || i} className="i-row" data-testid="reservations-slot-day" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', gap: '6px 16px' }}>
                <span className="i-strong" style={{ width: 120 }}>{dayLabel(slot)}</span>
                <Tag tone={slot.open ? 'go' : 'neutral'}>{slot.open ? 'Open' : 'Closed'}</Tag>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
                  {(slot.windows || []).map((w, k) => (
                    <span key={k} className="i-text i-num">
                      {`${w.startTime} to ${w.endTime}`}
                      <span style={{ color: 'var(--text-3)' }}>{` · ${fmtCount(w.booked)} booked that day`}</span>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </section>
  );
}

function dayLabel(slot) {
  const d = new Date(`${slot.date}T12:00:00`);
  if (Number.isNaN(d.getTime())) return slot.dayName || String(slot.date || '');
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function Toolbar({
  search, onSearch, statusFilter, onStatus, branches, branchId, onBranch, from, onFrom, to, onTo, narrowing, onClear,
}) {
  return (
    <div className="i-toolbar" data-testid="reservations-filters">
      <div style={{ flex: '1 1 220px', minWidth: 180 }}>
        <Input label="Search" icon={Search} placeholder="Reference, username or phone" value={search} onChange={(e) => onSearch(e.target.value)} data-testid="reservations-search" />
      </div>
      <div style={{ flex: '0 1 190px' }}>
        <Select label="Status" value={statusFilter} onChange={(e) => onStatus(e.target.value)} options={STATUS_OPTIONS} data-testid="reservations-status" />
      </div>
      {branches.length > 0 && (
        <div style={{ flex: '0 1 190px' }}>
          <Select label="Branch" value={branchId} onChange={(e) => onBranch(e.target.value)} data-testid="reservations-branch"
            options={[{ value: 'all', label: 'Every branch' }, ...branches.map((b) => ({ value: b.id, label: b.label || 'Unnamed branch' }))]} />
        </div>
      )}
      <div style={{ flex: '0 1 150px' }}><Input type="date" label="From" value={from} onChange={(e) => onFrom(e.target.value)} /></div>
      <div style={{ flex: '0 1 150px' }}><Input type="date" label="To" value={to} onChange={(e) => onTo(e.target.value)} /></div>
      {narrowing && <div className="i-toolbar__end"><Button variant="ghost" onClick={onClear}>Clear the filters</Button></div>}
    </div>
  );
}

function Summary({ r }) {
  return (
    <Well style={{ padding: '12px 16px', display: 'grid', gap: 2 }}>
      <span className="i-strong">{nameOf(r)}</span>
      <span className="i-small"><Code>{r.reservationRef}</Code>{` · ${isStay(r) ? stayLine(r) : formatDateTime(r.startDatetime)}`}</span>
    </Well>
  );
}

/** What the booking says about a no-show penalty (a fraction, and/or a flat amount kept in USDC, shown in cedis) and what that means. */
function NoShowTerms({ r }) {
  const { rate } = useCediRate();
  const pct = toNumber(r.noShowPenaltyPct);
  const flat = toNumber(r.noShowPenaltyUsdc);
  const terms = [];
  if (pct > 0) terms.push(`${percentOf(pct)} of the price (${priceOf(r, rate)})`);
  if (flat > 0) terms.push(fmtUsdcAsCedi(flat, rate));
  return (
    <div className="i-text" style={{ display: 'grid', gap: 8 }} data-testid="reservation-noshow-terms">
      <div>
        <span style={{ color: 'var(--text-3)' }}>Penalty set on this booking: </span>
        <strong className="i-strong">{terms.length ? terms.join(' and ') : 'none'}</strong>
      </div>
      <p className="i-muted">
        {isPaidIn(r)
          ? 'The guest paid in Azaman. If a penalty is set, it is taken from the payment held and the rest goes back to the guest; if none is set, all of it goes back.'
          : 'No payment is held for this booking, so nothing is taken from the guest. It is only recorded as a no-show.'}
      </p>
    </div>
  );
}

function ReservationTable({
  rows, can, busyId, branchName, branchesReady, onConfirm, onCheckIn, onCheckOut, onNoShow, onCancel, onMove, onTakeBack,
}) {
  const { rate } = useCediRate();
  const paymentOf = usePaymentsOf('STAY', rows.map((r) => r.id));
  const now = Date.now();
  return (
    <Card style={{ minWidth: 0 }}>
      <div className="i-table-wrap">
        <table className="i-table" style={{ minWidth: 900 }} data-testid="reservations-table">
          <thead>
            <tr>
              <th>Guest</th>
              <th>When</th>
              <th data-numeric>Party</th>
              <th>Branch</th>
              <th data-numeric>Price</th>
              <th>Status</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const meta = statusOf(r.status);
              const live = r.status === 'PENDING' || r.status === 'CONFIRMED';
              const ended = (stamp(r.endDatetime) ?? Infinity) < now;
              const busy = busyId === r.id;
              const proposal = hasProposal(r);
              const paid = isPaidIn(r);
              const name = nameOf(r);
              const stay = isStay(r);
              return (
                <tr key={r.id} data-testid="reservation-row" data-ref={r.reservationRef} style={{ verticalAlign: 'top' }}>
                  <td style={{ paddingTop: 12, paddingBottom: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                      <span style={{ flex: 'none', display: 'inline-flex' }}><Avatar name={name} size={28} src={r.customer?.profilePictureUrl || undefined} /></span>
                      <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                        <div className="i-strong" style={{ overflowWrap: 'anywhere' }}>{name}</div>
                        <div className="i-small">
                          <Code>{r.reservationRef}</Code>{phoneOf(r) ? ` · ${phoneOf(r)}` : ''}
                        </div>
                        {r.customerNotes && <div className="i-small">{`“${r.customerNotes}”`}</div>}
                        {r.businessNotes && <div className="i-small">{`Your note: ${r.businessNotes}`}</div>}
                      </div>
                    </div>
                  </td>
                  <td style={{ paddingTop: 12, paddingBottom: 12 }}>
                    <div style={{ color: 'var(--text)', whiteSpace: 'nowrap' }}>{!stay ? formatDateTime(r.startDatetime) : isDayStay(r) ? dateLabel(r.startDatetime) : `${dateLabel(r.startDatetime)} to ${dateLabel(r.endDatetime)}`}</div>
                    {stay && <div className="i-small">{isDayStay(r) ? `For the day, ${hoursLine(r)}` : `${nightsOf(r)} night${nightsOf(r) === 1 ? '' : 's'}`}</div>}
                    {!stay && untilText(r.startDatetime, r.endDatetime) && <div className="i-small">{untilText(r.startDatetime, r.endDatetime)}</div>}
                    {proposal && (
                      <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 'var(--r2)', background: 'var(--hold-bg)', border: '1px solid var(--hold-edge)', display: 'grid', gap: 6 }} data-testid="reservation-proposal">
                        <div style={{ font: '600 13px/1.3 var(--font)', color: 'var(--hold)' }}>{stay ? 'Other dates offered' : 'New time proposed'}</div>
                        <div style={{ font: '500 14px/1.4 var(--font)', color: 'var(--text)' }}>{offeredText(r)}</div>
                        {r.counterProposeMessage && <div className="i-small" style={{ color: 'var(--text-2)' }}>{`“${r.counterProposeMessage}”`}</div>}
                        <div className="i-small">Waiting for the guest's answer.</div>
                        {can.negotiate && (
                          <div><Button size="sm" variant="ghost" disabled={busy} aria-label={`Take back the time offered for ${r.reservationRef}`} onClick={() => onTakeBack(r)}>Take it back</Button></div>
                        )}
                      </div>
                    )}
                  </td>
                  <td data-numeric style={{ paddingTop: 12 }}>{r.partySize ?? '—'}</td>
                  <td style={{ paddingTop: 12, color: 'var(--text-2)' }}>
                    {!r.locationId ? 'No branch recorded' : branchesReady ? (branchName(r.locationId) || 'Branch no longer listed') : '—'}
                  </td>
                  <td data-numeric style={{ paddingTop: 12 }}>
                    <div>{priceOf(r, rate)}</div>
                    {paid && live && <div className="i-small">Paid in Azaman</div>}
                    <PaymentChip payment={paymentOf(r.id)} whose={r.reservationRef} />
                  </td>
                  <td style={{ paddingTop: 12 }}><Tag tone={meta.tone}>{meta.label}</Tag></td>
                  <td style={{ paddingTop: 8, paddingBottom: 8 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 }}>
                      {can.work && r.status === 'PENDING' && (
                        <Button size="sm" disabled={busy} aria-label={`Confirm booking ${r.reservationRef}`} onClick={() => onConfirm(r)}>Confirm</Button>
                      )}
                      {can.work && r.status === 'CONFIRMED' && !paid && (
                        <Button size="sm" disabled={busy} aria-label={`Check in ${r.reservationRef}`} onClick={() => onCheckIn(r)}>Check in</Button>
                      )}
                      {r.status === 'CONFIRMED' && paid && (
                        can.byQr
                          ? <Link to="/checkin" className="i-btn i-btn--sm" aria-label={`Check in ${r.reservationRef} by QR or ID check`}>Check in by QR or ID</Link>
                          : <span className="i-small">Checks in by QR or ID check</span>
                      )}
                      {can.work && r.status === 'CHECKED_IN' && (
                        <Button size="sm" disabled={busy} aria-label={`Check out ${r.reservationRef}`} onClick={() => onCheckOut(r)}>Check out</Button>
                      )}
                      {can.work && r.status === 'CONFIRMED' && ended && (
                        <Button size="sm" disabled={busy} aria-label={`Mark ${r.reservationRef} as a no-show`} onClick={() => onNoShow(r)}>No-show</Button>
                      )}
                      {can.negotiate && live && !proposal && !paid && r.customerId !== null && (
                        <Button size="sm" variant="ghost" disabled={busy} aria-label={`Propose another time for ${r.reservationRef}`} onClick={() => onMove(r)}>{stay ? 'Other dates' : 'Another time'}</Button>
                      )}
                      {can.work && live && (
                        <Button size="sm" variant="danger" disabled={busy}
                          aria-label={`${r.status === 'PENDING' ? 'Decline' : 'Cancel'} booking ${r.reservationRef}`} onClick={() => onCancel(r)}>
                          {r.status === 'PENDING' ? 'Decline' : 'Cancel'}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** A month of the loaded bookings, by the day each starts. */
function CalendarView({ rows, month, onMonth }) {
  const year = month.getFullYear();
  const mon = month.getMonth();
  const days = useMemo(() => {
    const first = new Date(year, mon, 1);
    const last = new Date(year, mon + 1, 0);
    const cells = [];
    for (let i = first.getDay() - 1; i >= 0; i -= 1) cells.push({ date: new Date(year, mon, -i), inMonth: false });
    for (let d = 1; d <= last.getDate(); d += 1) cells.push({ date: new Date(year, mon, d), inMonth: true });
    for (let d = 1; cells.length < 42; d += 1) cells.push({ date: new Date(year, mon + 1, d), inMonth: false });
    return cells;
  }, [year, mon]);
  const byDay = useMemo(() => {
    const map = new Map();
    rows.forEach((r) => {
      const at = new Date(r.startDatetime);
      if (Number.isNaN(at.getTime())) return;
      const key = dayKey(at);
      map.set(key, [...(map.get(key) || []), r].sort((a, b) => (stamp(a.startDatetime) ?? 0) - (stamp(b.startDatetime) ?? 0)));
    });
    return map;
  }, [rows]);
  const today = dayKey(new Date());

  return (
    <Card data-testid="reservations-calendar" style={{ minWidth: 0 }}>
      <CardHead>
        <span>{month.toLocaleString('en-GB', { month: 'long', year: 'numeric' })}</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <Button size="sm" variant="ghost" iconOnly icon={ChevronLeft} aria-label="Previous month" onClick={() => onMonth(new Date(year, mon - 1, 1))} />
          <Button size="sm" variant="ghost" onClick={() => onMonth(new Date())}>Today</Button>
          <Button size="sm" variant="ghost" iconOnly icon={ChevronRight} aria-label="Next month" onClick={() => onMonth(new Date(year, mon + 1, 1))} />
        </div>
      </CardHead>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: 760, padding: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, marginBottom: 4 }}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="i-caption" style={{ textAlign: 'center', padding: '4px 0' }}>{d}</div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
            {days.map((cell) => {
              const key = dayKey(cell.date);
              const list = byDay.get(key) || [];
              const isToday = key === today;
              return (
                <div key={key} data-testid="reservations-day" style={{
                  minHeight: 108, padding: 6, borderRadius: 'var(--r2)', display: 'grid', alignContent: 'start', gap: 4,
                  background: isToday ? 'var(--accent-soft)' : cell.inMonth ? 'var(--surface)' : 'var(--surface-sunk)',
                  border: '1px solid var(--line)',
                }}>
                  <span className="i-num" style={{ font: `${isToday ? 600 : 500} 13px/1.2 var(--font)`, color: isToday ? 'var(--accent-ink)' : cell.inMonth ? 'var(--text-2)' : 'var(--text-3)' }}>{cell.date.getDate()}</span>
                  {list.slice(0, 3).map((r) => {
                    const meta = statusOf(r.status);
                    const c = CHIP[meta.tone] || CHIP.neutral;
                    return (
                      <div key={r.id} title={`${nameOf(r)} · ${isStay(r) ? `${stayLine(r)} · ` : ''}${r.reservationRef} · ${meta.label}`} style={{
                        padding: '3px 7px', borderRadius: 'var(--r2)', background: c.bg, color: c.fg, border: `1px solid ${c.edge}`,
                        font: '500 13px/1.35 var(--font)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>
                        {r.kind === 'NIGHT' ? nameOf(r) : `${clock(r.startDatetime)} ${nameOf(r)}`}
                      </div>
                    );
                  })}
                  {list.length > 3 && <span className="i-small">{`+ ${list.length - 3} more`}</span>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}
