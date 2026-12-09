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
  AlertTriangle, ArrowRight, DollarSign, MapPin, Package, Phone, Plus, QrCode, Scale, Shield, Ticket, Users,
} from 'lucide-react';
import { transitOpsApi, cargoApi } from '@/lib/marketplaceApi';
import {
  Avatar, Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { Code, FormProblem, LoadFailed, NoRight, Notice } from '@/components/transit/TransitBits';
import { cargoTotals, bookingStatusLabel, manifestSummary, manifestTrips, passengerName, toNumber } from '@/lib/transitManifestModel';
import { clock, humanize, isOpenTrip, serverSaid, usd, useRights, vehicleName, when } from '@/lib/transitView';
import { useCediRate } from '@/lib/CediRate';
import { fmtGhs } from '@/lib/cedi';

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
const FLOW = ['PENDING', 'LOADED', 'IN_TRANSIT', 'DELIVERED'];
const PAYMENT = {
  HELD: { label: 'Fare held', tone: 'hold' },
  PAID_OUT: { label: 'Fare paid out', tone: 'go' },
  UNPAID: { label: 'Not paid in the app', tone: 'neutral' },
  REPORTED: { label: 'Fare reported', tone: 'stop' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },
  // A ticket sold at the counter for cash: the money is the business's already.
  CASH: { label: 'Paid cash at the counter', tone: 'go' },
};
const BOOKING_TONE = { IN_PROGRESS: 'go', COMPLETED: 'neutral', NO_SHOW: 'stop' };
const BLANK_PARCEL = { senderName: '', senderPhone: '', receiverName: '', receiverPhone: '', description: '', weightKg: '', priceUsdc: '', fragile: false };
// Two fields side by side, one above the other on a phone.
const PAIR = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };
// A trip to choose: its words may wrap on a narrow screen rather than run off it.
const CHIP = { maxWidth: '100%', height: 'auto', minHeight: 'var(--h-sm)', padding: '6px 14px', whiteSpace: 'normal', textAlign: 'left', lineHeight: 1.3 };
// The trip chosen among the others: the business colour's tint behind it, its ink on the words.
const CHOSEN = { ...CHIP, '--btn-bg': 'var(--accent-soft)', '--btn-hover': 'var(--accent-soft)', '--btn-line': 'var(--accent-ink)', '--btn-fg': 'var(--accent-ink)' };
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

export default function TransitManifests() {
  const { rate } = useCediRate();
  const qc = useQueryClient();
  const { ready, can } = useRights();
  const mayTrips = can('transit.trips.view');
  const mayManifest = can('transit.manifests.view');
  const mayBoard = can('transit.manifests.manage');
  const mayCargo = can('transit.cargo.view');
  const mayMoveCargo = can('transit.cargo.manage');
  const mayReassign = can('transit.trips.manage');
  const mayFleet = can('transit.fleet.view');

  const [selectedTrip, setSelectedTrip] = useState(null);
  const [tab, setTab] = useState('passengers');
  const [boardTarget, setBoardTarget] = useState(null);
  const [azamanId, setAzamanId] = useState('');
  const [ticketText, setTicketText] = useState('');
  const [ticketError, setTicketError] = useState('');
  const [boardError, setBoardError] = useState('');
  const [busy, setBusy] = useState(false);
  const [parcelForm, setParcelForm] = useState(null);
  const [parcelError, setParcelError] = useState('');
  const [moving, setMoving] = useState(null);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [reassignError, setReassignError] = useState('');

  const tripsQ = useQuery({
    queryKey: ['transit-ops-trips'],
    queryFn: async () => {
      const answer = await transitOpsApi.trips();
      const list = Array.isArray(answer) ? answer : answer?.trips;
      if (!Array.isArray(list)) throw new Error('The server answered the trip list in a shape this page does not know.');
      return list;
    },
    enabled: ready && mayTrips,
  });
  const trips = manifestTrips(tripsQ.data || []);
  const trip = trips.find((t) => t.id === selectedTrip) || null;

  const manifestQ = useQuery({
    queryKey: ['transit-manifest', selectedTrip],
    queryFn: async () => {
      const answer = await transitOpsApi.liveManifest(selectedTrip);
      if (!answer || typeof answer.manifest !== 'object' || answer.manifest === null) throw new Error('The server answered the manifest in a shape this page does not know.');
      return answer.manifest;
    },
    enabled: ready && Boolean(selectedTrip) && mayManifest,
    placeholderData: NO_PLACEHOLDER,
  });
  const manifest = manifestQ.data || null;

  const cargoQ = useQuery({
    queryKey: ['transit-manifest-cargo', selectedTrip],
    queryFn: async () => {
      const answer = await cargoApi.list({ tripId: selectedTrip });
      if (!answer || !Array.isArray(answer.parcels)) throw new Error('The server answered the parcels in a shape this page does not know.');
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
    setParcelForm(null);
    setParcelError('');
    setBoardTarget(null);
    setAzamanId('');
    setBoardError('');
  }, [selectedTrip]);

  const fleetQ = useQuery({
    queryKey: ['transit-fleet-for-manifest'],
    queryFn: async () => {
      const answer = await transitOpsApi.fleet();
      if (!answer || !Array.isArray(answer.fleet)) throw new Error('The server answered the fleet in a shape this page does not know.');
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
  const { weightKg: totalWeight, revenueUsdc: cargoValue } = cargoTotals(parcels);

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

  // A counter ticket: its QR text (scanned into the field) or its booking ref and code typed.
  const boardTicket = async () => {
    const text = ticketText.trim();
    if (!text) { setTicketError('Scan the ticket, or type its booking reference and code.'); return; }
    const parts = text.split(/[\s,]+/).filter(Boolean);
    const body = /^AZT1\./i.test(text) ? { ticket: text } : { bookingRef: parts[0], code: parts[1] || '' };
    setBusy(true);
    setTicketError('');
    try {
      const out = await transitOpsApi.boardTicket(body);
      toast.go(`${out?.buyerName || 'Passenger'} boarded, seat ${(out?.seats || []).map((s) => s.seatId).join(', ')}`);
      setTicketText('');
      refreshManifest();
    } catch (e) {
      // The server's words: no such ticket, outside the window, already boarded.
      setTicketError(serverSaid(e, 'This ticket could not be boarded.'));
    }
    setBusy(false);
  };

  const addParcel = async () => {
    const f = parcelForm;
    const weightKg = Number(f.weightKg);
    const priceUsdc = Number(f.priceUsdc);
    if (!f.senderName.trim() || !f.receiverName.trim() || !f.receiverPhone.trim() || !f.description.trim()) {
      setParcelError('Fill in who sends it, who receives it (and their phone), and what it is.'); return;
    }
    if (!Number.isFinite(weightKg) || weightKg <= 0) { setParcelError('The weight is a number of kilograms above 0.'); return; }
    if (!Number.isFinite(priceUsdc) || priceUsdc < 0) { setParcelError('The price is an amount in USDC.'); return; }
    // The trip the form was opened for, and only while it is still the one on screen.
    if (!f.tripId || f.tripId !== selectedTrip) {
      setParcelError('This form was opened for another trip. Close it and add the parcel from the trip on screen.');
      return;
    }
    const body = {
      transitTripId: f.tripId, senderName: f.senderName.trim(), receiverName: f.receiverName.trim(), receiverPhone: f.receiverPhone.trim(),
      description: f.description.trim(), weightKg, priceUsdc, fragile: f.fragile,
    };
    if (f.senderPhone.trim()) body.senderPhone = f.senderPhone.trim();
    setBusy(true);
    setParcelError('');
    try {
      await cargoApi.create(body);
      toast.go('Parcel added');
      setParcelForm(null);
      refreshManifest();
    } catch (e) {
      setParcelError(serverSaid(e, 'The parcel could not be added.'));
    }
    setBusy(false);
  };

  const advance = async (p) => {
    const next = FLOW[FLOW.indexOf(p.status) + 1];
    setMoving(p.id);
    try {
      await cargoApi.updateStatus(p.id, next);
      toast.go(`Parcel is now ${PARCEL[next].label.toLowerCase()}`);
      refreshManifest();
    } catch (e) {
      toast.stop(serverSaid(e, 'The status could not be changed.'));
    }
    setMoving(null);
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
    if (tripsQ.isError) return <Card><LoadFailed query={tripsQ} subject="the trips" /></Card>;
    if (tripsQ.isLoading) return <Skel style={{ height: 40 }} />;
    if (trips.length === 0) return <Card><Empty icon={Ticket} title="No trips from yesterday on" body="Trips are made under Trips; the manifest of each shows here." /></Card>;
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {trips.map((t) => {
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
    );
  };

  const passengersTab = () => {
    if (!mayManifest) return <NoRight what="the manifest" right="transit.manifests.view" />;
    if (manifestQ.isError) return <Card><LoadFailed query={manifestQ} subject="the manifest" /></Card>;
    const loading = manifestQ.isLoading;
    const passengers = manifest?.passengers || [];
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="i-stat-row">
          <StatCard label="Passengers" icon={Users} value={`${summary.boarded}/${summary.booked}`} hint={`${summary.waiting} not yet boarded${summary.noShow > 0 ? `, ${summary.noShow} no-show` : ''}`} loading={loading} />
          <StatCard label="Fares held" icon={DollarSign} value={usd(summary.heldUsdc, rate)} hint="Paid in Azaman, released after the trip. In cedis at the current rate" loading={loading} />
          <StatCard
            label="Boarding" icon={QrCode} value={`${summary.progressPct}%`} loading={loading}
            hint={manifest?.boardingWindow ? `Opens ${clock(manifest.boardingWindow.opensAt)}, closes ${clock(manifest.boardingWindow.closesAt)}` : undefined}
          />
        </div>
        <Card>
          <CardHead style={{ flexWrap: 'wrap' }}>
            <h3 className="i-h3">Passenger manifest</h3>
            <span className="i-small">
              {manifest?.policy?.allowIdCheck ? 'Board by QR scan in the app, or by ID check here.' : 'This business boards by QR scan only.'}
            </span>
          </CardHead>
          {loading ? <CardBody><Skel style={{ height: 160 }} /></CardBody> : passengers.length === 0 ? (
            <Empty icon={Users} title="No passengers booked yet" body="Confirmed bookings for this trip show here, by seat." />
          ) : (
            <CardBody>
              <div className="i-rows">
                {passengers.map((p) => {
                  const pay = PAYMENT[p.payment] || { label: p.payment ? humanize(p.payment) : 'Payment unknown', tone: 'neutral' };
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
                            Seat {(p.seats || []).map((s) => s.seatId).join(', ') || '—'} · <Code>{p.bookingRef}</Code>
                            {p.passenger?.azamanId ? <> · <Code>{p.passenger.azamanId}</Code></> : ''}
                            {p.passenger?.legalName ? ` · ID name: ${p.passenger.legalName}` : ''}
                          </div>
                          {p.boarding?.method === 'ID_CHECK' && !p.boarding.passengerConfirmedAt && (
                            <div className="i-row__meta">Boarded by ID check; the passenger has not confirmed it yet.</div>
                          )}
                        </div>
                      </div>
                      <div className="i-row__end" style={END}>
                        <span className="i-num" style={{ color: 'var(--text)', fontWeight: 500 }}>{p.amountGhs != null ? fmtGhs(p.amountGhs) : usd(p.amountUsdc, rate)}</span>
                        {p.channel === 'COUNTER' && <Tag tone="neutral">Counter</Tag>}
                        <Tag tone={pay.tone}>{pay.label}</Tag>
                        <Tag tone={BOOKING_TONE[p.status] || 'neutral'}>{bookingStatusLabel(p.status)}</Tag>
                        {p.canBoardById && mayBoard && (
                          <Button size="sm" onClick={() => { setBoardTarget(p); setAzamanId(''); setBoardError(''); }}>Board by ID</Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardBody>
          )}
        </Card>
        {mayBoard && (
          <Card>
            <CardHead style={{ flexWrap: 'wrap' }}>
              <h3 className="i-h3">Board a counter ticket</h3>
              <span className="i-small">Scan the ticket&apos;s code, or type its booking reference and code.</span>
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 12 }}>
              {ticketError && <FormProblem>{ticketError}</FormProblem>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                <div style={{ flex: '1 1 260px' }}>
                  <Input
                    label="Ticket" value={ticketText} placeholder="TRN-0A1B2C3D ABC234" autoComplete="off"
                    onChange={(e) => setTicketText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') boardTicket(); }}
                  />
                </div>
                <Button icon={Ticket} onClick={boardTicket} busy={busy}>Board</Button>
              </div>
            </CardBody>
          </Card>
        )}
      </div>
    );
  };

  const cargoTab = () => {
    if (!mayCargo) return <NoRight what="the parcels" right="transit.cargo.view" />;
    if (cargoQ.isError) return <Card><LoadFailed query={cargoQ} subject="the parcels" /></Card>;
    const loading = cargoQ.isLoading;
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="i-stat-row">
          <StatCard label="Parcels" icon={Package} value={parcels.length} loading={loading} />
          <StatCard label="Total weight" icon={Scale} value={`${totalWeight.toFixed(1)} kg`} loading={loading} />
          <StatCard label="Cargo value" icon={DollarSign} value={usd(cargoValue, rate)} hint="In cedis at the current rate" loading={loading} />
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
                  const canAdvance = FLOW.includes(p.status) && FLOW.indexOf(p.status) < FLOW.length - 1;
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
                          {toNumber(p.priceUsdc) > 0 && <span className="i-num" style={{ marginLeft: 10, color: 'var(--text-2)', fontWeight: 500 }}>{usd(p.priceUsdc, rate)}</span>}
                        </div>
                      </div>
                      <div className="i-row__end">
                        <Tag tone={meta.tone}>{meta.label}</Tag>
                        {mayMoveCargo && canAdvance && (
                          <Button size="sm" variant="ghost" iconOnly icon={ArrowRight} busy={moving === p.id} aria-label={`Move to ${PARCEL[FLOW[FLOW.indexOf(p.status) + 1]].label.toLowerCase()}`} title="Next step" onClick={() => advance(p)} />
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
        {chooser()}
      </section>

      <section className="i-section" style={{ marginTop: 32 }}>
        {!selectedTrip ? (
          ready && mayTrips && !tripsQ.isError && !tripsQ.isLoading && trips.length > 0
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

      {/* A parcel */}
      <Dialog open={Boolean(parcelForm)} onClose={() => setParcelForm(null)}
        title={parcelForm && trip && parcelForm.tripId === trip.id ? `Add a parcel to ${trip.routeName || `${trip.origin} to ${trip.destination}`}` : 'Add a parcel'} width={480}>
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
            <Input label="What it is" placeholder="Document envelope" value={parcelForm.description} onChange={(e) => setParcelForm({ ...parcelForm, description: e.target.value })} />
            <div style={PAIR}>
              <Input label="Weight (kg)" type="number" min="0" step="0.1" inputMode="decimal" value={parcelForm.weightKg} onChange={(e) => setParcelForm({ ...parcelForm, weightKg: e.target.value })} />
              <Input label="Price (USDC)" type="number" min="0" step="0.01" inputMode="decimal" value={parcelForm.priceUsdc} onChange={(e) => setParcelForm({ ...parcelForm, priceUsdc: e.target.value })} />
            </div>
            <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
              <input type="checkbox" checked={parcelForm.fragile} onChange={(e) => setParcelForm({ ...parcelForm, fragile: e.target.checked })} /> Fragile
            </label>
            <div style={FOOT}>
              <Button variant="ghost" onClick={() => setParcelForm(null)}>Cancel</Button>
              <Button variant="primary" busy={busy} onClick={addParcel}>Add parcel</Button>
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
            <Button variant="danger" busy={busy} disabled={!replacement} onClick={reassign}>Move the trip now</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
