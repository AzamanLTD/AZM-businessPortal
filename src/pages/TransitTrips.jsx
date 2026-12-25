/**
 * Trips: the departures of a transit business, their seats and fares, and the
 * route templates they are made from.
 *
 * What the server does (read, not guessed):
 *   - GET /api/marketplace/business/trips   { success, trips: [... vehicle, _count{bookings,seats}] }
 *     for the owner or staff holding transit.trips.view / .manage; an admin looking in is refused
 *   - POST/PATCH/DELETE on the same path: transit.trips.manage; a new trip is always SCHEDULED
 *   - POST /api/business-os/transit/trips/:id/cancel cancels AT ONCE and refunds paid fares
 *   - POST /api/business-os/transit/trips/:id/status { status, minutes, reason, eventId }: boarding,
 *     a delay (minutes late and why), departed, arrived, in that order (transit.trips.manage or the
 *     crew's transit.manifests.manage); the server tells every passenger and answers passengersTold.
 *     The status is no longer set from the edit form.
 *   - GET  /api/business-os/transit/trips/:id/report: seats (capacity, sold, app, counter, boarded,
 *     not boarded), and cedis sold, released, held and taken in cash. A figure the server does not
 *     know is null (a booking with no cedi amount, money.amountUnknown counts them; counter figures
 *     until counter sales are recorded) and is shown as "—", never 0. Arrived tapped by someone who
 *     manages trips settles at once; a conductor's arrival settles at trip.settleAfter unless
 *     POST .../settle runs sooner (safe to repeat). Arrived sooner than the set minimum after
 *     departure is refused (409 ARRIVED_TOO_SOON, with earliestAt); GET
 *     /api/business-os/transit/manifests/:id/export is the passenger list as CSV (manifests.view)
 *   - route templates (transit.trips.view / .manage): typicalDurationMins, defaultDepartureTimes;
 *     a template without a vehicle cannot make trips
 *   - a trip's seat map is its vehicle's (see components/transit/TripSeatMap.jsx)
 *   - seats reserved and not paid are listed above the departures (components/transit/Reservations.jsx);
 *     /transit?trip=<id>, where a "New seat booked" notice leads, shows that trip's own
 *   - the report's `direct` is what passengers paid the business itself, as its team recorded it, and what
 *     confirmed passengers still owe; an older server sends none and neither figure is shown
 *   - who drives a trip is read and set with transit.drivers.manage (see components/transit/TripDrivers.jsx)
 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { refreshBills } from '@/lib/directPayments';
import { qk } from '@/lib/queryKeys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowDown, BarChart3, Download, Printer, ArrowUp, Armchair, Bus, CalendarClock, Clock, DoorOpen, Flag, Navigation, Pencil, Plus, Repeat, Trash2, UserPlus, Users, XCircle,
} from '@/components/icons';
import { transit as transitApi, transitOpsApi } from '@/lib/marketplaceApi';
import {
  Button, Card, CardBody, Dialog, Empty, Input, PageHead, Progress, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { useAuth } from '@/lib/AuthContext';
import { useMoneyActions } from '@/lib/moneyActions';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import TripSeatMap from '@/components/transit/TripSeatMap';
import TripDrivers from '@/components/transit/TripDrivers';
import Reservations from '@/components/transit/Reservations';
import RideRouteBoard from '@/components/ride3d/RideRouteBoard';
import { RIDE_3D_ENABLED } from '@/components/ride3d/rideSupport';
import { Code, ConfirmDialog, FormProblem, LoadFailed, NoRight, Notice } from '@/components/transit/TransitBits';
import {
  fromLocalInput, isOpenTrip, OPEN_TRIP_STATUSES, serverSaid, sumKnown, toLocalInput, toNum, totalText, tripStatus, ghs, cediFare, useRights, vehicleName, when,
} from '@/lib/transitView';
import { takesDrivers } from '@/lib/tripDriverModel';
import { momentText } from '@/lib/transitReservations';
import { countText, TRIP_ANSWER_CAP, tripsByStatus } from '@/lib/todayFeeds';

const BLANK_TRIP = { routeName: '', origin: '', destination: '', departureAt: '', arrivalAt: '', fareGhs: '', vehicleId: '', status: 'SCHEDULED' };
const BLANK_TEMPLATE = { name: '', origin: '', destination: '', typicalFareGhs: '', typicalDurationMins: '', departureTimes: '', vehicleId: '' };
// The crew taps (POST .../status). Cancelling has its own step (it refunds). A tap tells every
// passenger at once and cannot be taken back, so each is asked first.
const TAPS = {
  BOARDING: { verb: 'Start boarding', done: 'Boarding started', ask: 'Start boarding?', tells: 'that boarding has started and to have their pass ready' },
  DEPARTED: { verb: 'Mark departed', done: 'Marked departed', ask: 'Mark the coach as departed?', tells: 'that the coach has left' },
  ARRIVED: { verb: 'Mark arrived', done: 'Marked arrived', ask: 'Mark the coach as arrived?', tells: 'that the coach has arrived' },
};
const BEFORE_LEAVING = ['SCHEDULED', 'ACTIVE', 'DELAYED', 'BOARDING'];
const tapsFor = (status) => {
  const s = String(status || '').toUpperCase();
  return [
    ...(['SCHEDULED', 'ACTIVE', 'DELAYED'].includes(s) ? ['BOARDING'] : []),
    ...(BEFORE_LEAVING.includes(s) ? ['DEPARTED'] : []),
    ...(s === 'DEPARTED' ? ['ARRIVED'] : []),
  ];
};
const TAP_ICONS = { BOARDING: DoorOpen, DEPARTED: Navigation, ARRIVED: Flag };
const mayDelay = (status) => [...BEFORE_LEAVING, 'DEPARTED'].includes(String(status || '').toUpperCase());
const DELAY_MINUTES = [10, 20, 30, 60];
const DELAY_REASONS = ['Traffic', 'Loading luggage', 'Waiting for passengers', 'Tyre change', 'Breakdown', 'Weather'];
const newEventId = () => `portal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const toldText = (n) => (Number.isFinite(n) ? ` · ${n} passenger${n === 1 ? '' : 's'} told` : '');
// Two fields side by side, one above the other on a phone.
const PAIR = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' };
const FORM = { display: 'grid', gap: 14 };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };

const SORTS = {
  route: (t) => String(t.routeName || '').toLowerCase(),
  departure: (t) => new Date(t.departureAt).getTime(),
  seats: (t) => toNum(t._count?.seats) || 0,
  fare: (t) => toNum(t.fareGhs) ?? -1,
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
  const { tripSettle, tripCancel } = useMoneyActions(); // offered only while the server runs them
  const mayEditTrips = mayManage && !isAdminView; // the trip routes find the business from the caller's own user
  const mayFleet = can('transit.fleet.view');
  const mayEditSeats = can('transit.fleet.manage') && !isAdminView;
  // The desk (Manage trips) or the crew (Manage boarding) may tap; an admin looking in may not.
  const mayTap = can(['transit.trips.manage', 'transit.manifests.manage']) && !isAdminView;
  const mayAssign = can('transit.drivers.manage') && !isAdminView; // an admin looking in puts nobody on a trip

  const [sort, setSort] = useState({ key: 'departure', dir: 'asc' });
  const [form, setForm] = useState(null);           // null | 'create' | the trip being edited
  const [fields, setFields] = useState(BLANK_TRIP);
  const [formError, setFormError] = useState('');
  const [seatsFor, setSeatsFor] = useState(null);
  const [driversFor, setDriversFor] = useState(null);
  const [reportFor, setReportFor] = useState(null);
  const mayExport = can('transit.manifests.view');
  const [cancelFor, setCancelFor] = useState(null);
  const [deleteFor, setDeleteFor] = useState(null);
  const [delayFor, setDelayFor] = useState(null);   // null | { trip, eventId }
  const [delay, setDelay] = useState({ minutes: '', reason: '' });
  const [delayError, setDelayError] = useState('');
  const [tapFor, setTapFor] = useState(null);       // null | { trip, status, eventId }
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateForm, setTemplateForm] = useState(null); // null | fields
  const [templateError, setTemplateError] = useState('');
  const [deleteTemplate, setDeleteTemplate] = useState(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [gen, setGen] = useState({ templateId: '', startDate: '', daysAhead: '7' });
  const [genError, setGenError] = useState('');

  const tripsQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-trips'],
    queryFn: async () => asList(await transitApi.list(), 'trips', 'the trip list'),
    enabled: ready && !isAdminView && mayList,
  });
  const trips = tripsQ.data || [];
  // The trip a notice led to: its reservations are shown alone and its row is marked.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const ledTo = params.get('trip') || null;
  const ledTrip = trips.find((t) => t.id === ledTo) || null;
  const showAllTrips = () => setParams((now) => { const next = new URLSearchParams(now); next.delete('trip'); return next; }, { replace: true });
  // The server sends 100 trips at most. A full list may not be all of them:
  // its length is then "100+", and the open trips (and their seats) are asked
  // for by status rather than counted from the 100 rows that came back.
  const listCapped = trips.length >= TRIP_ANSWER_CAP;
  const openQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-trips', 'open'],
    queryFn: () => tripsByStatus(transitApi.list, OPEN_TRIP_STATUSES),
    enabled: ready && !isAdminView && mayList && listCapped,
  });

  const fleetQ = useQuery({
    ...ASK_NOW,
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
    ...ASK_NOW,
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
      fareGhs: toNum(t.fareGhs) == null ? '' : String(t.fareGhs), vehicleId: t.vehicleId || t.vehicle?.id || '', status: t.status || 'SCHEDULED',
    });
    setFormError('');
    setForm(t);
  };

  const saveTrip = useMutation({
    ...SEND_NOW,
    mutationFn: ({ trip, body }) => (trip === 'create' ? transitApi.create(body) : transitApi.update(trip.id, body)),
    onSuccess: (_, { trip }) => { toast.go(trip === 'create' ? 'Trip created' : 'Trip updated'); refreshTrips(); closeForm(); },
    onError: (e) => setFormError(serverSaid(e, 'The trip could not be saved.')),
  });

  const submitTrip = (e) => {
    e.preventDefault();
    const f = fields;
    if (!f.routeName.trim() || !f.origin.trim() || !f.destination.trim() || !f.departureAt) { setFormError('Fill in the route, where it starts and ends, and when it leaves.'); return; }
    // A new trip needs a cedi fare. A trip the server holds with no cedi fare keeps saving its other changes; its fare is only sent once one is typed.
    const fare = cediFare(f.fareGhs);
    if (fare === null && (form === 'create' || f.fareGhs.trim() !== '' || toNum(form.fareGhs) !== null)) { setFormError('The fare must be an amount in cedis, more than 0, with at most two decimals.'); return; }
    const departureAt = fromLocalInput(f.departureAt);
    const arrivalAt = f.arrivalAt ? fromLocalInput(f.arrivalAt) : null;
    if (!departureAt) { setFormError('That departure time is not a date.'); return; }
    if (arrivalAt && new Date(arrivalAt) <= new Date(departureAt)) { setFormError('It should arrive after it leaves.'); return; }
    if (form === 'create') {
      if (!f.vehicleId) { setFormError('Choose the vehicle that runs this trip.'); return; }
      // A new trip is always SCHEDULED: the server does not read a status on create.
      saveTrip.mutate({ trip: 'create', body: { vehicleId: f.vehicleId, routeName: f.routeName.trim(), origin: f.origin.trim(), destination: f.destination.trim(), departureAt, arrivalAt, fareGhs: fare } });
      return;
    }
    // On an edit, only what changed is sent: a departure sent unchanged is still checked against the clock.
    const body = {};
    if (f.routeName.trim() !== form.routeName) body.routeName = f.routeName.trim();
    if (f.origin.trim() !== form.origin) body.origin = f.origin.trim();
    if (f.destination.trim() !== form.destination) body.destination = f.destination.trim();
    if (f.departureAt !== toLocalInput(form.departureAt)) body.departureAt = departureAt;
    if (f.arrivalAt !== toLocalInput(form.arrivalAt)) body.arrivalAt = arrivalAt;
    if (fare !== null && Number(fare) !== toNum(form.fareGhs)) body.fareGhs = fare;
    if (Object.keys(body).length === 0) { closeForm(); return; }
    saveTrip.mutate({ trip: form, body });
  };

  const removeTrip = useMutation({
    ...SEND_NOW,
    mutationFn: (id) => transitApi.remove(id),
    onSuccess: () => { toast.go('Trip deleted'); setDeleteFor(null); refreshTrips(); },
    onError: (e) => { toast.stop(serverSaid(e, 'The trip could not be deleted.')); setDeleteFor(null); },
  });

  // Cancelling gives every held fare back and cannot be taken back, so it is asked first and only then done.
  const cancelTrip = useMutation({
    ...SEND_NOW,
    mutationFn: (id) => transitOpsApi.cancelTrip(id),
    onSuccess: (answer) => {
      // What passengers paid the operator directly is now owed back, one payment for each of them.
      const owed = answer?.summary?.toGiveBack?.payments > 0;
      toast.go(answer?.message || 'Trip cancelled', ...(owed ? [{ duration: 15_000, action: <Button size="sm" onClick={() => navigate('/payments?show=back')}>Give it back</Button> }] : []));
      setCancelFor(null);
      refreshTrips();
      refreshBills(qc);
      qc.invalidateQueries({ queryKey: qk.payments.root });
    },
    onError: (e) => { toast.stop(serverSaid(e, 'The trip could not be cancelled.')); refreshTrips(); },
  });

  // A delay is minutes late against the timetable, with the reason every passenger reads. The
  // event id is made once per dialog, so pressing again after a dropped answer cannot tell twice.
  const openDelay = (t) => {
    setDelayFor({ trip: t, eventId: newEventId() });
    setDelayError('');
    setDelay({ minutes: '', reason: '' });
  };
  const delayTrip = useMutation({
    ...SEND_NOW,
    mutationFn: ({ id, ...body }) => transitOpsApi.tripStatus(id, { status: 'DELAYED', ...body }),
    onSuccess: (answer) => { toast.go(`Delay sent${toldText(answer?.passengersTold)}`); setDelayFor(null); refreshTrips(); },
    onError: (e) => setDelayError(serverSaid(e, 'The delay could not be sent.')),
  });
  const submitDelay = (e) => {
    e.preventDefault();
    const minutes = Number(String(delay.minutes).trim());
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) { setDelayError('Say how many minutes late, from 1 to 720.'); return; }
    const reason = delay.reason.trim();
    if (!reason) { setDelayError('Say why: every passenger reads it.'); return; }
    delayTrip.mutate({ id: delayFor.trip.id, minutes, reason, eventId: delayFor.eventId });
  };

  // Boarding, departed, arrived: asked first (every passenger is told), then sent once.
  const tapTrip = useMutation({
    ...SEND_NOW,
    mutationFn: ({ trip, status, eventId }) => transitOpsApi.tripStatus(trip.id, { status, eventId }),
    onSuccess: (answer, { status }) => {
      // A conductor's arrival pays nobody yet: the trip settles at settleAfter unless a manager settles sooner.
      const later = status === 'ARRIVED' && answer?.settlement?.scheduled ? answer.settlement.settleAfter : null;
      toast.go(`${TAPS[status].done}${toldText(answer?.passengersTold)}${later ? ` · the trip settles ${when(later)}` : ''}`);
      setTapFor(null);
      refreshTrips();
    },
    onError: (e) => { toast.stop(serverSaid(e, 'That could not be sent.')); setTapFor(null); refreshTrips(); },
  });

  // ── the trip report, settling again, the passenger list ─────────────────
  const report = useQuery({
    ...ASK_NOW,
    queryKey: ['trip-report', reportFor?.id],
    queryFn: () => transitOpsApi.tripReport(reportFor.id).then((r) => r.report),
    enabled: Boolean(reportFor),
  });
  const settle = useMutation({
    ...SEND_NOW,
    mutationFn: (trip) => transitOpsApi.settleTrip(trip.id),
    onSuccess: (answer) => {
      const failed = (answer?.settled || []).filter((x) => x.outcome === 'FAILED').length;
      if (failed) toast.stop(`${failed} booking${failed === 1 ? '' : 's'} could not be settled. Try again, or contact support.`);
      else toast.go(`Settled · ${(answer?.settled || []).length} booking${(answer?.settled || []).length === 1 ? '' : 's'} paid now`);
      qc.invalidateQueries({ queryKey: ['trip-report', reportFor?.id] });
    },
    onError: (e) => toast.stop(serverSaid(e, 'The trip could not be settled.')),
  });
  const downloadList = useMutation({
    ...SEND_NOW,
    mutationFn: (trip) => transitOpsApi.passengerListCsv(trip.id).then((csv) => ({ csv, trip })),
    onSuccess: ({ csv, trip }) => {
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `passengers-${String(trip.departureAt || '').slice(0, 10)}-${(trip.routeName || 'trip').replace(/[^A-Za-z0-9]+/g, '-')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    onError: (e) => toast.stop(serverSaid(e, 'The passenger list could not be downloaded.')),
  });

  // ── templates ───────────────────────────────────────────────────────────
  const saveTemplate = useMutation({
    ...SEND_NOW,
    mutationFn: (body) => transitOpsApi.createRouteTemplate(body),
    onSuccess: () => { toast.go('Route template created'); setTemplateForm(null); qc.invalidateQueries({ queryKey: ['route-templates'] }); },
    onError: (e) => setTemplateError(serverSaid(e, 'The template could not be saved.')),
  });
  const submitTemplate = (e) => {
    e.preventDefault();
    const t = templateForm;
    if (!t.name.trim() || !t.origin.trim() || !t.destination.trim()) { setTemplateError('Name the template and say where it starts and ends.'); return; }
    const fare = cediFare(t.typicalFareGhs);
    if (fare === null) { setTemplateError('The fare must be an amount in cedis, more than 0, with at most two decimals.'); return; }
    const mins = t.typicalDurationMins === '' ? null : Number(t.typicalDurationMins);
    if (mins != null && (!Number.isInteger(mins) || mins <= 0)) { setTemplateError('The journey time is a whole number of minutes.'); return; }
    const times = t.departureTimes.split(',').map((x) => x.trim()).filter(Boolean);
    if (times.length === 0 || times.some((x) => !/^\d{1,2}:\d{2}$/.test(x))) { setTemplateError('Departure times are written like 08:00, 14:00.'); return; }
    if (!t.vehicleId) { setTemplateError('Choose the vehicle: trips cannot be made from a template without one.'); return; }
    saveTemplate.mutate({
      name: t.name.trim(), origin: t.origin.trim(), destination: t.destination.trim(), typicalFareGhs: fare,
      ...(mins != null ? { typicalDurationMins: mins } : {}), defaultDepartureTimes: times, vehicleId: t.vehicleId,
    });
  };
  const dropTemplate = useMutation({
    ...SEND_NOW,
    mutationFn: (id) => transitOpsApi.deleteRouteTemplate(id),
    onSuccess: () => { toast.go('Route template deleted'); setDeleteTemplate(null); qc.invalidateQueries({ queryKey: ['route-templates'] }); },
    onError: (e) => { toast.stop(serverSaid(e, 'The template could not be deleted.')); setDeleteTemplate(null); },
  });
  const generate = useMutation({
    ...SEND_NOW,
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
  // A sortable column head: the words stay the head's own, with the direction beside them.
  const sortHead = (key, label, numeric) => {
    const on = sort.key === key;
    const Arrow = sort.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th data-numeric={numeric || undefined} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <Button
          variant="ghost" size="xs"
          style={{ font: 'inherit', color: on ? 'var(--text)' : 'inherit', padding: '0 6px', margin: numeric ? '0 -6px 0 0' : '0 0 0 -6px', gap: 4 }}
          onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))}
        >
          {label}{on && <Arrow size={14} strokeWidth={1.75} aria-hidden />}
        </Button>
      </th>
    );
  };
  const listNotAvailable = tripsQ.error?.statusCode === 404;

  const figures = () => {
    if (isAdminView) return <OwnerOnlyRefusal label="Trip figures and the trip list" testId="transit-kpis-owner-only" />;
    if (!ready) return null;
    if (!mayList) return null;
    const loading = tripsQ.isLoading;
    const failed = isLost(tripsQ);
    const openLoading = loading || (listCapped && openQ.isLoading);
    const openFailed = failed || (listCapped && (isLost(openQ) || openUnreadable));
    return (
      <div className="i-stat-row">
        <StatCard label="Trips" icon={Bus} testId="trips-count" value={countText(trips.length, listCapped)}
          hint={listCapped ? 'The server sends 100 at most; there are more' : 'On the list below'} loading={loading} failed={failed} />
        <StatCard label="Open" icon={Clock} testId="trips-open" value={countText(open.length, openCapped)}
          hint={openCapped ? 'Scheduled, boarding or delayed · at least: the server sent 100 of a status' : 'Scheduled, boarding or delayed'} loading={openLoading} failed={openFailed} />
        <StatCard label="Seats taken" icon={Users} testId="trips-seats-taken" value={totalText(sumKnown(open, (t) => t._count?.seats), openCapped)} hint="On open trips" loading={openLoading} failed={openFailed} />
        <StatCard label="Seats left" icon={Armchair} testId="trips-seats-left" value={totalText(sumKnown(open, (t) => t.availableSeats), openCapped)} hint="On open trips, as the server counts them" loading={openLoading} failed={openFailed} />
      </div>
    );
  };

  const table = () => {
    if (isAdminView) return <OwnerOnlyRefusal label="The trip list" testId="transit-trips-owner-only" />;
    if (!ready) return <Skel style={{ height: 240 }} />;
    if (!mayList) return <NoRight what="trips" right="transit.trips.view" />;
    if (isLost(tripsQ)) return <Card><LoadFailed query={tripsQ} subject="the trip list" unavailable /></Card>;
    if (tripsQ.isLoading) return <Skel style={{ height: 240 }} />;
    if (trips.length === 0) {
      return (
        <Card>
          <Empty
            icon={Bus}
            title="No trips scheduled"
            body="Make trips from a route template, or schedule one by hand."
            action={mayEditTrips ? <Button variant="primary" icon={Plus} onClick={openCreate}>Add a trip</Button> : null}
          />
        </Card>
      );
    }
    return (
      <Card>
        {listCapped && (
          <p data-testid="trips-list-capped" role="status" className="i-small" style={{ margin: 0, padding: '12px 20px', borderBottom: '1px solid var(--line)' }}>
            The server sent its first 100 trips; there are more it did not send.
          </p>
        )}
        <div className="i-table-wrap">
          <table className="i-table" style={{ minWidth: 860 }}>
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
                const takenKnown = toNum(t._count?.seats);
                const taken = takenKnown || 0; // for the delete guard; the figure shown is takenKnown
                const capacity = toNum(t.vehicle?.capacity);
                const status = tripStatus(t.status);
                const openTrip = isOpenTrip(t.status);
                return (
                  <tr key={t.id} aria-current={t.id === ledTo || undefined} style={t.id === ledTo ? { background: 'var(--accent-soft)' } : undefined}>
                    <td style={{ paddingTop: 10, paddingBottom: 10 }}>
                      <div className="i-strong">{t.routeName}</div>
                      <div className="i-small">{t.origin} to {t.destination}</div>
                    </td>
                    <td>
                      <div style={{ color: 'var(--text)' }}>{when(t.departureAt)}</div>
                      {t.arrivalAt && <div className="i-small">Arrives {when(t.arrivalAt)}</div>}
                    </td>
                    <td>
                      <div style={{ color: 'var(--text)' }}>{vehicleName(t.vehicle)}</div>
                      <div className="i-small">{t.vehicle?.licensePlate ? <Code>{t.vehicle.licensePlate}</Code> : 'No plate'}</div>
                    </td>
                    <td data-numeric style={{ minWidth: 104 }}>
                      <div className="i-num" style={{ marginBottom: capacity ? 6 : 0 }}>{takenKnown ?? '—'}{capacity ? ` / ${capacity}` : ''}</div>
                      {capacity && takenKnown !== null ? <Progress value={taken} max={capacity} /> : null}
                    </td>
                    <td data-numeric className="i-num">{ghs(t.fareGhs)}</td>
                    <td><Tag tone={status.tone}>{status.label}</Tag></td>
                    <td>
                      <div style={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
                        <Button variant="ghost" size="sm" iconOnly icon={Armchair} aria-label={`Seats of ${t.routeName}`} title="Seats" onClick={() => setSeatsFor(t)} />
                        {mayAssign && takesDrivers(t) && <Button variant="ghost" size="sm" iconOnly icon={UserPlus} aria-label={`Drivers of ${t.routeName}`} title="Drivers" onClick={() => setDriversFor(t)} />}
                        {!isAdminView && <Button variant="ghost" size="sm" iconOnly icon={BarChart3} aria-label={`Report for ${t.routeName}`} title="Trip report" onClick={() => setReportFor(t)} />}
                        {mayTap && tapsFor(t.status).map((s) => (
                          <Button key={s} variant="ghost" size="sm" iconOnly icon={TAP_ICONS[s]} aria-label={`${TAPS[s].verb}: ${t.routeName}`} title={TAPS[s].verb} onClick={() => setTapFor({ trip: t, status: s, eventId: newEventId() })} />
                        ))}
                        {mayTap && mayDelay(t.status) && <Button variant="ghost" size="sm" iconOnly icon={Clock} aria-label={`Mark ${t.routeName} delayed`} title="Mark delayed" onClick={() => openDelay(t)} />}
                        {mayEditTrips && t.status !== 'CANCELLED' && <Button variant="ghost" size="sm" iconOnly icon={Pencil} aria-label={`Edit ${t.routeName}`} title="Edit" onClick={() => openEdit(t)} />}
                        {mayManage && tripCancel === true && openTrip && <Button variant="ghost" size="sm" iconOnly icon={XCircle} aria-label={`Cancel ${t.routeName}`} title="Cancel trip" onClick={() => setCancelFor(t)} />}
                        {mayEditTrips && <Button variant="ghost" size="sm" iconOnly icon={Trash2} aria-label={`Delete ${t.routeName}`} title={taken > 0 ? (tripCancel === true ? 'Has bookings: cancel it instead' : 'Has bookings, so it cannot be deleted') : 'Delete'} disabled={taken > 0} onClick={() => setDeleteFor(t)} />}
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
    if (templatesQ.isLoading) return <Skel style={{ height: 150 }} />;
    if (templates.length === 0) return <Card><Empty icon={Repeat} title="No route templates" body="A template holds a route, a fare, a vehicle and its departure times, and makes a run of trips in one go." /></Card>;
    return (
      <div className="i-grid-3">
        {templates.map((t) => (
          <Card key={t.id}>
            <CardBody style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div className="i-h3" style={{ overflowWrap: 'anywhere' }}>{t.name}</div>
                  <div className="i-small">{t.origin} to {t.destination}</div>
                </div>
                {mayManage && <Button variant="ghost" size="sm" iconOnly icon={Trash2} aria-label={`Delete template ${t.name}`} title="Delete template" onClick={() => setDeleteTemplate(t)} style={{ margin: '-6px -8px 0 0' }} />}
              </div>
              <div className="i-text" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span>{t.typicalDurationMins ? `About ${t.typicalDurationMins} min` : 'Journey time not set'}</span>
                <span className="i-num" style={{ color: 'var(--text)' }}>{ghs(t.typicalFareGhs)}</span>
              </div>
              <div className="i-small">
                {Array.isArray(t.defaultDepartureTimes) && t.defaultDepartureTimes.length ? `Leaves at ${t.defaultDepartureTimes.join(', ')}` : 'Departure times not set (07:00 is used)'}
              </div>
              <div>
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
            <Button icon={Repeat} onClick={() => setTemplatesOpen((v) => !v)}>
              {templatesOpen ? 'Hide route templates' : 'Show route templates'}
            </Button>
            {mayEditTrips && <Button variant="primary" icon={Plus} onClick={openCreate}>Add a trip</Button>}
          </>
        )}
      />

      <OutOfDate query={[tripsQ, openQ]} subject="The trip list" style={{ marginBlock: 16 }} />
      {figures()}

      {RIDE_3D_ENABLED && ready && mayList && !isAdminView && tripsQ.data && !isLost(tripsQ) && (
        <div style={{ marginTop: 32 }}><RideRouteBoard trips={trips} capped={listCapped} /></div>
      )}

      {templatesOpen && (
        <section className="i-section" style={{ marginTop: 32 }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">Route templates</h2>
              <p className="i-section__lede">A route, fare, vehicle and departure times, kept to make trips from.</p>
            </div>
            {mayManage && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Button size="sm" icon={CalendarClock} onClick={() => { setGen({ templateId: '', startDate: '', daysAhead: '7' }); setGenError(''); setGenerateOpen(true); }}>Make trips from a template</Button>
                <Button size="sm" icon={Plus} onClick={() => { setTemplateForm(BLANK_TEMPLATE); setTemplateError(''); }}>Add a template</Button>
              </div>
            )}
          </div>
          {templatesBody()}
        </section>
      )}

      {!isAdminView && (
        <Reservations
          key={ledTo || 'all'}
          tripId={ledTo}
          tripName={ledTrip ? `${ledTrip.origin} to ${ledTrip.destination}, leaves ${momentText(ledTrip.departureAt) || '—'}` : ''}
          onAllTrips={showAllTrips}
          style={{ marginTop: 32 }}
        />
      )}

      <section className="i-section" style={{ marginTop: 32 }}>
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Departures</h2>
            <p className="i-section__lede">{listNotAvailable ? 'The server cannot send the list yet.' : 'Open a trip\'s seats, mark it late, change it, or cancel it.'}</p>
          </div>
        </div>
        {table()}
      </section>

      {/* A trip: new, or an edit */}
      <Dialog open={Boolean(form)} onClose={closeForm} title={form === 'create' ? 'Add a trip' : 'Edit trip'} width={520}>
        <form onSubmit={submitTrip} style={FORM}>
          {formError && <FormProblem>{formError}</FormProblem>}
          <Input label="Route name" placeholder="Accra - Kumasi Express" value={fields.routeName} onChange={(e) => setFields({ ...fields, routeName: e.target.value })} />
          <div style={PAIR}>
            <Input label="From" placeholder="Accra Neoplan Station" value={fields.origin} onChange={(e) => setFields({ ...fields, origin: e.target.value })} />
            <Input label="To" placeholder="Kumasi Asafo Terminal" value={fields.destination} onChange={(e) => setFields({ ...fields, destination: e.target.value })} />
          </div>
          <div style={PAIR}>
            <Input label="Leaves" type="datetime-local" value={fields.departureAt} onChange={(e) => setFields({ ...fields, departureAt: e.target.value })} />
            <Input label="Arrives (optional)" type="datetime-local" value={fields.arrivalAt} onChange={(e) => setFields({ ...fields, arrivalAt: e.target.value })} />
          </div>
          <Input label="Fare (GH₵)" type="number" min="0" step="0.01" inputMode="decimal" placeholder="150.00" value={fields.fareGhs} onChange={(e) => setFields({ ...fields, fareGhs: e.target.value })} />
          {form === 'create' ? (
            !mayFleet ? <NoRight what="the vehicles" right="transit.fleet.view" />
              : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the vehicles" inline />
                : fleetQ.isLoading ? <Skel style={{ height: 40 }} />
                  : vehicles.length === 0
                    ? <Notice tone="hold" icon={AlertTriangle}>Add a vehicle under Fleet first: a trip needs one.</Notice>
                    : <Select label="Vehicle" value={fields.vehicleId} onChange={(e) => setFields({ ...fields, vehicleId: e.target.value })} options={vehicleOptions} />
          ) : (
            <>
              <div className="i-text">
                Vehicle (fixed once the trip is made): <span className="i-strong">{vehicleName(form?.vehicle)}</span>{form?.vehicle?.licensePlate ? <>, <Code>{form.vehicle.licensePlate}</Code></> : ''}
              </div>
              <div className="i-small">Boarding, a delay, departure and arrival are set from the trip list, and every passenger is told.</div>
            </>
          )}
          <div style={FOOT}>
            <Button type="button" variant="ghost" onClick={closeForm}>Cancel</Button>
            <Button type="submit" variant="primary" busy={saveTrip.isPending}>{form === 'create' ? 'Create trip' : 'Save changes'}</Button>
          </div>
        </form>
      </Dialog>

      {/* Delay */}
      <Dialog open={Boolean(delayFor)} onClose={() => setDelayFor(null)} title="Mark trip delayed" width={460}>
        <form onSubmit={submitDelay} style={FORM}>
          <p className="i-text" style={{ margin: 0 }}>
            {delayFor?.trip.status === 'DEPARTED'
              ? <>{delayFor?.trip.routeName} is on the road. Say how late it will arrive, and why.</>
              : <>{delayFor?.trip.routeName} is timetabled to leave {when(delayFor?.trip.departureAt)}. Say how late it will leave, and why.</>}
            {' '}Every passenger with a booking is told at once, in the app.
          </p>
          {delayError && <FormProblem>{delayError}</FormProblem>}
          <div role="group" aria-label="Minutes late" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {DELAY_MINUTES.map((m) => (
              <Button key={m} type="button" size="sm" variant={String(delay.minutes) === String(m) ? 'primary' : 'ghost'} aria-pressed={String(delay.minutes) === String(m)} onClick={() => setDelay({ ...delay, minutes: String(m) })}>{m} min</Button>
            ))}
          </div>
          <Input label="Minutes late" type="text" inputMode="numeric" placeholder="20" value={delay.minutes} onChange={(e) => setDelay({ ...delay, minutes: e.target.value })} />
          <div role="group" aria-label="Common reasons" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {DELAY_REASONS.map((r) => (
              <Button key={r} type="button" size="sm" variant={delay.reason === r ? 'primary' : 'ghost'} aria-pressed={delay.reason === r} onClick={() => setDelay({ ...delay, reason: r })}>{r}</Button>
            ))}
          </div>
          <Input label="Why (passengers read this)" type="text" maxLength={200} placeholder="Tyre change" value={delay.reason} onChange={(e) => setDelay({ ...delay, reason: e.target.value })} />
          <div style={FOOT}>
            <Button type="button" variant="ghost" onClick={() => setDelayFor(null)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={delayTrip.isPending}>Tell passengers</Button>
          </div>
        </form>
      </Dialog>

      {/* Boarding, departed, arrived: asked first, sent on confirm */}
      <ConfirmDialog
        open={Boolean(tapFor)}
        title={tapFor ? TAPS[tapFor.status].ask : ''}
        confirmLabel={tapFor ? TAPS[tapFor.status].verb : ''}
        cancelLabel="Not yet"
        busy={tapTrip.isPending}
        onClose={() => setTapFor(null)}
        onConfirm={() => tapTrip.mutate(tapFor)}
      >
        <p style={{ margin: 0 }}>
          <span className="i-strong">{tapFor?.trip.routeName}</span>: every passenger with a booking{toNum(tapFor?.trip._count?.bookings) === null ? '' : ` (${toNum(tapFor.trip._count.bookings)})`} is told {tapFor ? TAPS[tapFor.status].tells : ''}. This cannot be taken back.
        </p>
      </ConfirmDialog>

      {/* Cancel: asked first, done on confirm */}
      <ConfirmDialog
        open={Boolean(cancelFor)}
        title="Cancel this trip?"
        confirmLabel="Cancel the trip"
        cancelLabel="Keep the trip"
        danger
        disabled={tripsQ.isError} busy={cancelTrip.isPending}
        onClose={() => setCancelFor(null)}
        onConfirm={() => cancelTrip.mutate(cancelFor.id)}
      >
        <p style={{ margin: 0 }}>
          <span className="i-strong">{cancelFor?.routeName}</span>, leaving {when(cancelFor?.departureAt)}, has {toNum(cancelFor?._count?.bookings) ?? '—'} booking(s)
          holding {toNum(cancelFor?._count?.seats) ?? '—'} seat(s).
        </p>
        <p style={{ margin: 0 }}>Cancelling cancels every active booking and tells the passengers. A fare held by Azaman goes back by itself. A fare paid to you directly is yours to give back: it stays under Payments to check until the passenger has it. It cannot be undone.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(deleteFor)}
        title="Delete this trip?"
        confirmLabel="Delete trip"
        cancelLabel="Keep the trip"
        danger
        disabled={tripsQ.isError} busy={removeTrip.isPending}
        onClose={() => setDeleteFor(null)}
        onConfirm={() => removeTrip.mutate(deleteFor.id)}
      >
        <p style={{ margin: 0 }}><span className="i-strong">{deleteFor?.routeName}</span> has no bookings, so it is removed entirely. This cannot be undone.</p>
      </ConfirmDialog>

      {/* Templates */}
      <Dialog open={Boolean(reportFor)} onClose={() => setReportFor(null)} title={reportFor ? `Trip report · ${reportFor.routeName}` : 'Trip report'} width={620}>
        <TripReport
          report={report.data}
          loading={report.isLoading}
          query={report}
          trip={reportFor}
          maySettle={mayEditTrips && tripSettle === true}
          mayExport={mayExport}
          settling={settle.isPending}
          downloading={downloadList.isPending}
          onSettle={() => settle.mutate(reportFor)}
          onDownload={() => downloadList.mutate(reportFor)}
        />
      </Dialog>

      <Dialog open={Boolean(templateForm)} onClose={() => setTemplateForm(null)} title="Add a route template" width={520}>
        {templateForm && (
          <form onSubmit={submitTemplate} style={FORM}>
            {templateError && <FormProblem>{templateError}</FormProblem>}
            <Input label="Template name" placeholder="Accra - Kumasi Daily" value={templateForm.name} onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })} />
            <div style={PAIR}>
              <Input label="From" placeholder="Accra" value={templateForm.origin} onChange={(e) => setTemplateForm({ ...templateForm, origin: e.target.value })} />
              <Input label="To" placeholder="Kumasi" value={templateForm.destination} onChange={(e) => setTemplateForm({ ...templateForm, destination: e.target.value })} />
            </div>
            <div style={PAIR}>
              <Input label="Fare (GH₵)" type="number" min="0" step="0.01" inputMode="decimal" placeholder="250" value={templateForm.typicalFareGhs} onChange={(e) => setTemplateForm({ ...templateForm, typicalFareGhs: e.target.value })} />
              <Input label="Journey time (minutes)" type="number" min="1" placeholder="240" value={templateForm.typicalDurationMins} onChange={(e) => setTemplateForm({ ...templateForm, typicalDurationMins: e.target.value })} />
            </div>
            <Input label="Departure times" hint="Separated by commas" placeholder="08:00, 14:00, 19:30" value={templateForm.departureTimes} onChange={(e) => setTemplateForm({ ...templateForm, departureTimes: e.target.value })} />
            {!mayFleet ? <NoRight what="the vehicles" right="transit.fleet.view" />
              : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the vehicles" inline />
                : fleetQ.isLoading ? <Skel style={{ height: 40 }} />
                  : <Select label="Vehicle" value={templateForm.vehicleId} onChange={(e) => setTemplateForm({ ...templateForm, vehicleId: e.target.value })} options={vehicleOptions} />}
            <div style={FOOT}>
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
        <p style={{ margin: 0 }}><span className="i-strong">{deleteTemplate?.name}</span> is removed. Trips already made from it stay.</p>
      </ConfirmDialog>

      <Dialog open={generateOpen} onClose={() => setGenerateOpen(false)} title="Make trips from a template" width={460}>
        <form onSubmit={submitGenerate} style={FORM}>
          {genError && <FormProblem>{genError}</FormProblem>}
          {templatesQ.isError ? <LoadFailed query={templatesQ} subject="the route templates" inline /> : (
            <Select
              label="Template"
              value={gen.templateId}
              onChange={(e) => setGen({ ...gen, templateId: e.target.value })}
              options={[{ value: '', label: 'Select a template...' }, ...templates.filter((t) => t.vehicleId).map((t) => ({ value: t.id, label: t.name }))]}
            />
          )}
          {templates.some((t) => !t.vehicleId) && (
            <div className="i-small">
              Templates without a vehicle are not listed: trips cannot be made from them.
            </div>
          )}
          <div style={PAIR}>
            <Input label="First day" type="date" value={gen.startDate} onChange={(e) => setGen({ ...gen, startDate: e.target.value })} />
            <Input label="Days" type="number" min="1" max="31" value={gen.daysAhead} onChange={(e) => setGen({ ...gen, daysAhead: e.target.value })} />
          </div>
          <div style={FOOT}>
            <Button type="button" variant="ghost" onClick={() => setGenerateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={generate.isPending}>Make trips</Button>
          </div>
        </form>
      </Dialog>

      {seatsFor && <TripSeatMap trip={seatsFor} canEdit={mayEditSeats} onClose={() => setSeatsFor(null)} />}
      {mayAssign && driversFor && (
        <TripDrivers
          key={driversFor.id}
          trip={trips.find((t) => t.id === driversFor.id) || driversFor}
          maySeeTeam={can('employees.view')}
          onClose={() => setDriversFor(null)}
          onTripChanged={refreshTrips}
        />
      )}
    </div>
  );
}

/** An arrived (or running) trip in numbers, with the passenger list and Settle again. */
function TripReport({ report, loading, query, trip, maySettle, mayExport, settling, downloading, onSettle, onDownload }) {
  if (isLost(query)) return <LoadFailed query={query} subject="the trip report" />;
  const seats = report?.seats || {};
  const money = report?.money || {};
  const direct = report?.direct || null;
  const cedi = (v) => (v == null ? '—' : `GH₵ ${Number(v).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  // A count the server does not know (counter sales before they are recorded) is "—", never 0.
  const count = (v) => (v == null ? '—' : String(v));
  const unknown = Number(money.amountUnknown) || 0;
  const settledAt = report?.trip?.settledAt;
  const settleAfter = report?.trip?.settleAfter;
  const arrived = ['ARRIVED', 'COMPLETED'].includes(report?.trip?.status || trip?.status);
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 };
  return (
    <div style={{ display: 'grid', gap: 14 }} data-testid="trip-report">
      <OutOfDate query={query} subject="The trip report" />
      <div style={grid}>
        <StatCard size="sm" label="Seats sold" icon={Armchair} loading={loading} testId="report-seats"
          value={seats.capacity ? `${count(seats.sold)} / ${seats.capacity}` : count(seats.sold)} />
        <StatCard size="sm" label="App · counter" icon={Users} loading={loading} testId="report-channels"
          value={`${count(seats.app)} · ${count(seats.counter)}`}
          hint={seats.counter == null ? 'Counter sales are not recorded yet' : undefined} />
        <StatCard size="sm" label="Boarded" icon={DoorOpen} loading={loading} testId="report-boarded"
          value={count(seats.boarded)} />
        <StatCard size="sm" label="Not boarded" icon={AlertTriangle} loading={loading} testId="report-not-boarded"
          value={count(seats.notBoarded)} hint={seats.cancelled ? `${seats.cancelled} cancelled` : undefined} />
      </div>
      <div style={grid}>
        <StatCard size="sm" label="Sold" loading={loading} testId="report-sold" value={cedi(money.sold)} />
        <StatCard size="sm" label="Paid to you" tone="go" loading={loading} testId="report-released" value={cedi(money.released)} />
        <StatCard size="sm" label="Still held" loading={loading} testId="report-held" value={cedi(money.held)}
          hint="Not boarded, or an ID check not yet confirmed" />
        <StatCard size="sm" label="Cash at the counter" loading={loading} testId="report-cash" value={cedi(money.counterCash)} />
        {direct && (
          <>
            <StatCard size="sm" label="Paid to you directly" loading={loading} testId="report-direct-paid" value={cedi(direct.paid)}
              hint="As your team recorded it" />
            <StatCard size="sm" label="Still to collect" tone={Number(direct.toCollect) > 0 ? 'hold' : undefined} loading={loading} testId="report-direct-owed" value={cedi(direct.toCollect)}
              hint="Seats you kept without payment" />
          </>
        )}
      </div>
      {unknown > 0 && (
        <p className="i-small" style={{ margin: 0 }} data-testid="report-unknown">
          {unknown === 1 ? '1 booking has' : `${unknown} bookings have`} no cedi amount (sold before cedi fares).
          Totals that include {unknown === 1 ? 'it' : 'them'} show "—".
        </p>
      )}
      {settledAt && <p className="i-small" style={{ margin: 0 }}>Settled {when(settledAt)}.</p>}
      {!settledAt && arrived && settleAfter && (
        <p className="i-small" style={{ margin: 0 }} data-testid="report-settle-after">
          Settles by itself {when(settleAfter)}, unless you settle it sooner.
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        {mayExport && <Button variant="ghost" icon={Printer} onClick={() => window.print()}>Print</Button>}
        {mayExport && <Button variant="ghost" icon={Download} busy={downloading} onClick={onDownload}>Passenger list (CSV)</Button>}
        {maySettle && arrived && <Button icon={Flag} disabled={query.isError} busy={settling} onClick={onSettle}>{settledAt ? 'Settle again' : 'Settle now'}</Button>}
      </div>
    </div>
  );
}
