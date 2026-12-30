/**
 * Drivers: who drives which trip today and in the days ahead, and the
 * emergency reassignment of a trip whose vehicle has broken down.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business-os/transit/drivers (transit.drivers.manage) sends { success, roster: [...] },
 *     each assignment with its `employee` (and `employee.user.username`), `trip` and `vehicle`; with
 *     startDate and endDate it sends only the assignments dated between them. There is no month view
 *     and no phone number: the page shows what it is sent
 *   - an assignment's status is ASSIGNED, CHECKED_IN, ON_DUTY, COMPLETED or CANCELLED
 *   - POST .../irops/reassign (transit.trips.manage) CANCELS the source trip and moves its confirmed
 *     passengers and its unloaded parcels onto a new trip on the chosen (active) vehicle
 *   - Staff can assign drivers on the Trips page. This page shows the resulting roster.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Bus, CalendarDays, CheckCircle2, Clock, Truck, Users, XCircle } from '@/components/icons';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { transitOpsApi } from '@/lib/marketplaceApi';
import { Button, Card, CardBody, Dialog, Empty, PageHead, Select, Skel, StatCard, Tag } from '@/components/instrument';
import { Pair, Row, Rows, Stands, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import { Code, FormProblem, LoadFailed, NoRight, Notice } from '@/components/transit/TransitBits';
import { clock, humanize, isOpenTrip, localDay, serverSaid, useRights, vehicleName, when } from '@/lib/transitView';

const STATUS = {
  ASSIGNED: { label: 'Assigned', tone: 'neutral' },
  CHECKED_IN: { label: 'Checked in', tone: 'cool' },
  ON_DUTY: { label: 'On duty', tone: 'go', mark: 'live' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'stop' },
};
const NEXT = { ASSIGNED: 'CHECKED_IN', CHECKED_IN: 'ON_DUTY', ON_DUTY: 'COMPLETED' };
const statusOf = (s) => STATUS[s] || { label: humanize(s) || 'Unknown', tone: 'neutral' };

const DAYS_AHEAD = 7;
const dayOf = (a) => String(a.assignmentDate || '').slice(0, 10);
const dayLabel = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const driverName = (a) => a.employee?.user?.username || 'Driver';
// A line of quiet facts with a small icon in front; the words wrap beside the icon.
const FACT = { display: 'flex', alignItems: 'flex-start', gap: 6 };
const ICON = { flex: 'none', color: 'var(--text-3)', marginTop: 1 };

export default function TransitDrivers() {
  const { user, bizProfile, isAdminView, switching, authed } = useAuth();
  const { ready, can, status } = useRights();
  const businessId = bizProfile?.id;
  const mayReassign = Boolean(authed && user?.id && businessId && !switching && !isAdminView &&
    status === 'resolved' && can('transit.trips.manage') && can('transit.drivers.manage'));
  // Switching stores or losing the management grant also discards the private
  // result and detaches any pending mutation from the newly opened desk.
  const scope = JSON.stringify([businessId, user?.id, mayReassign]);
  return <Drivers key={scope} scope={scope} businessId={businessId} ready={ready} mayView={can('transit.drivers.manage')}
    mayFleet={can('transit.fleet.view')} mayReassign={mayReassign} />;
}

const count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : '—';

function ReassignmentSummary({ result, dismiss }) {
  const missed = count(result.passengersNotReached);
  const changes = Array.isArray(result.seatChanges) ? result.seatChanges : null;
  return (
    <Dialog open onClose={dismiss} title="Replacement trip" width={540}>
      <div style={{ display: 'grid', gap: 14, overflowWrap: 'anywhere' }}>
        <p>Trip reference <Code>{result.newTripId || '—'}</Code></p>
        <p>App notices sent {count(result.passengersTold)} · Text messages queued {count(result.passengersToldBySms)} · Not reached {missed}</p>
        {missed !== 0 && <Notice tone="hold" role="status">
          {missed === '—' ? 'Delivery could not be confirmed.' : 'Some notices did not get through.'} Check the passenger list and confirm the new coach and seats with passengers before departure.
        </Notice>}
        <h3 className="i-h3">Seat changes</h3>
        {changes === null ? <p>— Seat changes were not reported.</p> : !changes.length ? <p>No seats changed.</p> : (
          <Rows name="Seat changes" dots={false} head={['Booking', 'Previous seat', 'New seat']}>
            {changes.map((change, i) => (
              <Row key={i}>
                <Who noFace name={change?.bookingId || '—'} />
                <Pair main={change?.from ?? '—'} />
                <Pair main={change?.to ?? '—'} />
              </Row>
            ))}
          </Rows>
        )}
        <Button onClick={dismiss}>Close summary</Button>
      </div>
    </Dialog>
  );
}

function Drivers({ scope, businessId, ready, mayView, mayFleet, mayReassign }) {
  const qc = useQueryClient();

  const [reassignOpen, setReassignOpen] = useState(false);
  const [form, setForm] = useState({ sourceTripId: '', targetVehicleId: '' });
  const [problem, setProblem] = useState('');
  const [advancing, setAdvancing] = useState(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const from = localDay(0);
  const to = localDay(DAYS_AHEAD);
  const rosterQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-roster', from, to, scope],
    placeholderData: () => undefined,
    queryFn: async () => {
      const answer = await transitOpsApi.drivers({ startDate: from, endDate: to }, businessId);
      if (!answer || !Array.isArray(answer.roster)) throw new Error('The answer about the roster could not be read.');
      return answer.roster;
    },
    enabled: ready && mayView,
  });
  const roster = isLost(rosterQ) ? [] : rosterQ.data || [];
  const refresh = () => qc.invalidateQueries({ queryKey: ['transit-roster'] });

  const fleetQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-fleet-for-reassign', scope],
    placeholderData: () => undefined,
    queryFn: async () => {
      const answer = await transitOpsApi.fleet(businessId);
      if (!answer || !Array.isArray(answer.fleet)) throw new Error('The answer about the fleet could not be read.');
      return answer.fleet;
    },
    enabled: ready && mayFleet && reassignOpen,
  });

  const today = roster.filter((a) => dayOf(a) === from);
  const coming = roster.filter((a) => dayOf(a) > from);
  const byDriver = new Map();
  for (const a of today) {
    if (!byDriver.has(a.employeeId)) byDriver.set(a.employeeId, { name: driverName(a), title: a.employee?.title, items: [] });
    byDriver.get(a.employeeId).items.push(a);
  }
  const days = [...new Set(coming.map(dayOf))].sort();
  const openTrips = [...new Map(roster.filter((a) => a.trip && isOpenTrip(a.trip.status)).map((a) => [a.trip.id, a.trip])).values()]
    .sort((a, b) => new Date(a.departureAt) - new Date(b.departureAt));
  const sourceTrip = openTrips.find((t) => t.id === form.sourceTripId);
  const vehicles = (fleetQ.data || []).filter((v) => v.isActive && v.id !== sourceTrip?.vehicleId);

  const advance = async (a) => {
    setAdvancing(a.id);
    try {
      const trip = a.tripId ?? a.trip?.id;
      const answer = await transitOpsApi.updateDriverStatus(a.id, NEXT[a.status], trip, businessId);
      // A workplace switch unmounts this roster. Never show a driver's
      // name or announce a previous desk's result in the next session.
      if (!active.current) return;
      const saved = answer?.assignment;
      if (answer?.success !== true || saved?.id !== a.id || saved.status !== NEXT[a.status] ||
          (saved.tripId ?? null) !== (trip ?? null) || saved.businessProfileId !== businessId) {
        toast.stop('Duty change not confirmed. Check the refreshed roster.');
        refresh();
        return;
      }
      toast.go(`${driverName(a)} is now ${statusOf(NEXT[a.status]).label.toLowerCase()}`);
      refresh();
    } catch (e) {
      if (!active.current) return;
      toast.stop(serverSaid(e, 'The status could not be changed.'));
      refresh();
    } finally {
      if (active.current) setAdvancing(null);
    }
  };

  const reassign = useMutation({
    ...SEND_NOW, gcTime: 0,
    mutationFn: async (body) => {
      const answer = await transitOpsApi.iropsReassign(body, businessId);
      if (answer?.success !== true) throw new Error('Check the roster before trying again. The move could not be confirmed.');
      return answer;
    },
    onSuccess: () => {
      setReassignOpen(false);
      setForm({ sourceTripId: '', targetVehicleId: '' });
      refresh();
      qc.invalidateQueries({ queryKey: ['transit-trips'] });
    },
    onError: (e) => setProblem(serverSaid(e, 'The trip could not be reassigned.')),
  });

  // ── what is shown ───────────────────────────────────────────────────────
  const loading = !ready || rosterQ.isLoading;
  const failed = isLost(rosterQ);
  const onDuty = today.filter((a) => a.status === 'CHECKED_IN' || a.status === 'ON_DUTY').length;
  const done = today.filter((a) => a.status === 'COMPLETED').length;

  const board = () => {
    if (!ready) return <Skel style={{ height: 220 }} />;
    if (!mayView) return <NoRight what="the drivers" right="transit.drivers.manage" />;
    if (isLost(rosterQ)) return <Card><LoadFailed query={rosterQ} subject="the roster" /></Card>;
    if (rosterQ.isLoading) return <Skel style={{ height: 220 }} />;
    if (byDriver.size === 0) {
      return <Card><Empty icon={Users} title="Nobody is rostered today" body="No driver is assigned to a trip for today." /></Card>;
    }
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        {[...byDriver.entries()].map(([id, driver]) => (
          <Card key={id}>
            <CardBody style={{ display: 'grid', gap: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  <span aria-hidden style={{ width: 40, height: 40, borderRadius: 'var(--r4)', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)', flex: 'none' }}>
                    <Bus size={18} strokeWidth={1.75} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="i-h3" style={{ overflowWrap: 'anywhere' }}>{driver.name}</div>
                    {driver.title && <div className="i-small">{driver.title}</div>}
                  </div>
                </div>
                <span className="i-small" style={{ flex: 'none' }}>{driver.items.length} assignment{driver.items.length === 1 ? '' : 's'}</span>
              </div>
              <div style={{ display: 'flex', gap: 12, overflowX: 'auto' }}>
                {driver.items.map((a) => {
                  const st = statusOf(a.status);
                  return (
                    <div key={a.id} className="i-well" style={{ flex: '0 0 auto', width: 260, maxWidth: '100%', padding: 14, display: 'grid', gap: 8, alignContent: 'start' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <span className="i-strong" style={{ fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{a.trip?.routeName || 'No trip yet'}</span>
                        <Tag tone={st.tone} mark={st.mark}>{st.label}</Tag>
                      </div>
                      {a.trip && <div className="i-small">{a.trip.origin} to {a.trip.destination}</div>}
                      <div className="i-small" style={{ ...FACT, color: 'var(--text-2)' }}>
                        <Clock size={16} strokeWidth={1.75} aria-hidden style={ICON} />
                        <span>
                          <span className="i-num">{a.trip ? clock(a.trip.departureAt) : 'No departure'}</span>
                          <span style={{ color: 'var(--text-3)' }}> · {humanize(a.role)}{a.shiftLabel ? `, ${a.shiftLabel}` : ''}</span>
                        </span>
                      </div>
                      {a.vehicle && (
                        <div className="i-small" style={{ ...FACT, color: 'var(--text-2)' }}>
                          <Truck size={16} strokeWidth={1.75} aria-hidden style={ICON} />
                          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                            {vehicleName(a.vehicle)} {a.vehicle.licensePlate ? <Code>{a.vehicle.licensePlate}</Code> : '(no plate)'}
                          </span>
                        </div>
                      )}
                      {NEXT[a.status] ? (
                        <Button size="sm" busy={advancing === a.id} disabled={advancing !== null} onClick={() => advance(a)} style={{ marginTop: 4 }}>
                          Move to {statusOf(NEXT[a.status]).label.toLowerCase()}
                        </Button>
                      ) : a.status === 'COMPLETED' ? (
                        <span className="i-small" style={{ ...FACT, color: 'var(--go)' }}><CheckCircle2 size={16} strokeWidth={1.75} aria-hidden /> Completed</span>
                      ) : a.status === 'CANCELLED' ? (
                        <span className="i-small" style={{ ...FACT, color: 'var(--stop)' }}><XCircle size={16} strokeWidth={1.75} aria-hidden /> Cancelled</span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </CardBody>
          </Card>
        ))}
      </div>
    );
  };

  const ahead = () => {
    if (!ready || !mayView || isLost(rosterQ) || rosterQ.isLoading) return null;
    return (
      <section className="i-section" style={{ marginTop: 32 }}>
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">The next {DAYS_AHEAD} days</h2>
            <p className="i-section__lede">Assignments already made, day by day.</p>
          </div>
        </div>
        {days.length === 0 ? (
          <Card><Empty icon={CalendarDays} title="Nothing is rostered for the days ahead" body={`No driver is assigned to a trip in the next ${DAYS_AHEAD} days.`} /></Card>
        ) : (
          <Rows name={`Assignments in the next ${DAYS_AHEAD} days`} dots={false} head={['Driver', 'Trip', 'Vehicle', 'How it stands']}>
            {days.flatMap((day) => coming.filter((a) => dayOf(a) === day).map((a) => (
              <Row key={a.id}>
                <Who name={driverName(a)} detail={humanize(a.role)} />
                <Pair main={a.trip ? a.trip.routeName : 'No trip yet'} sub={[dayLabel(day), a.trip && clock(a.trip.departureAt)].filter(Boolean).join(', ')} />
                <Pair main={a.vehicle ? (a.vehicle.licensePlate ? <Code>{a.vehicle.licensePlate}</Code> : vehicleName(a.vehicle)) : '—'} />
                <Pair main={<Stands tone={statusOf(a.status).tone}>{statusOf(a.status).label}</Stands>} />
              </Row>
            )))}
          </Rows>
        )}
      </section>
    );
  };

  const canSubmit = mayReassign && mayFleet && !rosterQ.isError && !fleetQ.isError && sourceTrip &&
    vehicles.some((vehicle) => vehicle.id === form.targetVehicleId);
  const submitReassign = () => {
    if (!canSubmit || reassign.isPending) return;
    setProblem('');
    reassign.mutate({ sourceTripId: form.sourceTripId, targetVehicleId: form.targetVehicleId });
  };

  return (
    <div>
      <PageHead
        title="Drivers"
        lede="Who drives which trip today and in the days ahead, and the emergency swap of a vehicle."
        actions={mayReassign ? <Button variant="danger" icon={AlertCircle} onClick={() => { setProblem(''); setReassignOpen(true); }}>Emergency reassign</Button> : null}
      />

      {(ready && mayView) && (
        <div className="i-stat-row">
          <StatCard label="Rostered today" icon={Users} value={byDriver.size} hint="Drivers with a trip" loading={loading} failed={failed} />
          <StatCard label="On duty" icon={Bus} value={onDuty} hint="Checked in or driving" loading={loading} failed={failed} />
          <StatCard label="Done today" icon={CheckCircle2} value={done} loading={loading} failed={failed} />
          <StatCard label={`Next ${DAYS_AHEAD} days`} icon={CalendarDays} value={coming.length} hint="Assignments made" loading={loading} failed={failed} />
        </div>
      )}

      <OutOfDate query={rosterQ} subject="The roster" style={{ marginTop: 16 }} />

      <section className="i-section" style={{ marginTop: 32 }}>
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Today</h2>
            <p className="i-section__lede">Each driver's trips, and where each stands. Assigning a driver to a trip is not done from this page.</p>
          </div>
        </div>
        {board()}
      </section>

      {ahead()}

      {mayReassign && reassign.isSuccess && <ReassignmentSummary result={reassign.data} dismiss={reassign.reset} />}
      <Dialog open={mayReassign && reassignOpen} onClose={reassign.isPending ? undefined : () => setReassignOpen(false)} title="Emergency reassign" width={480}>
        <div style={{ display: 'grid', gap: 14 }}>
          <Notice tone="stop" icon={AlertCircle}>
            This cancels the trip you choose and moves its confirmed passengers and its parcels not yet on the road onto a new trip on the vehicle you choose.
          </Notice>
          {problem && <FormProblem>{problem}</FormProblem>}
          {isLost(rosterQ) && <LoadFailed query={rosterQ} subject="the trips to move" inline />}
          <OutOfDate query={rosterQ} subject="The list of trips" />
          <Select
            label="Trip to move"
            value={form.sourceTripId}
            onChange={(e) => setForm({ sourceTripId: e.target.value, targetVehicleId: '' })}
            // The trips listed span the next days: each says its date as well as its time.
            options={[{ value: '', label: 'Select a trip...' }, ...openTrips.map((t) => ({ value: t.id, label: `${t.routeName}, ${when(t.departureAt)}` }))]}
          />
          {openTrips.length === 0 && ready && !rosterQ.isLoading && !failed && (
            <p className="i-small" style={{ margin: 0 }}>Only trips with a driver assigned in the next {DAYS_AHEAD} days are listed here.</p>
          )}
          {!mayFleet ? <NoRight what="the vehicles" right="transit.fleet.view" />
            : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the vehicles" inline />
              : fleetQ.isLoading ? <Skel style={{ height: 40 }} />
                : (
                  <Select
                    label="Replacement vehicle"
                    value={form.targetVehicleId}
                    onChange={(e) => setForm({ ...form, targetVehicleId: e.target.value })}
                    options={[{ value: '', label: 'Select a vehicle...' }, ...vehicles.map((v) => ({ value: v.id, label: `${vehicleName(v)} (${v.licensePlate || 'no plate'}, ${v.capacity} seats)` }))]}
                  />
                )}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <Button variant="ghost" disabled={reassign.isPending} onClick={() => setReassignOpen(false)}>Go back</Button>
            <Button variant="danger" busy={reassign.isPending} disabled={!canSubmit} onClick={submitReassign}>Move the trip now</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
