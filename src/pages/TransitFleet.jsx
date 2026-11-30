/**
 * Fleet: the vehicles of a transit business, their seat grids and their service.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business-os/transit/fleet (transit.fleet.view) sends each vehicle with its own
 *     `pendingMaintenance` (SCHEDULED, IN_PROGRESS or OVERDUE records), so what is due is read from
 *     there: it needs no second right
 *   - a service record has `type` SCHEDULED | UNSCHEDULED | EMERGENCY and a `cost` (USDC);
 *     changing it needs transit.maintenance.manage
 *   - a new vehicle is always in service; PATCH .../vehicles/:id/status puts it in or out
 *   - the seat grid is PUT .../vehicles/:id/seat-map (transit.fleet.manage)
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bus, CalendarCheck, CheckCircle2, Grid3x3, Plus, Power, Wrench } from 'lucide-react';
import { transitOpsApi } from '@/lib/marketplaceApi';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { safeImageUrl } from '@/lib/safeUrl';
import VehicleSeatEditor from '@/components/transit/VehicleSeatEditor';
import { LoadFailed, NoRight } from '@/components/transit/TransitBits';
import {
  bookableCount, fromLocalInput, humanize, serverSaid, toNum, usd, useRights, vehicleName, when,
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

export default function TransitFleet() {
  const qc = useQueryClient();
  const { ready, can } = useRights();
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

  const fleetQ = useQuery({
    queryKey: ['transit-fleet'],
    queryFn: async () => {
      const answer = await transitOpsApi.fleet();
      if (!answer || !Array.isArray(answer.fleet)) throw new Error('The server answered the fleet in a shape this page does not know.');
      return answer.fleet;
    },
    enabled: ready && mayView,
  });
  const vehicles = fleetQ.data || [];
  const refresh = () => qc.invalidateQueries({ queryKey: ['transit-fleet'] });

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
    const cost = f.cost === '' ? null : Number(f.cost);
    if (cost != null && (!Number.isFinite(cost) || cost < 0)) { setFormError('The cost is an amount in USDC, or left empty.'); return; }
    const body = { vehicleId: f.vehicleId, type: f.type, description: f.description.trim(), scheduledDate: date };
    if (cost != null) body.cost = cost;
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

  // ── what is shown ───────────────────────────────────────────────────────
  const loading = !ready || fleetQ.isLoading;
  const failed = fleetQ.isError;
  const count = (key) => vehicles.filter((v) => readiness(v) === key).length;

  const board = () => {
    if (!ready) return <Skel style={{ height: 220 }} />;
    if (!mayView) return <NoRight what="the fleet" right="transit.fleet.view" />;
    if (fleetQ.isError) return <LoadFailed query={fleetQ} subject="the fleet" />;
    if (fleetQ.isLoading) return <Skel style={{ height: 220 }} />;
    if (vehicles.length === 0) {
      return (
        <Empty
          icon={Bus}
          title="No vehicles yet"
          body="Add the first vehicle. Trips, drivers and cargo all start from one."
          action={mayManage ? <Button variant="primary" icon={Plus} onClick={() => { setVehicleForm(BLANK_VEHICLE); setFormError(''); }}>Add vehicle</Button> : null}
        />
      );
    }
    if (shown.length === 0) return <Empty icon={Bus} title="No vehicle matches these filters" body="Change a filter to see the rest." />;
    return (
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))' }}>
        {shown.map((v) => {
          const state = READINESS[readiness(v)];
          const next = pendingOf(v)[0];
          return (
            <Card key={v.id}>
              <CardBody>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ font: '640 var(--t-md)/1.3 var(--font)', color: 'var(--text)' }}>{vehicleName(v)}</div>
                    <div style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--text-3)' }}>{v.licensePlate || 'No licence plate'}</div>
                  </div>
                  <Tag tone={state.tone}>{state.label}</Tag>
                </div>
                {safeImageUrl(v.imageUrl) && (
                  <img
                    src={safeImageUrl(v.imageUrl)} alt={vehicleName(v)}
                    style={{ width: '100%', height: 112, objectFit: 'cover', borderRadius: 'var(--r3)', margin: '12px 0 0', background: 'var(--surface-sunk)' }}
                  />
                )}
                <dl style={{ margin: '12px 0 0', display: 'grid', gap: 6, font: '400 var(--t-sm)/1.4 var(--font)' }}>
                  <Row label="Type">{humanize(v.type) || '—'}{v.year ? `, ${v.year}` : ''}{v.color ? `, ${v.color}` : ''}</Row>
                  <Row label="Seats">{v.seatMap ? `${bookableCount(v.seatMap.layout)} on the grid (${toNum(v.capacity) || 0} listed)` : `${toNum(v.capacity) || 0}, no seat grid yet`}</Row>
                  <Row label="Driver">{v.driverName || 'Unassigned'}{v.driverPhone ? `, ${v.driverPhone}` : ''}</Row>
                  <Row label="Next service">{next ? `${when(next.scheduledDate)}` : 'None booked'}</Row>
                </dl>
                <div style={{ display: 'flex', gap: 8, marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                  <Button size="sm" variant="outline" icon={Grid3x3} onClick={() => setSeatsFor(v)}>Seat grid</Button>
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

  return (
    <div>
      <PageHead
        title="Fleet"
        lede="Your vehicles, their seat grids, and what is due for service."
        actions={(
          <>
            {mayMaintain && <Button variant="outline" icon={Wrench} onClick={() => { setServiceForm(BLANK_SERVICE); setFormError(''); }} disabled={vehicles.length === 0}>Schedule service</Button>}
            {mayManage && <Button variant="primary" icon={Plus} onClick={() => { setVehicleForm(BLANK_VEHICLE); setFormError(''); }}>Add vehicle</Button>}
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

      {overdue.length > 0 && (
        <section className="i-section" style={{ marginTop: 22 }} data-testid="fleet-overdue">
          <Card>
            <CardHead>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--stop)' }}>
                <AlertTriangle size={15} /> Service overdue
              </span>
            </CardHead>
            <CardBody>
              <div style={{ display: 'grid', gap: 8 }}>
                {overdue.map((r) => (
                  <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div style={{ minWidth: 0, font: '400 var(--t-sm)/1.4 var(--font)' }}>
                      <strong>{r.vehicle.licensePlate || vehicleName(r.vehicle)}</strong>
                      <span style={{ color: 'var(--text-3)' }}>: {r.description}, due {when(r.scheduledDate)}</span>
                    </div>
                    {mayMaintain && <Button size="xs" variant="outline" busy={workingOn === r.id} onClick={() => markDone(r)}>Mark done</Button>}
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>
        </section>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 22, alignItems: 'flex-start', marginTop: 22 }}>
        <section className="i-section" style={{ flex: '2 1 480px', minWidth: 0, marginTop: 0 }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">Vehicles</h2>
              <p className="i-section__lede">{shown.length} of {vehicles.length} shown</p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Select
                value={filterType} onChange={(e) => setFilterType(e.target.value)} aria-label="Type"
                options={[{ value: 'ALL', label: 'All types' }, ...types.map((t) => ({ value: t, label: humanize(t) }))]}
              />
              <Select
                value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} aria-label="State"
                options={[{ value: 'ALL', label: 'Every state' }, ...Object.entries(READINESS).map(([value, m]) => ({ value, label: m.label }))]}
              />
            </div>
          </div>
          {board()}
        </section>

        <section className="i-section" style={{ flex: '1 1 280px', minWidth: 0, marginTop: 0 }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">Service schedule</h2>
              <p className="i-section__lede">What is booked, soonest first.</p>
            </div>
          </div>
          <Card>
            <CardBody>
              {!ready || !mayView ? null : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the service schedule" inline />
                : fleetQ.isLoading ? <Skel style={{ height: 80 }} />
                  : records.length === 0 ? <div style={{ font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-3)' }}>No service is booked.</div>
                    : (
                      <div style={{ display: 'grid', gap: 10 }}>
                        {records.map((r) => (
                          <div key={r.id} style={{ padding: 10, borderRadius: 'var(--r3)', background: 'var(--surface-sunk)', display: 'grid', gap: 6 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, font: '600 var(--t-sm)/1.3 var(--font)' }}>
                              <span>{r.vehicle.licensePlate || vehicleName(r.vehicle)}</span>
                              <span style={{ display: 'inline-flex', gap: 4 }}>
                                {r.status === 'IN_PROGRESS' && <Tag tone="hold">Under way</Tag>}
                                {isOverdueRecord(r, now) && <Tag tone="stop">Overdue</Tag>}
                                <Tag tone="neutral">{MAINT_LABEL[r.type] || humanize(r.type)}</Tag>
                              </span>
                            </div>
                            <div style={{ font: '400 var(--t-sm)/1.4 var(--font)', color: 'var(--text)' }}>{r.description}</div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>
                              <span>{when(r.scheduledDate)}</span>
                              {toNum(r.cost) > 0 && <span className="i-num">{usd(r.cost)} USDC</span>}
                            </div>
                            {mayMaintain && <Button size="xs" variant="outline" icon={CheckCircle2} busy={workingOn === r.id} onClick={() => markDone(r)}>Mark done</Button>}
                          </div>
                        ))}
                      </div>
                    )}
            </CardBody>
          </Card>
        </section>
      </div>

      {/* A new vehicle */}
      <Dialog open={Boolean(vehicleForm)} onClose={() => setVehicleForm(null)} title="Add a vehicle" width={520}>
        {vehicleForm && (
          <form onSubmit={submitVehicle} style={{ display: 'grid', gap: 12 }}>
            {formError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{formError}</div>}
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Make" placeholder="Toyota" maxLength={100} value={vehicleForm.make} onChange={(e) => setVehicleForm({ ...vehicleForm, make: e.target.value })} />
              <Input label="Model" placeholder="Coaster" maxLength={100} value={vehicleForm.model} onChange={(e) => setVehicleForm({ ...vehicleForm, model: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Year" type="number" placeholder="2024" value={vehicleForm.year} onChange={(e) => setVehicleForm({ ...vehicleForm, year: e.target.value })} />
              <Input label="Licence plate" placeholder="GR-1234-24" maxLength={20} value={vehicleForm.licensePlate} onChange={(e) => setVehicleForm({ ...vehicleForm, licensePlate: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Select label="Type" value={vehicleForm.type} onChange={(e) => setVehicleForm({ ...vehicleForm, type: e.target.value })} options={VEHICLE_TYPES} />
              <Input label="Seats" type="number" min="1" max="100" placeholder="30" value={vehicleForm.capacity} onChange={(e) => setVehicleForm({ ...vehicleForm, capacity: e.target.value })} />
            </div>
            <Input label="Colour (optional)" placeholder="White with a gold stripe" maxLength={50} value={vehicleForm.color} onChange={(e) => setVehicleForm({ ...vehicleForm, color: e.target.value })} />
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Driver (optional)" placeholder="Kwame Mensah" maxLength={100} value={vehicleForm.driverName} onChange={(e) => setVehicleForm({ ...vehicleForm, driverName: e.target.value })} />
              <Input label="Driver phone (optional)" placeholder="+233 24 123 4567" maxLength={20} value={vehicleForm.driverPhone} onChange={(e) => setVehicleForm({ ...vehicleForm, driverPhone: e.target.value })} />
            </div>
            <Input label="Photo address (optional)" placeholder="https://example.com/bus.jpg" value={vehicleForm.imageUrl} onChange={(e) => setVehicleForm({ ...vehicleForm, imageUrl: e.target.value })} />
            <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>A new vehicle starts in service. It can be taken out of service from its card.</div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setVehicleForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>Add vehicle</Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Service */}
      <Dialog open={Boolean(serviceForm)} onClose={() => setServiceForm(null)} title="Schedule service" width={480}>
        {serviceForm && (
          <form onSubmit={submitService} style={{ display: 'grid', gap: 12 }}>
            {formError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{formError}</div>}
            <Select
              label="Vehicle" value={serviceForm.vehicleId} onChange={(e) => setServiceForm({ ...serviceForm, vehicleId: e.target.value })}
              options={[{ value: '', label: 'Select a vehicle...' }, ...vehicles.map((v) => ({ value: v.id, label: `${vehicleName(v)} (${v.licensePlate || 'no plate'})` }))]}
            />
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Select label="Kind" value={serviceForm.type} onChange={(e) => setServiceForm({ ...serviceForm, type: e.target.value })} options={MAINT_TYPES} />
              <Input label="When" type="datetime-local" value={serviceForm.scheduledDate} onChange={(e) => setServiceForm({ ...serviceForm, scheduledDate: e.target.value })} />
            </div>
            <Input label="What is to be done" placeholder="Oil change, brake pads and filter check" maxLength={500} value={serviceForm.description} onChange={(e) => setServiceForm({ ...serviceForm, description: e.target.value })} />
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Cost (USDC, optional)" type="number" min="0" step="0.01" inputMode="decimal" placeholder="150" value={serviceForm.cost} onChange={(e) => setServiceForm({ ...serviceForm, cost: e.target.value })} />
              <Input label="Workshop (optional)" maxLength={200} value={serviceForm.serviceProvider} onChange={(e) => setServiceForm({ ...serviceForm, serviceProvider: e.target.value })} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setServiceForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>Schedule</Button>
            </div>
          </form>
        )}
      </Dialog>

      {seatsFor && <VehicleSeatEditor vehicle={seatsFor} canEdit={mayManage} onClose={() => setSeatsFor(null)} onSaved={refresh} />}
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <dt style={{ color: 'var(--text-3)' }}>{label}</dt>
      <dd style={{ margin: 0, color: 'var(--text)', textAlign: 'right', minWidth: 0, overflowWrap: 'anywhere' }}>{children}</dd>
    </div>
  );
}
