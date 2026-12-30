/**
 * Fleet: the vehicles of a transit business, their seat grids and their service.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business-os/transit/fleet (transit.fleet.view) sends each vehicle with its own
 *     `pendingMaintenance` (SCHEDULED, IN_PROGRESS or OVERDUE records), so what is due is read from
 *     there: it needs no second right
 *   - a service record has `type` SCHEDULED | UNSCHEDULED | EMERGENCY and an optional `costGhs` in cedis;
 *     changing it needs transit.maintenance.manage
 *   - closed records are not in the fleet answer: they are read from GET .../fleet/maintenance
 *     ?status=COMPLETED, and only when asked for (transit.maintenance.manage)
 *   - a new vehicle is always in service; PATCH .../vehicles/:id/status puts it in or out
 *   - the seat grid is PUT .../vehicles/:id/seat-map (transit.fleet.manage)
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bus, CalendarCheck, CheckCircle2, Grid3x3, History, Plus, Power, Wrench } from '@/components/icons';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, isLost } from '@/lib/liveRead';
import { transitOpsApi } from '@/lib/marketplaceApi';
import { useAuth } from '@/lib/AuthContext';
import { gridVersion, GRID_UNKNOWN } from '@/lib/seatGridReview';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { safeImageUrl } from '@/lib/safeUrl';
import VehicleSeatEditor from '@/components/transit/VehicleSeatEditor';
import MaintenanceJournal from '@/components/transit/MaintenanceJournal';
import { Code, FormProblem, LoadFailed, NoRight } from '@/components/transit/TransitBits';
import {
  bookableCount, fromLocalInput, humanize, serverSaid, toNum, ghs, useRights, vehicleName, when,
} from '@/lib/transitView';

const MAINT_TYPES = [
  { value: 'SCHEDULED', label: 'Planned service' },
  { value: 'UNSCHEDULED', label: 'Unplanned repair' },
  { value: 'EMERGENCY', label: 'Emergency' },
];
const MAINT_LABEL = Object.fromEntries(MAINT_TYPES.map((t) => [t.value, t.label]));
const VEHICLE_TYPES = [{ value: 'BUS', label: 'Bus' }, { value: 'VAN', label: 'Van' }, { value: 'CAR', label: 'Car' }, { value: 'TRUCK', label: 'Truck' }];
const BLANK_VEHICLE = { make: '', model: '', year: '', licensePlate: '', type: 'BUS', capacity: '', color: '', driverName: '', driverPhone: '', imageUrl: '' };
const BLANK_SERVICE = { vehicleId: '', type: 'SCHEDULED', description: '', scheduledDate: '', cost: '', serviceProvider: '' };
// Two fields side by side, one above the other on a phone.
const PAIR = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' };
const FORM = { display: 'grid', gap: 14 };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };

const READINESS = {
  READY: { label: 'Ready', tone: 'go' },
  BOOKED: { label: 'Service booked', tone: 'neutral' },
  WORKSHOP: { label: 'In the workshop', tone: 'hold' },
  OVERDUE: { label: 'Service overdue', tone: 'stop' },
  OUT: { label: 'Out of service', tone: 'neutral' },
};

const pendingOf = (v) => (Array.isArray(v.pendingMaintenance) ? v.pendingMaintenance : []);
// The server's own rule for "overdue" (routes/businessOSRoutes.js, maintenance/overdue): a SCHEDULED
// record dated in the past; a record already marked OVERDUE is the same thing said by the server.
const isOverdueRecord = (r, now) => r.status === 'OVERDUE' || (r.status === 'SCHEDULED' && new Date(r.scheduledDate).getTime() < now);

function readinessOf(v, now) {
  if (!v.isActive) return 'OUT';
  const pending = pendingOf(v);
  if (pending.some((r) => isOverdueRecord(r, now))) return 'OVERDUE';
  if (pending.some((r) => r.status === 'IN_PROGRESS')) return 'WORKSHOP';
  if (pending.length > 0) return 'BOOKED';
  return 'READY';
}

/** A plate as a code, or the vehicle's name when it has none. */
const plateOrName = (v) => (v.licensePlate ? <Code>{v.licensePlate}</Code> : vehicleName(v));

export default function TransitFleet() {
  const qc = useQueryClient();
  const { ready, can, status: rightsStatus } = useRights();
  const { user, bizProfile, switching, authed, isAdminView } = useAuth();
  const businessId = bizProfile?.id;
  const scope = JSON.stringify([businessId, user?.id, switching, authed, isAdminView]);
  const mayView = can('transit.fleet.view');
  const mayManage = can('transit.fleet.manage');
  const mayMaintain = can('transit.maintenance.manage');

  const [filterType, setFilterType] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [vehicleForm, setVehicleForm] = useState(null);
  const [serviceForm, setServiceForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [seatsFor, setSeatsFor] = useState(null);
  const [workingOn, setWorkingOn] = useState(null);
  const [journalFor, setJournalFor] = useState(null);
  const [showClosed, setShowClosed] = useState(false);

  const fleetQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-fleet', scope],
    placeholderData: () => undefined,
    queryFn: async () => {
      const answer = await transitOpsApi.fleet(businessId);
      if (!answer || answer.success === false || !Array.isArray(answer.fleet)) throw new Error('The answer about the fleet could not be read.');
      return answer.fleet;
    },
    enabled: ready && mayView,
  });
  const vehicles = fleetQ.data || [];
  const reloadGrid = async () => {
    const answer = await fleetQ.refetch({ throwOnError: true });
    const latest = answer.data?.find((v) => v.id === seatsFor.vehicle.id);
    if (!latest || gridVersion(latest.seatMap, latest.id) === undefined) throw new Error(GRID_UNKNOWN);
    setSeatsFor({ scope, vehicle: latest, revision: seatsFor.revision + 1 });
  };
  const closedQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-maintenance-closed'],
    queryFn: async () => {
      const answer = await transitOpsApi.maintenance({ status: 'COMPLETED' });
      if (!answer || !Array.isArray(answer.records)) throw new Error('The answer about the closed services could not be read.');
      return answer.records;
    },
    enabled: ready && mayMaintain && showClosed,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['transit-fleet'] });
    qc.invalidateQueries({ queryKey: ['transit-maintenance-closed'] });
  };

  const now = Date.now();
  const readiness = (v) => readinessOf(v, now);
  const records = vehicles
    .flatMap((v) => pendingOf(v).map((r) => ({ ...r, vehicle: v })))
    .sort((a, b) => new Date(a.scheduledDate) - new Date(b.scheduledDate));
  const overdue = records.filter((r) => r.vehicle.isActive && isOverdueRecord(r, now));
  const types = [...new Set(vehicles.map((v) => v.type).filter(Boolean))];
  const shown = vehicles.filter((v) => (filterType === 'ALL' || v.type === filterType) && (filterStatus === 'ALL' || readiness(v) === filterStatus));

  // ── actions ─────────────────────────────────────────────────────────────
  const submitVehicle = async (e) => {
    e.preventDefault();
    const f = vehicleForm;
    const year = Number(f.year);
    const capacity = Number(f.capacity);
    if (!f.make.trim() || !f.model.trim() || !f.licensePlate.trim()) { setFormError('Fill in the make, the model and the licence plate.'); return; }
    if (!Number.isInteger(year) || year < 1980 || year > new Date().getFullYear() + 1) { setFormError('The year is four digits, like 2022.'); return; }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) { setFormError('Seats is a whole number from 1 to 100.'); return; }
    // Only what was filled in is sent. The server puts a new vehicle in service: it reads no status.
    const body = { type: f.type, make: f.make.trim(), model: f.model.trim(), year, licensePlate: f.licensePlate.trim(), capacity };
    for (const k of ['color', 'driverName', 'driverPhone', 'imageUrl']) if (f[k].trim()) body[k] = f[k].trim();
    setBusy(true);
    try {
      await transitOpsApi.createVehicle(body);
      toast.go('Vehicle added');
      setVehicleForm(null);
      refresh();
    } catch (err) {
      setFormError(serverSaid(err, 'The vehicle could not be added.'));
    }
    setBusy(false);
  };

  const submitService = async (e) => {
    e.preventDefault();
    const f = serviceForm;
    const date = fromLocalInput(f.scheduledDate);
    if (!f.vehicleId || !date || !f.description.trim()) { setFormError('Choose the vehicle, the date, and say what is to be done.'); return; }
    const cost = f.cost.trim() || null;
    if (cost != null && !/^\d+(?:\.\d{1,2})?$/.test(cost)) { setFormError('Enter a cedi cost with up to two decimal places or leave it blank.'); return; }
    const body = { vehicleId: f.vehicleId, type: f.type, description: f.description.trim(), scheduledDate: date };
    if (cost != null) body.costGhs = cost;
    if (f.serviceProvider.trim()) body.serviceProvider = f.serviceProvider.trim();
    setBusy(true);
    try {
      await transitOpsApi.createMaintenance(body);
      toast.go('Service scheduled');
      setServiceForm(null);
      refresh();
    } catch (err) {
      setFormError(serverSaid(err, 'The service could not be scheduled.'));
    }
    setBusy(false);
  };

  const markDone = async (record) => {
    setWorkingOn(record.id);
    try {
      await transitOpsApi.updateMaintenance(record.id, { status: 'COMPLETED' });
      toast.go('Service marked done');
      refresh();
    } catch (err) {
      toast.stop(serverSaid(err, 'The service could not be updated.'));
    }
    setWorkingOn(null);
  };

  const setInService = async (v, inService) => {
    setWorkingOn(v.id);
    try {
      await transitOpsApi.updateVehicleStatus(v.id, inService ? 'ACTIVE' : 'INACTIVE');
      toast.go(inService ? 'Back in service' : 'Taken out of service');
      refresh();
    } catch (err) {
      toast.stop(serverSaid(err, 'The vehicle could not be updated.'));
    }
    setWorkingOn(null);
  };

  const openVehicleForm = () => { setVehicleForm(BLANK_VEHICLE); setFormError(''); };

  // ── what is shown ───────────────────────────────────────────────────────
  const loading = !ready || fleetQ.isLoading;
  const failed = isLost(fleetQ);
  const count = (key) => vehicles.filter((v) => readiness(v) === key).length;

  const board = () => {
    if (!ready) return <Skel style={{ height: 260 }} />;
    if (!mayView) return <NoRight what="the fleet" right="transit.fleet.view" />;
    if (isLost(fleetQ)) return <Card><LoadFailed query={fleetQ} subject="the fleet" /></Card>;
    if (fleetQ.isLoading) return <Skel style={{ height: 260 }} />;
    if (vehicles.length === 0) {
      return (
        <Card>
          <Empty
            icon={Bus}
            title="No vehicles yet"
            body="Add the first vehicle. Trips, drivers and cargo all start from one."
            action={mayManage ? <Button variant="primary" icon={Plus} onClick={openVehicleForm}>Add a vehicle</Button> : null}
          />
        </Card>
      );
    }
    if (shown.length === 0) return <Card><Empty icon={Bus} title="No vehicle matches these filters" body="Change a filter to see the rest." /></Card>;
    return (
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))' }}>
        {shown.map((v) => {
          const state = READINESS[readiness(v)];
          const next = pendingOf(v)[0];
          return (
            <Card key={v.id}>
              <CardBody style={{ display: 'grid', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="i-h3" style={{ overflowWrap: 'anywhere' }}>{vehicleName(v)}</div>
                    <div className="i-small">{v.licensePlate ? <Code>{v.licensePlate}</Code> : 'No licence plate'}</div>
                  </div>
                  <Tag tone={state.tone} mark={state.mark}>{state.label}</Tag>
                </div>
                {safeImageUrl(v.imageUrl) && (
                  <img
                    src={safeImageUrl(v.imageUrl)} alt={vehicleName(v)}
                    style={{ display: 'block', width: '100%', height: 120, objectFit: 'cover', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}
                  />
                )}
                <dl className="i-kv" style={{ gridTemplateColumns: 'minmax(96px, max-content) 1fr', gap: '8px 16px' }}>
                  <dt>Type</dt>
                  <dd>{humanize(v.type) || '—'}{v.year ? `, ${v.year}` : ''}{v.color ? `, ${v.color}` : ''}</dd>
                  <dt>Seats</dt>
                  <dd>{v.seatMap ? `${bookableCount(v.seatMap.layout)} on the grid (${toNum(v.capacity) ?? '—'} listed)` : `${toNum(v.capacity) ?? '—'}, no seat grid yet`}</dd>
                  <dt>Driver</dt>
                  <dd>{v.driverName || 'Unassigned'}{v.driverPhone ? `, ${v.driverPhone}` : ''}</dd>
                  <dt>Next service</dt>
                  <dd>{next ? `${when(next.scheduledDate)}` : 'None booked'}</dd>
                </dl>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
                  <Button size="sm" icon={Grid3x3} onClick={() => setSeatsFor({ scope, vehicle: v, revision: 0 })}>{mayManage ? 'Edit the seat grid' : 'View the seat grid'}</Button>
                  {mayManage && (
                    <Button size="sm" variant="ghost" icon={Power} busy={workingOn === v.id} onClick={() => setInService(v, !v.isActive)}>
                      {v.isActive ? 'Take out of service' : 'Put back in service'}
                    </Button>
                  )}
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>
    );
  };

  const journalButton = (r) => (
    <Button
      size="sm" variant="ghost" icon={History} onClick={() => setJournalFor(r)}
      aria-label={`Journal for ${r.vehicle?.licensePlate || vehicleName(r.vehicle)}: ${r.description}`}
    >
      Journal
    </Button>
  );

  const closed = () => {
    if (closedQ.isError) return <CardBody><LoadFailed query={closedQ} subject="the closed services" inline /></CardBody>;
    if (closedQ.isLoading) return <CardBody><Skel style={{ height: 96 }} /></CardBody>;
    if (!closedQ.data?.length) return <CardBody><p className="i-muted" style={{ margin: 0 }}>No service has been closed.</p></CardBody>;
    return (
      <CardBody>
        <div className="i-rows">
          {closedQ.data.map((r) => (
            <div key={r.id} className="i-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div className="i-row__main" style={{ gap: 4 }}>
                <span className="i-row__title">{r.vehicle ? plateOrName(r.vehicle) : '—'}</span>
                <div className="i-text" style={{ color: 'var(--text)' }}>{r.description}</div>
                <div className="i-row__meta">Completed {when(r.completedDate)}</div>
              </div>
              <div className="i-row__end">{journalButton(r)}</div>
            </div>
          ))}
        </div>
      </CardBody>
    );
  };

  const schedule = () => {
    if (!ready || !mayView) return null;
    if (isLost(fleetQ)) return <CardBody><LoadFailed query={fleetQ} subject="the service schedule" inline /></CardBody>;
    if (fleetQ.isLoading) return <CardBody><Skel style={{ height: 96 }} /></CardBody>;
    if (records.length === 0) return <CardBody><p className="i-muted" style={{ margin: 0 }}>No service is booked.</p></CardBody>;
    return (
      <CardBody>
        <div className="i-rows">
          {records.map((r) => (
            <div key={r.id} className="i-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div className="i-row__main" style={{ gap: 4 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <span className="i-row__title">{plateOrName(r.vehicle)}</span>
                  {r.status === 'IN_PROGRESS' && <Tag tone="hold">Under way</Tag>}
                  {isOverdueRecord(r, now) && <Tag tone="stop">Overdue</Tag>}
                  <Tag tone="neutral">{MAINT_LABEL[r.type] || humanize(r.type)}</Tag>
                </div>
                <div className="i-text" style={{ color: 'var(--text)' }}>{r.description}</div>
                <div className="i-row__meta" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                  <span>{when(r.scheduledDate)}</span>
                  {(toNum(r.cost) > 0 || toNum(r.costGhs) !== null) && <span className="i-num">{ghs(r.costGhs)}</span>}
                </div>
              </div>
              {mayMaintain && (
                <div className="i-row__end">
                  {journalButton(r)}
                  {!(r.journalVersion > 0) && (
                    <Button size="sm" icon={CheckCircle2} busy={workingOn === r.id} onClick={() => markDone(r)}>Mark done</Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </CardBody>
    );
  };

  return (
    <div>
      <PageHead
        title="Fleet"
        lede="Your vehicles, their seat grids, and what is due for service."
        actions={(
          <>
            {mayMaintain && <Button icon={Wrench} onClick={() => { setServiceForm(BLANK_SERVICE); setFormError(''); }} disabled={vehicles.length === 0}>Schedule a service</Button>}
            {mayManage && <Button variant="primary" icon={Plus} onClick={openVehicleForm}>Add a vehicle</Button>}
          </>
        )}
      />

      {(ready && mayView) && (
        <div className="i-stat-row">
          <StatCard label="Vehicles" icon={Bus} value={vehicles.length} loading={loading} failed={failed} />
          <StatCard label="Ready" icon={CheckCircle2} value={count('READY')} hint="In service, nothing due" loading={loading} failed={failed} />
          <StatCard label="Service booked" icon={CalendarCheck} value={count('BOOKED') + count('WORKSHOP')} hint="Booked or under way" loading={loading} failed={failed} />
          <StatCard label="Service overdue" icon={AlertTriangle} value={count('OVERDUE')} tone={count('OVERDUE') > 0 ? 'stop' : 'neutral'} loading={loading} failed={failed} />
        </div>
      )}

      <OutOfDate query={fleetQ} subject="The fleet" style={{ marginTop: 16 }} />

      {!failed && overdue.length > 0 && (
        <section className="i-section" style={{ marginTop: 24 }} data-testid="fleet-overdue">
          <Card>
            <CardHead>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={16} strokeWidth={1.75} style={{ color: 'var(--stop)' }} aria-hidden />
                Service overdue
              </span>
              <span className="i-count">{overdue.length}</span>
            </CardHead>
            <CardBody>
              <div className="i-rows">
                {overdue.map((r) => (
                  <div key={r.id} className="i-row">
                    <div className="i-row__main">
                      <div className="i-row__title">{plateOrName(r.vehicle)}</div>
                      <div className="i-row__meta">{r.description}, due {when(r.scheduledDate)}</div>
                    </div>
                    {mayMaintain && (
                      <div className="i-row__end">
                        <Button size="sm" busy={workingOn === r.id} onClick={() => markDone(r)}>Mark done</Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>
        </section>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start', marginTop: 32 }}>
        <section className="i-section" style={{ flex: '2 1 480px', minWidth: 0, marginTop: 0 }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">Vehicles</h2>
              <p className="i-section__lede">{fleetQ.data && !failed ? `${shown.length} of ${vehicles.length} shown` : '—'}</p>
            </div>
            <div className="i-toolbar">
              <div style={{ width: 150 }}>
                <Select
                  label="Type" value={filterType} onChange={(e) => setFilterType(e.target.value)} aria-label="Type"
                  options={[{ value: 'ALL', label: 'All types' }, ...types.map((t) => ({ value: t, label: humanize(t) }))]}
                />
              </div>
              <div style={{ width: 150 }}>
                <Select
                  label="State" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} aria-label="State"
                  options={[{ value: 'ALL', label: 'Every state' }, ...Object.entries(READINESS).map(([value, m]) => ({ value, label: m.label }))]}
                />
              </div>
            </div>
          </div>
          {board()}
        </section>

        <section className="i-section" style={{ flex: '1 1 300px', minWidth: 0, marginTop: 0 }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">Service schedule</h2>
              <p className="i-section__lede">What is booked, soonest first.</p>
            </div>
          </div>
          <Card>
            {schedule()}
          </Card>
          {ready && mayView && mayMaintain && (
            <>
              <div>
                <Button size="sm" variant="ghost" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
                  {showClosed ? 'Hide closed services' : 'Show closed services'}
                </Button>
              </div>
              {showClosed && <Card>{closed()}</Card>}
            </>
          )}
        </section>
      </div>

      {/* A new vehicle */}
      <Dialog open={Boolean(vehicleForm)} onClose={() => setVehicleForm(null)} title="Add a vehicle" width={520}>
        {vehicleForm && (
          <form onSubmit={submitVehicle} style={FORM}>
            {formError && <FormProblem>{formError}</FormProblem>}
            <div style={PAIR}>
              <Input label="Make" placeholder="Toyota" maxLength={100} value={vehicleForm.make} onChange={(e) => setVehicleForm({ ...vehicleForm, make: e.target.value })} />
              <Input label="Model" placeholder="Coaster" maxLength={100} value={vehicleForm.model} onChange={(e) => setVehicleForm({ ...vehicleForm, model: e.target.value })} />
            </div>
            <div style={PAIR}>
              <Input label="Year" type="number" placeholder="2024" value={vehicleForm.year} onChange={(e) => setVehicleForm({ ...vehicleForm, year: e.target.value })} />
              <Input label="Licence plate" placeholder="GR-1234-24" maxLength={20} value={vehicleForm.licensePlate} onChange={(e) => setVehicleForm({ ...vehicleForm, licensePlate: e.target.value })} />
            </div>
            <div style={PAIR}>
              <Select label="Type" value={vehicleForm.type} onChange={(e) => setVehicleForm({ ...vehicleForm, type: e.target.value })} options={VEHICLE_TYPES} />
              <Input label="Seats" type="number" min="1" max="100" placeholder="30" value={vehicleForm.capacity} onChange={(e) => setVehicleForm({ ...vehicleForm, capacity: e.target.value })} />
            </div>
            <Input label="Colour (optional)" placeholder="White with a gold stripe" maxLength={50} value={vehicleForm.color} onChange={(e) => setVehicleForm({ ...vehicleForm, color: e.target.value })} />
            <div style={PAIR}>
              <Input label="Driver (optional)" placeholder="Kwame Mensah" maxLength={100} value={vehicleForm.driverName} onChange={(e) => setVehicleForm({ ...vehicleForm, driverName: e.target.value })} />
              <Input label="Driver phone (optional)" placeholder="+233 24 123 4567" maxLength={20} value={vehicleForm.driverPhone} onChange={(e) => setVehicleForm({ ...vehicleForm, driverPhone: e.target.value })} />
            </div>
            <Input label="Photo address (optional)" placeholder="https://example.com/bus.jpg" value={vehicleForm.imageUrl} onChange={(e) => setVehicleForm({ ...vehicleForm, imageUrl: e.target.value })} />
            <p className="i-small" style={{ margin: 0 }}>A new vehicle starts in service. It can be taken out of service from its card.</p>
            <div style={FOOT}>
              <Button type="button" variant="ghost" onClick={() => setVehicleForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>Add vehicle</Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Service */}
      <Dialog open={Boolean(serviceForm)} onClose={() => setServiceForm(null)} title="Schedule a service" width={480}>
        {serviceForm && (
          <form onSubmit={submitService} style={FORM}>
            {formError && <FormProblem>{formError}</FormProblem>}
            <Select
              label="Vehicle" value={serviceForm.vehicleId} onChange={(e) => setServiceForm({ ...serviceForm, vehicleId: e.target.value })}
              options={[{ value: '', label: 'Select a vehicle...' }, ...vehicles.map((v) => ({ value: v.id, label: `${vehicleName(v)} (${v.licensePlate || 'no plate'})` }))]}
            />
            <div style={PAIR}>
              <Select label="Kind" value={serviceForm.type} onChange={(e) => setServiceForm({ ...serviceForm, type: e.target.value })} options={MAINT_TYPES} />
              <Input label="When" type="datetime-local" value={serviceForm.scheduledDate} onChange={(e) => setServiceForm({ ...serviceForm, scheduledDate: e.target.value })} />
            </div>
            <Input label="What is to be done" placeholder="Oil change, brake pads and filter check" maxLength={500} value={serviceForm.description} onChange={(e) => setServiceForm({ ...serviceForm, description: e.target.value })} />
            <div style={PAIR}>
              <Input label="Cost (GHS, optional)" type="number" min="0" step="0.01" inputMode="decimal" placeholder="150" value={serviceForm.cost} onChange={(e) => setServiceForm({ ...serviceForm, cost: e.target.value })} />
              <Input label="Workshop (optional)" maxLength={200} value={serviceForm.serviceProvider} onChange={(e) => setServiceForm({ ...serviceForm, serviceProvider: e.target.value })} />
            </div>
            <div style={FOOT}>
              <Button type="button" variant="ghost" onClick={() => setServiceForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>Schedule</Button>
            </div>
          </form>
        )}
      </Dialog>

      {journalFor && <MaintenanceJournal key={journalFor.id} record={journalFor} onClose={() => setJournalFor(null)} onChanged={refresh} />}
      {seatsFor?.scope === scope && mayView && !failed && (
        <VehicleSeatEditor key={seatsFor.revision} vehicle={seatsFor.vehicle} businessId={businessId}
          latest={vehicles.find((v) => v.id === seatsFor.vehicle.id) ?? null}
          canEdit={mayManage && rightsStatus === 'resolved' && !switching && Boolean(user?.id && businessId)}
          onClose={() => setSeatsFor(null)} onSaved={() => { refresh(); qc.invalidateQueries({ queryKey: ['seat-map'] }); }}
          onReload={reloadGrid} onConflict={() => fleetQ.refetch()} />
      )}
    </div>
  );
}
