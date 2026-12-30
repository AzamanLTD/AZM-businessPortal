/**
 * Manifests: who is booked on a trip and who has boarded, and the parcels aboard.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business-os/transit/trips (transit.trips.view) is a bare array of the latest 100 trips
 *   - GET .../transit/manifests/:tripId (transit.manifests.view) sends
 *     { success, manifest: { trip, policy, boardingWindow, counts, passengers, seats } }; amounts are
 *     USDC; `canBoardById` already says whether the window is open and ID checks are allowed
 *   - POST .../transit/manifests/board (transit.manifests.manage) { bookingId, azamanId }: the server
 *     refuses a wrong AZM-ID, a closed window and an already boarded passenger, in its own words
 *   - a ticket sold at the counter has no account behind it (passenger null, buyerName, payment CASH) and
 *     boards by the code on it: `canBoardByTicket`, POST .../transit/manifests/board-ticket
 *     (transit.manifests.manage) { bookingRef, code }. The reference is the chosen row's; the code comes
 *     from the passenger and is never shown or filled in here. The server boards a ticket once, so after a
 *     request with no answer the manifest is read again to learn what happened
 *   - a seat reserved in the app and paid to the business itself is PAID_DIRECT once someone there recorded it.
 *     One kept without payment is UNPAID and CONFIRMED: its payment is recorded from here (counter.sell or
 *     trips.manage). Seats still only reserved are not on the manifest; they are listed above it
 *   - parcels: GET .../transit/cargo?tripId= (transit.cargo.view) sends { success, parcels }
 *   - emergency reassignment (transit.trips.manage) CANCELS the trip and moves its passengers
 * The manifest and the parcels are asked for separately: a missing right on one does not hide the other.
 * One trip's manifest or parcels are never shown under another (no previous answer is kept while the
 * next trip loads), and a parcel is added to the trip its form was opened for, only while that trip's
 * own parcels are on screen.
 */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Banknote, DollarSign, MapPin, Package, Phone, Plus, QrCode, Scale, Shield, Ticket, Users,
} from '@/components/icons';
import { transitOpsApi, cargoApi } from '@/lib/marketplaceApi';
import {
  Avatar, Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { ParcelSize } from '@/components/transit/ParcelLimits';
import { toast } from '@/lib/toast';
import { usePaneActive } from '@/lib/paneActive';
import { PaymentChip, usePaymentsOf } from '@/components/payments/PaymentLink';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, isLost } from '@/lib/liveRead';
import { Code, FormProblem, LoadFailed, NoRight, Notice } from '@/components/transit/TransitBits';
import {
  cargoTotals, bookingStatusLabel, confirmsTicketBoarding, isBoarded, manifestSummary, manifestTrips, passengerName, ticketCode, toNumber,
} from '@/lib/transitManifestModel';
import Reservations, { ReservationAction } from '@/components/transit/Reservations';
import { RESERVATION_CONFIRM, holdText, owesOperator } from '@/lib/transitReservations';
import { saleOutcome } from '@/lib/transitCounterModel';
import { useAuth } from '@/lib/AuthContext';
import { useParcelIntake } from '@/lib/parcelIntake';
import ParcelPrice, { PRICE_PROBLEM } from '@/components/transit/ParcelPrice';
import ParcelSteps, { ParcelCode } from '@/components/transit/ParcelSteps';
import { cediAmount, clock, humanize, isOpenTrip, serverSaid, ghs, useRights, vehicleName, when } from '@/lib/transitView';

// The app keeps the previous answer on screen while a new one loads; for one trip's
// passengers and parcels that would put trip A's data under trip B's name.
const NO_PLACEHOLDER = () => undefined;

const PARCEL = {
  PENDING: { label: 'Waiting', tone: 'neutral' },
  LOADED: { label: 'Loaded', tone: 'cool' },
  IN_TRANSIT: { label: 'On the road', tone: 'hold' },
  DELIVERED: { label: 'Delivered', tone: 'go' },
  RETURNED: { label: 'Returned', tone: 'neutral' },
  LOST: { label: 'Lost', tone: 'stop' },
};
const PAYMENT = {
  HELD: { label: 'Fare held', tone: 'hold' },
  PAID_OUT: { label: 'Fare paid out', tone: 'go' },
  CASH: { label: 'Paid in cash', tone: 'go' },
  PAID_DIRECT: { label: 'Paid to you', tone: 'go' },
  UNPAID: { label: 'Not paid in the app', tone: 'neutral' },
  REPORTED: { label: 'Fare reported', tone: 'stop' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },
};
const TO_COLLECT = { label: 'To collect', tone: 'hold' };
const BOOKING_TONE = { IN_PROGRESS: 'go', COMPLETED: 'neutral', NO_SHOW: 'stop' };
const BLANK_PARCEL = { senderName: '', senderPhone: '', receiverName: '', receiverPhone: '', description: '', size: '', weightKg: '', priceGhs: '', fragile: false };
// Two fields side by side, one above the other on a phone.
const PAIR = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };
// A trip to choose: its words may wrap on a narrow screen rather than run off it.
const CHIP = { maxWidth: '100%', height: 'auto', minHeight: 'var(--h-sm)', padding: '6px 14px', whiteSpace: 'normal', textAlign: 'left', lineHeight: 1.3 };
// The trip chosen among the others: the business colour's tint behind it, its ink on the words.
const CHOSEN = { ...CHIP, '--btn-bg': 'var(--accent-soft)', '--btn-hover': 'var(--accent-soft)', '--btn-line': 'var(--accent-ink)', '--btn-fg': 'var(--accent-ink)' };
const seatsOf = (p) => (p.seats || []).map((s) => s.seatId).join(', ') || '—';

async function readManifest(tripId) {
  const answer = await transitOpsApi.liveManifest(tripId);
  if (!answer || typeof answer.manifest !== 'object' || answer.manifest === null) throw new Error('The answer about the manifest could not be read.');
  return answer.manifest;
}

// A row that lets its end fall below its words on a narrow screen, and the end itself wrap there.
const ROW = { flexWrap: 'wrap', rowGap: 8 };
const END = { flex: '0 1 auto', minWidth: 0, flexWrap: 'wrap', rowGap: 6 };

function useDepartureCountdown(departureAt) {
  const [label, setLabel] = useState('');
  useEffect(() => {
    if (!departureAt) { setLabel(''); return undefined; }
    const tick = () => {
      const diff = new Date(departureAt).getTime() - Date.now();
      if (diff <= 0) { setLabel('Departed'); return; }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setLabel(h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [departureAt]);
  return label;
}

/** The trips under the day they leave, in the order they came: [{ key, label, trips }]. */
function tripDays(trips) {
  const days = new Map();
  for (const t of trips) {
    const at = new Date(t.departureAt);
    const key = at.toDateString();
    if (!days.has(key)) {
      const today = key === new Date().toDateString();
      days.set(key, { key, label: today ? 'Today' : at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }), trips: [] });
    }
    days.get(key).trips.push(t);
  }
  return [...days.values()];
}

export default function TransitManifests() {
  const qc = useQueryClient();
  const { ready, can, status: permissionStatus } = useRights();
  const mayTrips = can('transit.trips.view');
  const mayManifest = can('transit.manifests.view');
  const { isAdminView, user, bizProfile } = useAuth();
  const inUse = usePaneActive();
  const mayBoard = !isAdminView && can('transit.manifests.manage');
  const mayRecordPaid = !isAdminView && can(RESERVATION_CONFIRM);
  const mayCargo = can('transit.cargo.view');
  const mayMoveCargo = Boolean(permissionStatus === 'resolved' && !isAdminView && user?.id && bizProfile?.id && mayCargo && can('transit.cargo.manage'));
  const mayReassign = can('transit.trips.manage');
  const mayFleet = can('transit.fleet.view');

  const [selectedTrip, setSelectedTrip] = useState(null);
  const [tab, setTab] = useState('passengers');
  const [day, setDay] = useState(null); // the day whose trips are listed; null: the day of the chosen or the next trip
  const [boardTarget, setBoardTarget] = useState(null);
  const [azamanId, setAzamanId] = useState('');
  const [boardError, setBoardError] = useState('');
  const [busy, setBusy] = useState(false);
  // The counter ticket being boarded: { row, tripId, code, busy, error, state }. `state` is null while the
  // code is being typed, 'unknown' when it is not known whether the ticket boarded, or 'listed' when the
  // answer was lost and the manifest read afterwards shows it boarded (`row` is then that newer row).
  const [ticket, setTicket] = useState(null);
  const [payFor, setPayFor] = useState(null); // the passenger whose payment to the business is being recorded
  const intake = useParcelIntake(user?.id, bizProfile?.id, mayMoveCargo, selectedTrip);
  const { form: parcelForm, setForm: setParcelForm } = intake;
  const [parcelError, setParcelError] = useState('');
  const [reassignOpen, setReassignOpen] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [reassignError, setReassignError] = useState('');

  const tripsQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-ops-trips', user?.id, bizProfile?.id],
    placeholderData: () => undefined,
    queryFn: async () => {
      const answer = await transitOpsApi.trips(bizProfile?.id);
      const list = Array.isArray(answer) ? answer : answer?.trips;
      if (!Array.isArray(list)) throw new Error('The answer about the trip list could not be read.');
      return list;
    },
    enabled: ready && mayTrips,
  });
  const trips = manifestTrips(tripsQ.data || []);
  const trip = trips.find((t) => t.id === selectedTrip) || null;

  const manifestQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-manifest', selectedTrip],
    queryFn: () => readManifest(selectedTrip),
    enabled: ready && Boolean(selectedTrip) && mayManifest,
    // Passengers board themselves by QR: the manifest in use is read again every 30 seconds.
    refetchInterval: inUse ? 30_000 : false,
    placeholderData: NO_PLACEHOLDER,
  });
  const manifest = manifestQ.data || null;
  const paymentOf = usePaymentsOf('SEAT', (manifest?.passengers || []).map((p) => p.id));

  const cargoQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-manifest-cargo', selectedTrip, user?.id, bizProfile?.id],
    queryFn: async () => {
      const answer = await cargoApi.list({ tripId: selectedTrip }, bizProfile?.id);
      if (!answer || !Array.isArray(answer.parcels)) throw new Error('The answer about the parcels could not be read.');
      return answer.parcels;
    },
    enabled: ready && Boolean(selectedTrip) && mayCargo,
    placeholderData: NO_PLACEHOLDER,
  });
  const parcels = cargoQ.data || [];
  // The parcels on screen are this trip's own answer (not loading, not another trip's).
  const parcelsShownForTrip = Boolean(selectedTrip) && cargoQ.isSuccess && !cargoQ.isPlaceholderData;

  // Another trip: a form or a boarding opened for the one before is closed, never sent for this one.
  useEffect(() => {
    setParcelError('');
    setBoardTarget(null);
    setAzamanId('');
    setBoardError('');
    setTicket(null);
    setPayFor(null);
  }, [selectedTrip]);

  const fleetQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-fleet-for-manifest'],
    queryFn: async () => {
      const answer = await transitOpsApi.fleet();
      if (!answer || !Array.isArray(answer.fleet)) throw new Error('The answer about the fleet could not be read.');
      return answer.fleet;
    },
    enabled: ready && mayFleet && reassignOpen,
  });
  const replacements = (fleetQ.data || []).filter((v) => v.isActive && v.id !== trip?.vehicleId);

  const refreshManifest = () => {
    qc.invalidateQueries({ queryKey: ['transit-manifest', selectedTrip] });
    qc.invalidateQueries({ queryKey: ['transit-manifest-cargo', selectedTrip] });
  };

  const countdown = useDepartureCountdown(manifest?.trip?.departureAt || trip?.departureAt);
  const summary = manifestSummary(manifest);
  // One ticket can hold several seats.
  const seatsBooked = (manifest?.passengers || []).reduce((n, p) => n + Math.max(1, (p.seats || []).length), 0);
  const { weightKg: totalWeight, valueGhs, unpriced } = cargoTotals(parcels);

  // ── actions ─────────────────────────────────────────────────────────────
  const board = async () => {
    if (!boardTarget || !azamanId.trim()) { setBoardError("Enter the passenger's AZM-ID."); return; }
    setBusy(true);
    setBoardError('');
    try {
      await transitOpsApi.boardPassenger({ bookingId: boardTarget.id, azamanId: azamanId.trim() });
      toast.go(`${passengerName(boardTarget)} boarded`);
      setBoardTarget(null);
      setAzamanId('');
      refreshManifest();
    } catch (e) {
      // The server's own words: wrong AZM-ID, outside the boarding window, ID check turned off, already boarded.
      setBoardError(serverSaid(e, 'This passenger could not be boarded.'));
    }
    setBusy(false);
  };

  // After a boarding with no usable answer: what the manifest says now, read afresh.
  const checkTicket = async (t) => {
    setTicket({ ...t, busy: true, error: '' });
    const queryKey = ['transit-manifest', t.tripId];
    try {
      // A read already under way may have started before the boarding: it is not the answer.
      await qc.cancelQueries({ queryKey });
      const now = await qc.fetchQuery({ ...ASK_NOW, queryKey, queryFn: () => readManifest(t.tripId), staleTime: 0, retry: false });
      const row = (now.passengers || []).find((p) => p.id === t.row.id);
      if (isBoarded(row)) setTicket({ ...t, row, busy: false, error: '', state: 'listed' });
      else if (row?.status === 'CONFIRMED') {
        setTicket({ ...t, row, busy: false, state: null, error: 'Azaman did not confirm the boarding, and the manifest still shows this passenger waiting. Try again; a ticket boards only once.' });
      } else {
        setTicket({ ...t, busy: false, state: 'unknown', error: row ? `The manifest now shows this ticket as ${bookingStatusLabel(row.status)}.` : 'This ticket is no longer on this trip\'s manifest.' });
      }
    } catch (e) {
      setTicket({ ...t, busy: false, state: 'unknown', error: serverSaid(e, 'The manifest could not be read.') });
    }
  };

  const boardTicket = async (event) => {
    event.preventDefault();
    const t = ticket;
    if (!mayBoard || !t || t.busy || t.state) return;
    const code = ticketCode(t.code);
    if (!code) { setTicket({ ...t, error: 'The code is the six letters and numbers on the ticket.' }); return; }
    setTicket({ ...t, busy: true, error: '' });
    let answer;
    try {
      answer = await transitOpsApi.boardTicket({ bookingRef: t.row.bookingRef, code });
    } catch (e) {
      if (saleOutcome(e) === 'unknown') { await checkTicket(t); return; }
      // The server's own words: no such code, already boarded, outside the boarding window.
      setTicket({ ...t, busy: false, error: serverSaid(e, 'This ticket could not be boarded.') });
      if (e.statusCode === 409) refreshManifest(); // the row on screen is out of date
      return;
    }
    if (!confirmsTicketBoarding(answer, { id: t.row.id, bookingRef: t.row.bookingRef, tripId: t.tripId })) { await checkTicket(t); return; }
    toast.go(`${passengerName(t.row)} boarded`);
    setTicket(null);
    refreshManifest();
  };
  const closeTicket = () => { if (!ticket?.busy) setTicket(null); };

  const addParcel = async () => {
    if (busy || intake.pending || !mayMoveCargo || !parcelForm) return;
    const f = parcelForm;
    const weightKg = Number(f.weightKg);
    const priceGhs = cediAmount(f.priceGhs, { allowZero: true });
    if (!f.senderName.trim() || !f.receiverName.trim() || !f.receiverPhone.trim() || !f.description.trim()) {
      setParcelError('Fill in who sends it, who receives it (and their phone), and what it is.'); return;
    }
    if (!Number.isFinite(weightKg) || weightKg <= 0) { setParcelError('The weight is a number of kilograms above 0.'); return; }
    if (priceGhs === null) { setParcelError(PRICE_PROBLEM); return; }
    // The trip the form was opened for, and only while it is still the one on screen.
    if (!f.tripId || f.tripId !== selectedTrip) {
      setParcelError('This form was opened for another trip. Close it and add the parcel from the trip on screen.');
      return;
    }
    const body = {
      transitTripId: f.tripId, senderName: f.senderName.trim(), receiverName: f.receiverName.trim(), receiverPhone: f.receiverPhone.trim(),
      description: f.description.trim(), weightKg, priceGhs, fragile: f.fragile,
    };
    if (f.size) body.size = f.size;
    if (f.senderPhone.trim()) body.senderPhone = f.senderPhone.trim();
    setParcelError('');
    await intake.send(body, err => setParcelError(serverSaid(err, 'The parcel could not be added.')),
      () => toast.go('Parcel added'), refreshManifest);
  };

  const reassign = async () => {
    setBusy(true);
    setReassignError('');
    try {
      const answer = await cargoApi.reassign({ sourceTripId: selectedTrip, targetVehicleId: replacement });
      toast.go(answer?.message || 'Trip reassigned');
      setReassignOpen(false);
      setReplacement('');
      qc.invalidateQueries({ queryKey: ['transit-ops-trips'] });
      setSelectedTrip(answer?.newTripId || null);
    } catch (e) {
      setReassignError(serverSaid(e, 'The trip could not be reassigned.'));
    }
    setBusy(false);
  };

  // ── what is shown ───────────────────────────────────────────────────────
  const chooser = () => {
    if (!ready) return <Skel style={{ height: 40 }} />;
    if (!mayTrips) return <NoRight what="the trips" right="transit.trips.view" />;
    if (isLost(tripsQ)) return <Card><LoadFailed query={tripsQ} subject="the trips" /></Card>;
    if (tripsQ.isLoading) return <Skel style={{ height: 40 }} />;
    if (trips.length === 0) return <Card><Empty icon={Ticket} title="No trips from yesterday on" body="Trips are made under Trips; the manifest of each shows here." /></Card>;
    // A long timetable is chosen by its day first; a short one is all on the page.
    const days = trips.length > 8 ? tripDays(trips) : [];
    const shownDay = days.find((d) => d.key === day) || days.find((d) => d.trips.some((t) => t.id === selectedTrip))
      || days.find((d) => d.trips.some((t) => new Date(t.departureAt).getTime() >= Date.now())) || days[0];
    const shown = days.length > 1 ? shownDay.trips : trips;
    return (
      <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
        {days.length > 1 && (
          <Tabs value={shownDay.key} onValueChange={setDay} label="Day" options={days.map((d) => ({ value: d.key, label: d.label, count: d.trips.length }))} />
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {shown.map((t) => {
            const chosen = selectedTrip === t.id;
            return (
              <Button
                key={t.id} size="sm" icon={MapPin} aria-pressed={chosen} style={chosen ? CHOSEN : CHIP}
                onClick={() => { setSelectedTrip(t.id); setTab('passengers'); }}
              >
                {t.origin} to {t.destination}, {new Date(t.departureAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
              </Button>
            );
          })}
        </div>
      </div>
    );
  };

  const passengersTab = () => {
    if (!mayManifest) return <NoRight what="the manifest" right="transit.manifests.view" />;
    if (isLost(manifestQ)) return <Card><LoadFailed query={manifestQ} subject="the manifest" /></Card>;
    const loading = manifestQ.isLoading;
    const passengers = manifest?.passengers || [];
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="i-stat-row">
          <StatCard label="Tickets boarded" icon={Users} value={`${summary.boarded}/${summary.booked}`} hint={`${summary.waiting} not yet boarded, ${seatsBooked} ${seatsBooked === 1 ? 'seat' : 'seats'} in all${summary.noShow > 0 ? `, ${summary.noShow} no-show` : ''}`} loading={loading} />
          {summary.heldGhs === 0
            ? <StatCard label="Paid to you" icon={DollarSign} value={`${passengers.filter((p) => ['PAID_DIRECT', 'CASH'].includes(p.payment)).length}/${summary.booked}`} hint="Tickets paid to you directly" loading={loading} />
            : <StatCard label="Fares held" icon={DollarSign} value={ghs(summary.heldGhs)} hint="Held by Azaman, released after the trip" loading={loading} />}
          <StatCard
            label="Boarding" icon={QrCode} value={`${summary.progressPct}%`} loading={loading}
            hint={manifest?.boardingWindow ? `Opens ${clock(manifest.boardingWindow.opensAt)}, closes ${clock(manifest.boardingWindow.closesAt)}` : undefined}
          />
        </div>
        <Reservations key={selectedTrip} tripId={selectedTrip} quiet />
        <Card>
          <CardHead style={{ flexWrap: 'wrap' }}>
            <h3 className="i-h3">Passenger manifest</h3>
            <span className="i-small">
              {manifest?.policy?.allowIdCheck ? 'Board by QR scan in the app, or by ID check here.' : 'This business boards by QR scan only.'}
              {passengers.some((p) => p.channel === 'COUNTER') ? ' Counter tickets board by the code on the ticket.' : ''}
            </span>
          </CardHead>
          {loading ? <CardBody><Skel style={{ height: 160 }} /></CardBody> : passengers.length === 0 ? (
            <Empty icon={Users} title="No passengers booked yet" body="Confirmed bookings for this trip show here, by seat." />
          ) : (
            <CardBody>
              <div className="i-rows">
                {passengers.map((p) => {
                  const owes = owesOperator(p);
                  const hold = p.heldUntil ? holdText(p) : null;
                  const pay = owes ? TO_COLLECT : PAYMENT[p.payment] || { label: p.payment ? humanize(p.payment) : 'Payment unknown', tone: 'neutral' };
                  return (
                    <div key={p.id} className="i-row" style={ROW}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '1 1 280px', minWidth: 0 }}>
                        <Avatar name={passengerName(p)} src={p.passenger?.profilePictureUrl || undefined} size={36} />
                        <div className="i-row__main">
                          <div className="i-row__title">
                            {passengerName(p)}
                            {p.passenger?.idVerified && <Shield size={16} strokeWidth={1.75} aria-label="ID verified" style={{ display: 'inline-block', marginLeft: 6, color: 'var(--go)', verticalAlign: '-3px' }} />}
                          </div>
                          <div className="i-row__meta" style={{ overflowWrap: 'anywhere' }}>
                            Seat {seatsOf(p)} · <Code>{p.bookingRef}</Code>
                            {p.passenger?.azamanId ? <> · <Code>{p.passenger.azamanId}</Code></> : ''}
                            {p.passenger?.legalName ? ` · ID name: ${p.passenger.legalName}` : ''}
                          </div>
                          {p.boarding?.method === 'ID_CHECK' && !p.boarding.passengerConfirmedAt && (
                            <div className="i-row__meta">Boarded by ID check; the passenger has not confirmed it yet.</div>
                          )}
                        </div>
                      </div>
                      <div className="i-row__end" style={END}>
                        <span className="i-num" style={{ color: 'var(--text)', fontWeight: 500 }}>{ghs(p.amountGhs)}</span>
                        <Tag tone={pay.tone} mark={pay.mark}>{pay.label}</Tag>
                        <PaymentChip payment={paymentOf(p.id)} whose={`${passengerName(p)}, ${p.bookingRef}`} />
                        {hold && <Tag tone={hold.over ? 'stop' : 'hold'}>{hold.text}</Tag>}
                        <Tag tone={BOOKING_TONE[p.status] || 'neutral'}>{bookingStatusLabel(p.status)}</Tag>
                        {owes && mayRecordPaid && (
                          <Button size="sm" icon={Banknote} disabled={manifestQ.isError} aria-label={`Record payment: ${passengerName(p)}, ${p.bookingRef}`} onClick={() => setPayFor(p)}>Record payment</Button>
                        )}
                        {p.canBoardById && mayBoard && (
                          <Button size="sm" onClick={() => { setBoardTarget(p); setAzamanId(''); setBoardError(''); }}>Board by ID</Button>
                        )}
                        {p.canBoardByTicket && mayBoard && (
                          <Button size="sm" aria-label={`Board ${passengerName(p)} by ticket code`} onClick={() => setTicket({ row: p, tripId: selectedTrip, code: '', busy: false, error: '', state: null })}>Board by ticket</Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardBody>
          )}
        </Card>
      </div>
    );
  };

  const cargoTab = () => {
    if (!mayCargo) return <NoRight what="the parcels" right="transit.cargo.view" />;
    if (isLost(cargoQ)) return <Card><LoadFailed query={cargoQ} subject="the parcels" /></Card>;
    const loading = cargoQ.isLoading;
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="i-stat-row">
          <StatCard label="Parcels" icon={Package} value={parcels.length} loading={loading} />
          <StatCard label="Total weight" icon={Scale} value={`${totalWeight.toFixed(1)} kg`} loading={loading} />
          <StatCard label="Cargo value" icon={DollarSign} value={ghs(valueGhs)} hint={unpriced > 0 ? `${unpriced} ${unpriced === 1 ? 'parcel has' : 'parcels have'} no price yet` : 'What the parcels cost to send'} loading={loading} />
        </div>
        <Card>
          <CardHead>
            <h3 className="i-h3">Parcels on this trip</h3>
            {mayMoveCargo && (
              <Button size="sm" variant="primary" icon={Plus} disabled={!parcelsShownForTrip}
                onClick={() => { setParcelForm({ ...BLANK_PARCEL, tripId: selectedTrip }); setParcelError(''); }}>Add parcel</Button>
            )}
          </CardHead>
          {loading ? <CardBody><Skel style={{ height: 120 }} /></CardBody> : parcels.length === 0 ? (
            <Empty icon={Package} title="No cargo on this trip" body="Parcels added for this trip show here." />
          ) : (
            <CardBody>
              <div className="i-rows">
                {parcels.map((p) => {
                  const meta = PARCEL[p.status] || { label: humanize(p.status), tone: 'neutral' };
                  return (
                    <div key={p.id} className="i-row" style={ROW}>
                      <div className="i-row__main" style={{ flex: '1 1 280px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <span className="i-row__title">{p.description}</span>
                          {p.fragile && <Tag tone="hold">Fragile</Tag>}
                        </div>
                        <div className="i-row__meta" style={{ overflowWrap: 'anywhere' }}>
                          {toNumber(p.weightKg)} kg to {p.receiverName}
                          {p.receiverPhone && <><Phone size={14} strokeWidth={1.75} aria-hidden style={{ display: 'inline-block', margin: '0 4px 0 8px', verticalAlign: '-2px' }} />{p.receiverPhone}</>}
                        </div>
                      </div>
                      <div className="i-row__end">
                        <ParcelPrice businessId={bizProfile?.id} parcel={p} mayManage={mayMoveCargo} onSaved={refreshManifest} />
                        <Tag tone={meta.tone} mark={meta.mark}>{meta.label}</Tag>
                        {mayMoveCargo && <ParcelSteps parcel={p} trips={trips} onSaved={(step) => {
                          refreshManifest();
                          if (step === 'move') qc.invalidateQueries({ queryKey: ['transit-ops-trips', user?.id, bizProfile?.id] });
                          qc.invalidateQueries({ queryKey: ['transit-cargo'] });
                        }} />}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardBody>
          )}
        </Card>
      </div>
    );
  };

  return (
    <div>
      <PageHead
        title="Manifests"
        lede="Who is booked on each trip, who has boarded, and the parcels aboard."
        actions={selectedTrip && mayReassign && trip && isOpenTrip(trip.status)
          ? <Button variant="danger" icon={AlertTriangle} onClick={() => { setReassignOpen(true); setReassignError(''); setReplacement(''); }}>Emergency reassign</Button>
          : null}
      />

      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Trip</h2>
            <p className="i-section__lede">Trips leaving from yesterday on, soonest first.</p>
          </div>
        </div>
        <OutOfDate query={tripsQ} subject="The trip list" />
        {chooser()}
      </section>

      <section className="i-section" style={{ marginTop: 32 }}>
        {!selectedTrip ? (
          ready && mayTrips && !isLost(tripsQ) && !tripsQ.isLoading && trips.length > 0
            ? <Card><Empty icon={Ticket} title="Choose a trip" body="Pick a trip above to see its live manifest." /></Card> : null
        ) : (
          <>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">{manifest?.trip?.routeName || trip?.routeName || 'Manifest'}</h2>
                <p className="i-section__lede">
                  {when(manifest?.trip?.departureAt || trip?.departureAt)}
                  {countdown && countdown !== 'Departed' ? ` · leaves in ${countdown}` : countdown === 'Departed' ? ' · departure time has passed' : ''}
                </p>
              </div>
              <Tabs
                value={tab}
                onValueChange={setTab}
                label="Manifest"
                options={[
                  { value: 'passengers', label: 'Passengers' },
                  { value: 'cargo', label: 'Cargo', count: parcels.length },
                ]}
              />
            </div>
            {tab === 'passengers' ? <OutOfDate query={manifestQ} subject="The manifest" /> : <OutOfDate query={cargoQ} subject="The parcels" />}
            {tab === 'passengers' ? passengersTab() : cargoTab()}
          </>
        )}
      </section>

      {/* Board by ID check */}
      <Dialog open={Boolean(boardTarget)} onClose={() => setBoardTarget(null)} title="Board by ID check" width={460}>
        {boardTarget && (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Avatar name={passengerName(boardTarget)} src={boardTarget.passenger?.profilePictureUrl || undefined} size={52} />
              <div style={{ minWidth: 0 }}>
                <div className="i-h3" style={{ overflowWrap: 'anywhere' }}>{passengerName(boardTarget)}</div>
                {boardTarget.passenger?.legalName && <div className="i-small">Name on ID: {boardTarget.passenger.legalName}</div>}
                <div className="i-small">Seat {(boardTarget.seats || []).map((s) => s.seatId).join(', ')} · <Code>{boardTarget.bookingRef}</Code></div>
              </div>
            </div>
            <p className="i-text" style={{ margin: 0 }}>
              Check the photo and the passenger's ID against this booking, then enter the AZM-ID they show you. The passenger is told at once and can report a boarding that was not them.
            </p>
            {boardError && <FormProblem>{boardError}</FormProblem>}
            <Input label="Passenger AZM-ID" placeholder="AZM-..." value={azamanId} onChange={(e) => setAzamanId(e.target.value)} />
            <div style={FOOT}>
              <Button variant="ghost" onClick={() => setBoardTarget(null)}>Cancel</Button>
              <Button variant="primary" busy={busy} disabled={!azamanId.trim()} onClick={board}>Board passenger</Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Board by the code on a counter ticket */}
      <Dialog open={mayBoard && Boolean(ticket)} onClose={closeTicket} title="Board by ticket code" width={460}>
        {ticket && (
          <form onSubmit={boardTicket} style={{ display: 'grid', gap: 14 }}>
            <div style={{ minWidth: 0 }}>
              <div className="i-h3" style={{ overflowWrap: 'anywhere' }}>{passengerName(ticket.row)}</div>
              <div className="i-small">Seat {seatsOf(ticket.row)} · <Code>{ticket.row.bookingRef}</Code></div>
            </div>
            {ticket.state === 'listed' && (
              <Notice tone="cool" icon={Ticket} role="status" title="The manifest shows this ticket boarded">
                The answer to your request was lost, so the manifest was read again. It shows this ticket boarded at {when(ticket.row.boarding?.at)}. If that was not you just now, check who is in the seat.
              </Notice>
            )}
            {ticket.state === 'unknown' && (
              <Notice tone="hold" icon={AlertTriangle} role="alert" title="It is not known whether this ticket boarded">
                {ticket.error && <div>{ticket.error}</div>}
                Check the manifest before letting the passenger on.
              </Notice>
            )}
            {!ticket.state && (
              <>
                <p className="i-text" style={{ margin: 0 }}>
                  Check that the reference on the passenger's ticket is the one above, then enter the code they show or read to you.
                </p>
                {ticket.error && <FormProblem>{ticket.error}</FormProblem>}
                <Input
                  label="Ticket code" hint="Six letters and numbers, printed on the ticket." value={ticket.code} disabled={ticket.busy}
                  autoComplete="off" autoCapitalize="characters" spellCheck={false}
                  onChange={(e) => setTicket({ ...ticket, code: e.target.value, error: '' })}
                />
              </>
            )}
            <div style={FOOT}>
              <Button type="button" variant="ghost" disabled={ticket.busy} onClick={closeTicket}>{ticket.state ? 'Close' : 'Cancel'}</Button>
              {ticket.state === 'unknown' && <Button type="button" variant="primary" busy={ticket.busy} onClick={() => checkTicket(ticket)}>Check the manifest</Button>}
              {!ticket.state && <Button type="submit" variant="primary" busy={ticket.busy} disabled={!ticket.code.trim()}>Board passenger</Button>}
            </div>
          </form>
        )}
      </Dialog>

      <ReservationAction act={payFor && { kind: 'paid', row: payFor, kept: true }} onClose={() => setPayFor(null)} />

      {/* A parcel */}
      <ParcelCode made={intake.made} onDone={intake.close} />

      <Dialog open={Boolean(parcelForm || intake.problem)} onClose={intake.close}
        title={parcelForm && trip && parcelForm.tripId === trip.id ? `Add a parcel to ${trip.routeName || `${trip.origin} to ${trip.destination}`}` : 'Add a parcel'} width={480}>
        {intake.problem && <FormProblem>{intake.problem}</FormProblem>}
        {parcelForm && (
          <div style={{ display: 'grid', gap: 14 }}>
            {parcelError && <FormProblem>{parcelError}</FormProblem>}
            <div style={PAIR}>
              <Input label="Sender" value={parcelForm.senderName} onChange={(e) => setParcelForm({ ...parcelForm, senderName: e.target.value })} />
              <Input label="Sender phone (optional)" value={parcelForm.senderPhone} onChange={(e) => setParcelForm({ ...parcelForm, senderPhone: e.target.value })} />
            </div>
            <div style={PAIR}>
              <Input label="Receiver" value={parcelForm.receiverName} onChange={(e) => setParcelForm({ ...parcelForm, receiverName: e.target.value })} />
              <Input label="Receiver phone" value={parcelForm.receiverPhone} onChange={(e) => setParcelForm({ ...parcelForm, receiverPhone: e.target.value })} />
            </div>
            <ParcelSize label="Parcel size" value={parcelForm.size} onChange={(size) => setParcelForm({ ...parcelForm, size })} />
            <Input label="What it is" placeholder="Document envelope" value={parcelForm.description} onChange={(e) => setParcelForm({ ...parcelForm, description: e.target.value })} />
            <div style={PAIR}>
              <Input label="Weight (kg)" type="number" min="0" step="0.1" inputMode="decimal" value={parcelForm.weightKg} onChange={(e) => setParcelForm({ ...parcelForm, weightKg: e.target.value })} />
              <Input label="Price (GHS)" inputMode="decimal" autoComplete="off" placeholder="25.00" value={parcelForm.priceGhs} onChange={(e) => setParcelForm({ ...parcelForm, priceGhs: e.target.value })} />
            </div>
            <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
              <input type="checkbox" checked={parcelForm.fragile} onChange={(e) => setParcelForm({ ...parcelForm, fragile: e.target.checked })} /> Fragile
            </label>
            <div style={FOOT}>
              <Button variant="ghost" disabled={intake.pending} onClick={intake.close}>Cancel</Button>
              <Button variant="primary" busy={busy || intake.pending} onClick={addParcel}>Add parcel</Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Emergency */}
      <Dialog open={reassignOpen} onClose={() => setReassignOpen(false)} title="Emergency reassignment" width={460}>
        <div style={{ display: 'grid', gap: 14 }}>
          <Notice tone="stop" icon={AlertTriangle}>
            This cancels this trip and moves its confirmed passengers and its parcels not yet on the road onto a new trip on the vehicle you choose.
          </Notice>
          {reassignError && <FormProblem>{reassignError}</FormProblem>}
          {!mayFleet ? <NoRight what="the vehicles" right="transit.fleet.view" />
            : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the vehicles" inline />
              : fleetQ.isLoading ? <Skel style={{ height: 40 }} />
                : (
                  <Select
                    label="Replacement vehicle"
                    value={replacement}
                    onChange={(e) => setReplacement(e.target.value)}
                    options={[{ value: '', label: 'Select a vehicle...' }, ...replacements.map((v) => ({ value: v.id, label: `${vehicleName(v)} (${v.licensePlate || 'no plate'})` }))]}
                  />
                )}
          <div style={FOOT}>
            <Button variant="ghost" onClick={() => setReassignOpen(false)}>Go back</Button>
            <Button variant="danger" busy={busy} disabled={tripsQ.isError || fleetQ.isError || manifestQ.isError || !replacement} onClick={reassign}>Move the trip now</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
