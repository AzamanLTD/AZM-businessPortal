/**
 * Trips: the departures of a transit business, their seats and fares, and the
 * route templates they are made from.
 *
 * What the server does (read, not guessed):
 *   - GET /api/marketplace/business/trips   { success, trips: [... vehicle, _count{bookings,seats}] }
 *     for the owner or staff holding transit.trips.view / .manage; an admin looking in is refused
 *   - POST/PATCH/DELETE on the same path: transit.trips.manage; a new trip is always SCHEDULED
 *   - POST /api/business-os/transit/trips/:id/cancel cancels AT ONCE and refunds paid fares
 *   - route templates (transit.trips.view / .manage): typicalDurationMins, defaultDepartureTimes;
 *     a template without a vehicle cannot make trips
 *   - a trip's seat map is its vehicle's (see components/transit/TripSeatMap.jsx)
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowUp, Armchair, Bus, CalendarClock, Clock, Pencil, Plus, Repeat, Trash2, Users, XCircle,
} from 'lucide-react';
import { transit as transitApi, transitOpsApi } from '@/lib/marketplaceApi';
import {
  Button, Card, CardBody, Dialog, Empty, Input, PageHead, Progress, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import TripSeatMap from '@/components/transit/TripSeatMap';
import { ConfirmDialog, LoadFailed, NoRight } from '@/components/transit/TransitBits';
import {
  fromLocalInput, isOpenTrip, OPEN_TRIP_STATUSES, serverSaid, sumOf, toLocalInput, toNum, tripStatus, TRIP_STATUS, usd, useRights, vehicleName, when,
} from '@/lib/transitView';
import { countText, TRIP_ANSWER_CAP, tripsByStatus } from '@/lib/todayFeeds';

const BLANK_TRIP = { routeName: '', origin: '', destination: '', departureAt: '', arrivalAt: '', fareUsdc: '', vehicleId: '', status: 'SCHEDULED' };
const BLANK_TEMPLATE = { name: '', origin: '', destination: '', typicalFareUsdc: '', typicalDurationMins: '', departureTimes: '', vehicleId: '' };
// Cancelling has its own step (it refunds); every other word is for the edit form.
const EDIT_STATUSES = ['SCHEDULED', 'BOARDING', 'DELAYED', 'DEPARTED', 'COMPLETED'];

const SORTS = {
  route: (t) => String(t.routeName || '').toLowerCase(),
  departure: (t) => new Date(t.departureAt).getTime(),
  seats: (t) => toNum(t._count?.seats) || 0,
  fare: (t) => toNum(t.fareUsdc) || 0,
  status: (t) => tripStatus(t.status).label,
};

const asList = (answer, key, what) => {
  if (!answer || !Array.isArray(answer[key])) throw new Error(`The server answered ${what} in a shape this page does not know.`);
  return answer[key];
};

export default function TransitTrips() {
  const qc = useQueryClient();
  const { isAdminView } = useAuth();
  const { ready, can } = useRights();
  const mayList = can(['transit.trips.view', 'transit.trips.manage']);
  const mayManage = can('transit.trips.manage');
  const mayEditTrips = mayManage && !isAdminView; // the trip routes find the business from the caller's own user
  const mayFleet = can('transit.fleet.view');
  const mayEditSeats = can('transit.fleet.manage') && !isAdminView;

  const [sort, setSort] = useState({ key: 'departure', dir: 'asc' });
  const [form, setForm] = useState(null);           // null | 'create' | the trip being edited
  const [fields, setFields] = useState(BLANK_TRIP);
  const [formError, setFormError] = useState('');
  const [seatsFor, setSeatsFor] = useState(null);
  const [cancelFor, setCancelFor] = useState(null);
  const [deleteFor, setDeleteFor] = useState(null);
  const [delayFor, setDelayFor] = useState(null);
  const [eta, setEta] = useState('');
  const [delayError, setDelayError] = useState('');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateForm, setTemplateForm] = useState(null); // null | fields
  const [templateError, setTemplateError] = useState('');
  const [deleteTemplate, setDeleteTemplate] = useState(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [gen, setGen] = useState({ templateId: '', startDate: '', daysAhead: '7' });
  const [genError, setGenError] = useState('');

  const tripsQ = useQuery({
    queryKey: ['transit-trips'],
    queryFn: async () => asList(await transitApi.list(), 'trips', 'the trip list'),
    enabled: ready && !isAdminView && mayList,
  });
  const trips = tripsQ.data || [];
  // The server sends 100 trips at most. A full list may not be all of them:
  // its length is then "100+", and the open trips (and their seats) are asked
  // for by status rather than counted from the 100 rows that came back.
  const listCapped = trips.length >= TRIP_ANSWER_CAP;
  const openQ = useQuery({
    queryKey: ['transit-trips', 'open'],
    queryFn: () => tripsByStatus(transitApi.list, OPEN_TRIP_STATUSES),
    enabled: ready && !isAdminView && mayList && listCapped,
  });

  const fleetQ = useQuery({
    queryKey: ['fleet-vehicles'],
    queryFn: async () => asList(await transitOpsApi.fleet(), 'fleet', 'the fleet'),
    enabled: ready && mayFleet && (form === 'create' || Boolean(templateForm)),
  });
  const vehicles = fleetQ.data || [];
  const vehicleOptions = [
    { value: '', label: 'Select a vehicle...' },
    ...vehicles.map((v) => ({
      value: v.id,
      label: `${vehicleName(v)} (${v.licensePlate || 'no plate'}, ${v.capacity} seats)${v.isActive ? '' : ', out of service'}`,
    })),
  ];

  const templatesQ = useQuery({
    queryKey: ['route-templates'],
    queryFn: async () => asList(await transitOpsApi.routeTemplates(), 'templates', 'the route templates'),
    enabled: ready && mayList && (templatesOpen || generateOpen),
  });
  const templates = templatesQ.data || [];

  const refreshTrips = () => qc.invalidateQueries({ queryKey: ['transit-trips'] });

  // ── trips ───────────────────────────────────────────────────────────────
  const closeForm = () => { setForm(null); setFormError(''); };
  const openCreate = () => { setFields(BLANK_TRIP); setFormError(''); setForm('create'); };
  const openEdit = (t) => {
    setFields({
      routeName: t.routeName || '', origin: t.origin || '', destination: t.destination || '',
      departureAt: toLocalInput(t.departureAt), arrivalAt: toLocalInput(t.arrivalAt),
      fareUsdc: toNum(t.fareUsdc) == null ? '' : String(toNum(t.fareUsdc)), vehicleId: t.vehicleId || t.vehicle?.id || '', status: t.status || 'SCHEDULED',
    });
    setFormError('');
    setForm(t);
  };

  const saveTrip = useMutation({
    mutationFn: ({ trip, body }) => (trip === 'create' ? transitApi.create(body) : transitApi.update(trip.id, body)),
    onSuccess: (_, { trip }) => { toast.go(trip === 'create' ? 'Trip created' : 'Trip updated'); refreshTrips(); closeForm(); },
    onError: (e) => setFormError(serverSaid(e, 'The trip could not be saved.')),
  });

  const submitTrip = (e) => {
    e.preventDefault();
    const f = fields;
    if (!f.routeName.trim() || !f.origin.trim() || !f.destination.trim() || !f.departureAt) { setFormError('Fill in the route, where it starts and ends, and when it leaves.'); return; }
    const fare = Number(f.fareUsdc);
    if (!Number.isFinite(fare) || fare <= 0) { setFormError('The fare must be more than 0 USDC.'); return; }
    const departureAt = fromLocalInput(f.departureAt);
    const arrivalAt = f.arrivalAt ? fromLocalInput(f.arrivalAt) : null;
    if (!departureAt) { setFormError('That departure time is not a date.'); return; }
    if (arrivalAt && new Date(arrivalAt) <= new Date(departureAt)) { setFormError('It should arrive after it leaves.'); return; }
    if (form === 'create') {
      if (!f.vehicleId) { setFormError('Choose the vehicle that runs this trip.'); return; }
      // A new trip is always SCHEDULED: the server does not read a status on create.
      saveTrip.mutate({ trip: 'create', body: { vehicleId: f.vehicleId, routeName: f.routeName.trim(), origin: f.origin.trim(), destination: f.destination.trim(), departureAt, arrivalAt, fareUsdc: fare } });
      return;
    }
    // On an edit, only what changed is sent: a departure sent unchanged is still checked against the clock.
    const body = {};
    if (f.routeName.trim() !== form.routeName) body.routeName = f.routeName.trim();
    if (f.origin.trim() !== form.origin) body.origin = f.origin.trim();
    if (f.destination.trim() !== form.destination) body.destination = f.destination.trim();
    if (f.departureAt !== toLocalInput(form.departureAt)) body.departureAt = departureAt;
    if (f.arrivalAt !== toLocalInput(form.arrivalAt)) body.arrivalAt = arrivalAt;
    if (fare !== toNum(form.fareUsdc)) body.fareUsdc = fare;
    if (f.status !== form.status) body.status = f.status;
    if (Object.keys(body).length === 0) { closeForm(); return; }
    saveTrip.mutate({ trip: form, body });
  };

  const removeTrip = useMutation({
    mutationFn: (id) => transitApi.remove(id),
    onSuccess: () => { toast.go('Trip deleted'); setDeleteFor(null); refreshTrips(); },
    onError: (e) => { toast.stop(serverSaid(e, 'The trip could not be deleted.')); setDeleteFor(null); },
  });

  // Cancelling refunds every paid fare and cannot be taken back, so it is asked first and only then done.
  const cancelTrip = useMutation({
    mutationFn: (id) => transitOpsApi.cancelTrip(id),
    onSuccess: (answer) => { toast.go(answer?.message || 'Trip cancelled'); setCancelFor(null); refreshTrips(); },
    onError: (e) => { toast.stop(serverSaid(e, 'The trip could not be cancelled.')); refreshTrips(); },
  });

  const openDelay = (t) => {
    setDelayFor(t);
    setDelayError('');
    const base = t.arrivalAt ? new Date(new Date(t.arrivalAt).getTime() + 30 * 60_000).toISOString() : '';
    setEta(toLocalInput(base));
  };
  const delayTrip = useMutation({
    mutationFn: ({ id, arrivalAt }) => transitApi.update(id, { status: 'DELAYED', arrivalAt }),
    onSuccess: () => { toast.go('Trip marked delayed'); setDelayFor(null); refreshTrips(); },
    onError: (e) => setDelayError(serverSaid(e, 'The delay could not be saved.')),
  });
  const submitDelay = (e) => {
    e.preventDefault();
    const arrivalAt = fromLocalInput(eta);
    if (!arrivalAt) { setDelayError('Say when it is now expected to arrive.'); return; }
    if (new Date(arrivalAt) <= new Date(delayFor.departureAt)) { setDelayError('It cannot arrive before it leaves.'); return; }
    delayTrip.mutate({ id: delayFor.id, arrivalAt });
  };

  // ── templates ───────────────────────────────────────────────────────────
  const saveTemplate = useMutation({
    mutationFn: (body) => transitOpsApi.createRouteTemplate(body),
    onSuccess: () => { toast.go('Route template created'); setTemplateForm(null); qc.invalidateQueries({ queryKey: ['route-templates'] }); },
    onError: (e) => setTemplateError(serverSaid(e, 'The template could not be saved.')),
  });
  const submitTemplate = (e) => {
    e.preventDefault();
    const t = templateForm;
    if (!t.name.trim() || !t.origin.trim() || !t.destination.trim()) { setTemplateError('Name the template and say where it starts and ends.'); return; }
    const fare = Number(t.typicalFareUsdc);
    if (!Number.isFinite(fare) || fare <= 0) { setTemplateError('The fare must be more than 0 USDC.'); return; }
    const mins = t.typicalDurationMins === '' ? null : Number(t.typicalDurationMins);
    if (mins != null && (!Number.isInteger(mins) || mins <= 0)) { setTemplateError('The journey time is a whole number of minutes.'); return; }
    const times = t.departureTimes.split(',').map((x) => x.trim()).filter(Boolean);
    if (times.length === 0 || times.some((x) => !/^\d{1,2}:\d{2}$/.test(x))) { setTemplateError('Departure times are written like 08:00, 14:00.'); return; }
    if (!t.vehicleId) { setTemplateError('Choose the vehicle: trips cannot be made from a template without one.'); return; }
    saveTemplate.mutate({
      name: t.name.trim(), origin: t.origin.trim(), destination: t.destination.trim(), typicalFareUsdc: fare,
      ...(mins != null ? { typicalDurationMins: mins } : {}), defaultDepartureTimes: times, vehicleId: t.vehicleId,
    });
  };
  const dropTemplate = useMutation({
    mutationFn: (id) => transitOpsApi.deleteRouteTemplate(id),
    onSuccess: () => { toast.go('Route template deleted'); setDeleteTemplate(null); qc.invalidateQueries({ queryKey: ['route-templates'] }); },
    onError: (e) => { toast.stop(serverSaid(e, 'The template could not be deleted.')); setDeleteTemplate(null); },
  });
  const generate = useMutation({
    mutationFn: (body) => transitOpsApi.generateTrips(body),
    onSuccess: (answer) => { toast.go(`${answer?.count ?? 0} trips made`); setGenerateOpen(false); refreshTrips(); },
    onError: (e) => setGenError(serverSaid(e, 'The trips could not be made.')),
  });
  const submitGenerate = (e) => {
    e.preventDefault();
    const days = Number(gen.daysAhead);
    if (!gen.templateId || !gen.startDate) { setGenError('Choose a template and the first day.'); return; }
    if (!Number.isInteger(days) || days < 1 || days > 31) { setGenError('Days is a whole number from 1 to 31.'); return; }
    generate.mutate({ templateId: gen.templateId, startDate: new Date(gen.startDate).toISOString(), daysAhead: days });
  };

  // ── what is shown ───────────────────────────────────────────────────────
  const sorted = [...trips].sort((a, b) => {
    const x = SORTS[sort.key](a); const y = SORTS[sort.key](b);
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.dir === 'asc' ? 1 : -1);
  });
  // Exact from the whole list when it is all of them; else from the by-status answer.
  const openAnswer = listCapped ? openQ.data : null;
  const openUnreadable = listCapped && openAnswer && !Array.isArray(openAnswer.trips);
  const open = listCapped ? (openAnswer?.trips || []) : trips.filter((t) => isOpenTrip(t.status));
  const openCapped = listCapped && Boolean(openAnswer?.capped);
  const sortHead = (key, label, numeric) => (
    <th data-numeric={numeric || undefined} aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button" className="i-btn i-btn--ghost i-btn--xs"
        onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))}
      >
        {label}{sort.key === key && (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
      </button>
    </th>
  );
  const listNotAvailable = tripsQ.error?.statusCode === 404;

  const figures = () => {
    if (isAdminView) return <OwnerOnlyRefusal label="Trip figures and the trip list" testId="transit-kpis-owner-only" />;
    if (!ready) return null;
    if (!mayList) return null;
    const loading = tripsQ.isLoading;
    const failed = tripsQ.isError;
    const openLoading = loading || (listCapped && openQ.isLoading);
    const openFailed = failed || (listCapped && (openQ.isError || openUnreadable));
    const atLeast = openCapped ? 'At least ' : '';
    return (
      <div className="i-stat-row">
        <StatCard label="Trips" icon={Bus} testId="trips-count" value={countText(trips.length, listCapped)}
          hint={listCapped ? 'The server sends 100 at most; there are more' : 'On the list below'} loading={loading} failed={failed} />
        <StatCard label="Open" icon={Clock} testId="trips-open" value={countText(open.length, openCapped)}
          hint={openCapped ? 'Scheduled, boarding or delayed · at least: the server sent 100 of a status' : 'Scheduled, boarding or delayed'} loading={openLoading} failed={openFailed} />
        <StatCard label="Seats taken" icon={Users} testId="trips-seats-taken" value={`${atLeast}${sumOf(open, (t) => t._count?.seats)}`} hint="On open trips" loading={openLoading} failed={openFailed} />
        <StatCard label="Seats left" icon={Armchair} testId="trips-seats-left" value={`${atLeast}${sumOf(open, (t) => t.availableSeats)}`} hint="On open trips, as the server counts them" loading={openLoading} failed={openFailed} />
      </div>
    );
  };

  const table = () => {
    if (isAdminView) return <OwnerOnlyRefusal label="The trip list" testId="transit-trips-owner-only" />;
    if (!ready) return <Skel style={{ height: 240 }} />;
    if (!mayList) return <NoRight what="trips" right="transit.trips.view" />;
    if (tripsQ.isError) return <LoadFailed query={tripsQ} subject="the trip list" unavailable />;
    if (tripsQ.isLoading) return <Skel style={{ height: 240 }} />;
    if (trips.length === 0) {
      return (
        <Empty
          icon={Bus}
          title="No trips scheduled"
          body="Make trips from a route template, or schedule one by hand."
          action={mayEditTrips ? <Button variant="primary" icon={Plus} onClick={openCreate}>New trip</Button> : null}
        />
      );
    }
    return (
      <Card flush>
        {listCapped && (
          <p data-testid="trips-list-capped" role="status" style={{ margin: 0, padding: '10px 14px', font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>
            The server sent its first 100 trips; there are more it did not send.
          </p>
        )}
        <div style={{ overflowX: 'auto' }}>
          <table className="i-table">
            <thead>
              <tr>
                {sortHead('route', 'Route')}
                {sortHead('departure', 'Departure')}
                <th>Vehicle</th>
                {sortHead('seats', 'Seats', true)}
                {sortHead('fare', 'Fare', true)}
                {sortHead('status', 'Status')}
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((t) => {
                const taken = toNum(t._count?.seats) || 0;
                const capacity = toNum(t.vehicle?.capacity);
                const status = tripStatus(t.status);
                const openTrip = isOpenTrip(t.status);
                return (
                  <tr key={t.id}>
                    <td>
                      <div style={{ font: '600 var(--t-sm)/1.3 var(--font)', color: 'var(--text)' }}>{t.routeName}</div>
                      <div style={{ font: '400 var(--t-xs)/1.3 var(--font)', color: 'var(--text-3)' }}>{t.origin} to {t.destination}</div>
                    </td>
                    <td>
                      <div>{when(t.departureAt)}</div>
                      {t.arrivalAt && <div style={{ font: '400 var(--t-xs)/1.3 var(--font)', color: 'var(--text-3)' }}>Arrives {when(t.arrivalAt)}</div>}
                    </td>
                    <td>
                      <div>{vehicleName(t.vehicle)}</div>
                      <div style={{ font: '400 var(--t-xs)/1.3 var(--font)', color: 'var(--text-3)' }}>{t.vehicle?.licensePlate || 'No plate'}</div>
                    </td>
                    <td data-numeric style={{ minWidth: 96 }}>
                      <div className="i-num">{taken}{capacity ? ` / ${capacity}` : ''}</div>
                      {capacity ? <Progress value={taken} max={capacity} tone={taken >= capacity ? 'stop' : taken / capacity > 0.8 ? 'hold' : 'accent'} /> : null}
                    </td>
                    <td data-numeric className="i-num">{usd(t.fareUsdc)}</td>
                    <td><Tag tone={status.tone}>{status.label}</Tag></td>
                    <td>
                      <div style={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
                        <Button variant="ghost" size="xs" iconOnly icon={Armchair} aria-label={`Seats of ${t.routeName}`} title="Seats" onClick={() => setSeatsFor(t)} />
                        {mayEditTrips && openTrip && <Button variant="ghost" size="xs" iconOnly icon={Clock} aria-label={`Mark ${t.routeName} delayed`} title="Mark delayed" onClick={() => openDelay(t)} />}
                        {mayEditTrips && t.status !== 'CANCELLED' && <Button variant="ghost" size="xs" iconOnly icon={Pencil} aria-label={`Edit ${t.routeName}`} title="Edit" onClick={() => openEdit(t)} />}
                        {mayManage && openTrip && <Button variant="ghost" size="xs" iconOnly icon={XCircle} aria-label={`Cancel ${t.routeName}`} title="Cancel trip" onClick={() => setCancelFor(t)} />}
                        {mayEditTrips && <Button variant="ghost" size="xs" iconOnly icon={Trash2} aria-label={`Delete ${t.routeName}`} title={taken > 0 ? 'Has bookings: cancel it instead' : 'Delete'} disabled={taken > 0} onClick={() => setDeleteFor(t)} />}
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
  };

  const templatesBody = () => {
    if (!mayList) return <NoRight what="route templates" right="transit.trips.view" />;
    if (templatesQ.isError) return <LoadFailed query={templatesQ} subject="the route templates" inline />;
    if (templatesQ.isLoading) return <Skel style={{ height: 90 }} />;
    if (templates.length === 0) return <Empty title="No route templates" body="A template holds a route, a fare, a vehicle and its departure times, and makes a run of trips in one go." />;
    return (
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))' }}>
        {templates.map((t) => (
          <Card key={t.id}>
            <CardBody>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ font: '620 var(--t-sm)/1.3 var(--font)', color: 'var(--text)' }}>{t.name}</div>
                  <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>{t.origin} to {t.destination}</div>
                </div>
                {mayManage && <Button variant="ghost" size="xs" iconOnly icon={Trash2} aria-label={`Delete template ${t.name}`} onClick={() => setDeleteTemplate(t)} />}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, font: '500 var(--t-xs)/1.4 var(--font)', color: 'var(--text-2)' }}>
                <span>{t.typicalDurationMins ? `About ${t.typicalDurationMins} min` : 'Journey time not set'}</span>
                <span className="i-num">{usd(t.typicalFareUsdc)} USDC</span>
              </div>
              <div style={{ marginTop: 8, font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>
                {Array.isArray(t.defaultDepartureTimes) && t.defaultDepartureTimes.length ? `Leaves at ${t.defaultDepartureTimes.join(', ')}` : 'Departure times not set (07:00 is used)'}
              </div>
              <div style={{ marginTop: 8 }}>
                {t.vehicle
                  ? <Tag tone="neutral">{vehicleName(t.vehicle)}{t.vehicle.licensePlate ? `, ${t.vehicle.licensePlate}` : ''}</Tag>
                  : <Tag tone="hold">No vehicle: it cannot make trips</Tag>}
              </div>
            </CardBody>
          </Card>
        ))}
      </div>
    );
  };

  return (
    <div>
      <PageHead
        title="Trips"
        lede="Departures with their seats and fares, and the route templates they are made from."
        actions={(
          <>
            <Button variant="outline" icon={Repeat} onClick={() => setTemplatesOpen((v) => !v)}>
              {templatesOpen ? 'Hide route templates' : 'Route templates'}
            </Button>
            {mayEditTrips && <Button variant="primary" icon={Plus} onClick={openCreate}>New trip</Button>}
          </>
        )}
      />

      {figures()}

      {templatesOpen && (
        <section className="i-section" style={{ marginTop: 22 }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">Route templates</h2>
              <p className="i-section__lede">A route, fare, vehicle and departure times, kept to make trips from.</p>
            </div>
            {mayManage && (
              <div style={{ display: 'flex', gap: 8 }}>
                <Button size="sm" variant="outline" icon={CalendarClock} onClick={() => { setGen({ templateId: '', startDate: '', daysAhead: '7' }); setGenError(''); setGenerateOpen(true); }}>Make trips from a template</Button>
                <Button size="sm" variant="primary" icon={Plus} onClick={() => { setTemplateForm(BLANK_TEMPLATE); setTemplateError(''); }}>New template</Button>
              </div>
            )}
          </div>
          {templatesBody()}
        </section>
      )}

      <section className="i-section" style={{ marginTop: 22 }}>
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Departures</h2>
            <p className="i-section__lede">{listNotAvailable ? 'The server cannot send the list yet.' : 'Open a trip\'s seats, mark it late, change it, or cancel it.'}</p>
          </div>
        </div>
        {table()}
      </section>

      {/* A trip: new, or an edit */}
      <Dialog open={Boolean(form)} onClose={closeForm} title={form === 'create' ? 'New trip' : 'Edit trip'} width={520}>
        <form onSubmit={submitTrip} style={{ display: 'grid', gap: 12 }}>
          {formError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{formError}</div>}
          <Input label="Route name" placeholder="Accra - Kumasi Express" value={fields.routeName} onChange={(e) => setFields({ ...fields, routeName: e.target.value })} />
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="From" placeholder="Accra Neoplan Station" value={fields.origin} onChange={(e) => setFields({ ...fields, origin: e.target.value })} />
            <Input label="To" placeholder="Kumasi Asafo Terminal" value={fields.destination} onChange={(e) => setFields({ ...fields, destination: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Leaves" type="datetime-local" value={fields.departureAt} onChange={(e) => setFields({ ...fields, departureAt: e.target.value })} />
            <Input label="Arrives (optional)" type="datetime-local" value={fields.arrivalAt} onChange={(e) => setFields({ ...fields, arrivalAt: e.target.value })} />
          </div>
          <Input label="Fare (USDC)" type="number" min="0" step="0.01" inputMode="decimal" placeholder="15.00" value={fields.fareUsdc} onChange={(e) => setFields({ ...fields, fareUsdc: e.target.value })} />
          {form === 'create' ? (
            !mayFleet ? <NoRight what="the vehicles" right="transit.fleet.view" />
              : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the vehicles" inline />
                : fleetQ.isLoading ? <Skel style={{ height: 36 }} />
                  : vehicles.length === 0
                    ? <div style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--hold)' }}>Add a vehicle under Fleet first: a trip needs one.</div>
                    : <Select label="Vehicle" value={fields.vehicleId} onChange={(e) => setFields({ ...fields, vehicleId: e.target.value })} options={vehicleOptions} />
          ) : (
            <>
              <div style={{ font: '400 var(--t-sm)/1.4 var(--font)', color: 'var(--text-2)' }}>
                Vehicle (fixed once the trip is made): <strong>{vehicleName(form?.vehicle)}</strong>{form?.vehicle?.licensePlate ? `, ${form.vehicle.licensePlate}` : ''}
              </div>
              <Select
                label="Status"
                value={fields.status}
                onChange={(e) => setFields({ ...fields, status: e.target.value })}
                options={[...new Set([...EDIT_STATUSES, form?.status].filter(Boolean))].map((s) => ({ value: s, label: TRIP_STATUS[s]?.label || s }))}
              />
            </>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <Button type="button" variant="ghost" onClick={closeForm}>Cancel</Button>
            <Button type="submit" variant="primary" busy={saveTrip.isPending}>{form === 'create' ? 'Create trip' : 'Save changes'}</Button>
          </div>
        </form>
      </Dialog>

      {/* Delay */}
      <Dialog open={Boolean(delayFor)} onClose={() => setDelayFor(null)} title="Mark trip delayed" width={440}>
        <form onSubmit={submitDelay} style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' }}>
            {delayFor?.routeName} leaves {when(delayFor?.departureAt)}. The trip shows as delayed with its new arrival time.
          </p>
          {delayError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{delayError}</div>}
          <Input label="Now expected to arrive" type="datetime-local" value={eta} onChange={(e) => setEta(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setDelayFor(null)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={delayTrip.isPending}>Mark delayed</Button>
          </div>
        </form>
      </Dialog>

      {/* Cancel: asked first, done on confirm */}
      <ConfirmDialog
        open={Boolean(cancelFor)}
        title="Cancel this trip?"
        confirmLabel="Cancel the trip and refund"
        cancelLabel="Keep the trip"
        danger
        busy={cancelTrip.isPending}
        onClose={() => setCancelFor(null)}
        onConfirm={() => cancelTrip.mutate(cancelFor.id)}
      >
        <p style={{ margin: 0 }}>
          <strong>{cancelFor?.routeName}</strong>, leaving {when(cancelFor?.departureAt)}, has {toNum(cancelFor?._count?.bookings) || 0} booking(s)
          holding {toNum(cancelFor?._count?.seats) || 0} seat(s).
        </p>
        <p style={{ margin: 0 }}>Cancelling cancels every active booking and refunds the fares passengers have paid. It cannot be undone.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(deleteFor)}
        title="Delete this trip?"
        confirmLabel="Delete trip"
        cancelLabel="Keep the trip"
        danger
        busy={removeTrip.isPending}
        onClose={() => setDeleteFor(null)}
        onConfirm={() => removeTrip.mutate(deleteFor.id)}
      >
        <p style={{ margin: 0 }}><strong>{deleteFor?.routeName}</strong> has no bookings, so it is removed entirely. This cannot be undone.</p>
      </ConfirmDialog>

      {/* Templates */}
      <Dialog open={Boolean(templateForm)} onClose={() => setTemplateForm(null)} title="New route template" width={520}>
        {templateForm && (
          <form onSubmit={submitTemplate} style={{ display: 'grid', gap: 12 }}>
            {templateError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{templateError}</div>}
            <Input label="Template name" placeholder="Accra - Kumasi Daily" value={templateForm.name} onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })} />
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="From" placeholder="Accra" value={templateForm.origin} onChange={(e) => setTemplateForm({ ...templateForm, origin: e.target.value })} />
              <Input label="To" placeholder="Kumasi" value={templateForm.destination} onChange={(e) => setTemplateForm({ ...templateForm, destination: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Fare (USDC)" type="number" min="0" step="0.01" inputMode="decimal" placeholder="25" value={templateForm.typicalFareUsdc} onChange={(e) => setTemplateForm({ ...templateForm, typicalFareUsdc: e.target.value })} />
              <Input label="Journey time (minutes)" type="number" min="1" placeholder="240" value={templateForm.typicalDurationMins} onChange={(e) => setTemplateForm({ ...templateForm, typicalDurationMins: e.target.value })} />
            </div>
            <Input label="Departure times" hint="Separated by commas" placeholder="08:00, 14:00, 19:30" value={templateForm.departureTimes} onChange={(e) => setTemplateForm({ ...templateForm, departureTimes: e.target.value })} />
            {!mayFleet ? <NoRight what="the vehicles" right="transit.fleet.view" />
              : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the vehicles" inline />
                : fleetQ.isLoading ? <Skel style={{ height: 36 }} />
                  : <Select label="Vehicle" value={templateForm.vehicleId} onChange={(e) => setTemplateForm({ ...templateForm, vehicleId: e.target.value })} options={vehicleOptions} />}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setTemplateForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={saveTemplate.isPending}>Create template</Button>
            </div>
          </form>
        )}
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTemplate)}
        title="Delete this template?"
        confirmLabel="Delete template"
        cancelLabel="Keep it"
        danger
        busy={dropTemplate.isPending}
        onClose={() => setDeleteTemplate(null)}
        onConfirm={() => dropTemplate.mutate(deleteTemplate.id)}
      >
        <p style={{ margin: 0 }}><strong>{deleteTemplate?.name}</strong> is removed. Trips already made from it stay.</p>
      </ConfirmDialog>

      <Dialog open={generateOpen} onClose={() => setGenerateOpen(false)} title="Make trips from a template" width={460}>
        <form onSubmit={submitGenerate} style={{ display: 'grid', gap: 12 }}>
          {genError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{genError}</div>}
          {templatesQ.isError ? <LoadFailed query={templatesQ} subject="the route templates" inline /> : (
            <Select
              label="Template"
              value={gen.templateId}
              onChange={(e) => setGen({ ...gen, templateId: e.target.value })}
              options={[{ value: '', label: 'Select a template...' }, ...templates.filter((t) => t.vehicleId).map((t) => ({ value: t.id, label: t.name }))]}
            />
          )}
          {templates.some((t) => !t.vehicleId) && (
            <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>
              Templates without a vehicle are not listed: trips cannot be made from them.
            </div>
          )}
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="First day" type="date" value={gen.startDate} onChange={(e) => setGen({ ...gen, startDate: e.target.value })} />
            <Input label="Days" type="number" min="1" max="31" value={gen.daysAhead} onChange={(e) => setGen({ ...gen, daysAhead: e.target.value })} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setGenerateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={generate.isPending}>Make trips</Button>
          </div>
        </form>
      </Dialog>

      {seatsFor && <TripSeatMap trip={seatsFor} canEdit={mayEditSeats} onClose={() => setSeatsFor(null)} />}
    </div>
  );
}
