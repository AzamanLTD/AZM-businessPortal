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
  AlertTriangle, ArrowRight, CheckCircle2, DollarSign, MapPin, Package, Phone, Plus, QrCode, Scale, Shield, Ticket, Users,
} from 'lucide-react';
import { transitOpsApi, cargoApi } from '@/lib/marketplaceApi';
import {
  Avatar, Button, Card, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { LoadFailed, NoRight } from '@/components/transit/TransitBits';
import { cargoTotals, bookingStatusLabel, manifestSummary, manifestTrips, passengerName, toNumber } from '@/lib/transitManifestModel';
import { clock, isOpenTrip, serverSaid, usd, useRights, vehicleName, when } from '@/lib/transitView';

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
};
const BOOKING_TONE = { IN_PROGRESS: 'go', COMPLETED: 'neutral', NO_SHOW: 'stop' };
const BLANK_PARCEL = { senderName: '', senderPhone: '', receiverName: '', receiverPhone: '', description: '', weightKg: '', priceUsdc: '', fragile: false };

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
    if (!ready) return <Skel style={{ height: 44 }} />;
    if (!mayTrips) return <NoRight what="the trips" right="transit.trips.view" />;
    if (tripsQ.isError) return <LoadFailed query={tripsQ} subject="the trips" />;
    if (tripsQ.isLoading) return <Skel style={{ height: 44 }} />;
    if (trips.length === 0) return <Empty icon={Ticket} title="No trips from yesterday on" body="Trips are made under Trips; the manifest of each shows here." />;
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {trips.map((t) => (
          <Button
            key={t.id} size="sm" variant={selectedTrip === t.id ? 'primary' : 'outline'} icon={MapPin} aria-pressed={selectedTrip === t.id}
            onClick={() => { setSelectedTrip(t.id); setTab('passengers'); }}
          >
            {t.origin} to {t.destination}, {new Date(t.departureAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
          </Button>
        ))}
      </div>
    );
  };

  const passengersTab = () => {
    if (!mayManifest) return <NoRight what="the manifest" right="transit.manifests.view" />;
    if (manifestQ.isError) return <LoadFailed query={manifestQ} subject="the manifest" />;
    const loading = manifestQ.isLoading;
    const passengers = manifest?.passengers || [];
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="i-stat-row">
          <StatCard label="Passengers" icon={Users} value={`${summary.boarded}/${summary.booked}`} hint={`${summary.waiting} not yet boarded${summary.noShow > 0 ? `, ${summary.noShow} no-show` : ''}`} loading={loading} />
          <StatCard label="Fares held" icon={DollarSign} value={usd(summary.heldUsdc)} hint="USDC paid in Azaman, released after the trip" loading={loading} />
          <StatCard
            label="Boarding" icon={QrCode} value={`${summary.progressPct}%`} loading={loading}
            hint={manifest?.boardingWindow ? `Opens ${clock(manifest.boardingWindow.opensAt)}, closes ${clock(manifest.boardingWindow.closesAt)}` : undefined}
          />
        </div>
        <Card flush>
          <div style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--line)' }}>
            <h3 className="i-h2" style={{ margin: 0 }}>Passenger manifest</h3>
            <span style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>
              {manifest?.policy?.allowIdCheck ? 'Board by QR scan in the app, or by ID check here.' : 'This business boards by QR scan only.'}
            </span>
          </div>
          {loading ? <div style={{ padding: 14 }}><Skel style={{ height: 120 }} /></div> : passengers.length === 0 ? (
            <Empty icon={Users} title="No passengers booked yet" body="Confirmed bookings for this trip show here, by seat." />
          ) : (
            <div>
              {passengers.map((p) => {
                const pay = PAYMENT[p.payment] || { label: p.payment || 'Payment unknown', tone: 'neutral' };
                return (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
                    <Avatar name={passengerName(p)} src={p.passenger?.profilePictureUrl || undefined} size={34} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ font: '620 var(--t-sm)/1.3 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' }}>
                        {passengerName(p)}
                        {p.passenger?.idVerified && <Shield size={12} aria-label="ID verified" style={{ marginLeft: 4, color: 'var(--accent-ink)', verticalAlign: '-1px' }} />}
                      </div>
                      <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)', overflowWrap: 'anywhere' }}>
                        Seat {(p.seats || []).map((s) => s.seatId).join(', ') || '—'} · {p.bookingRef}
                        {p.passenger?.azamanId ? ` · ${p.passenger.azamanId}` : ''}
                        {p.passenger?.legalName ? ` · ID name: ${p.passenger.legalName}` : ''}
                      </div>
                      {p.boarding?.method === 'ID_CHECK' && !p.boarding.passengerConfirmedAt && (
                        <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>Boarded by ID check; the passenger has not confirmed it yet.</div>
                      )}
                    </div>
                    <span className="i-num" style={{ font: '500 var(--t-sm)/1 var(--font)', color: 'var(--text-2)' }}>{usd(p.amountUsdc)}</span>
                    <Tag tone={pay.tone}>{pay.label}</Tag>
                    <Tag tone={BOOKING_TONE[p.status] || 'neutral'}>
                      {p.status === 'IN_PROGRESS' && <CheckCircle2 size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />}
                      {bookingStatusLabel(p.status)}
                    </Tag>
                    {p.canBoardById && mayBoard && (
                      <Button size="sm" variant="outline" onClick={() => { setBoardTarget(p); setAzamanId(''); setBoardError(''); }}>Board by ID</Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    );
  };

  const cargoTab = () => {
    if (!mayCargo) return <NoRight what="the parcels" right="transit.cargo.view" />;
    if (cargoQ.isError) return <LoadFailed query={cargoQ} subject="the parcels" />;
    const loading = cargoQ.isLoading;
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="i-stat-row">
          <StatCard label="Parcels" icon={Package} value={parcels.length} loading={loading} />
          <StatCard label="Total weight" icon={Scale} value={`${totalWeight.toFixed(1)} kg`} loading={loading} />
          <StatCard label="Cargo value" icon={DollarSign} value={usd(cargoValue)} hint="USDC" loading={loading} />
        </div>
        <Card flush>
          <div style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--line)' }}>
            <h3 className="i-h2" style={{ margin: 0 }}>Parcels on this trip</h3>
            {mayMoveCargo && (
              <Button size="sm" variant="primary" icon={Plus} disabled={!parcelsShownForTrip}
                onClick={() => { setParcelForm({ ...BLANK_PARCEL, tripId: selectedTrip }); setParcelError(''); }}>Add parcel</Button>
            )}
          </div>
          {loading ? <div style={{ padding: 14 }}><Skel style={{ height: 100 }} /></div> : parcels.length === 0 ? (
            <Empty icon={Package} title="No cargo on this trip" body="Parcels added for this trip show here." />
          ) : parcels.map((p) => {
            const meta = PARCEL[p.status] || { label: p.status, tone: 'neutral' };
            const canAdvance = FLOW.includes(p.status) && FLOW.indexOf(p.status) < FLOW.length - 1;
            return (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ font: '620 var(--t-sm)/1.3 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' }}>{p.description}</span>
                    {p.fragile && <Tag tone="hold">Fragile</Tag>}
                  </div>
                  <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)', overflowWrap: 'anywhere' }}>
                    {toNumber(p.weightKg)} kg to {p.receiverName}
                    {p.receiverPhone && <><Phone size={11} style={{ margin: '0 4px', verticalAlign: '-1px' }} />{p.receiverPhone}</>}
                    {toNumber(p.priceUsdc) > 0 && <span style={{ marginLeft: 8, color: 'var(--text-2)', fontWeight: 600 }}>{usd(p.priceUsdc)} USDC</span>}
                  </div>
                </div>
                <Tag tone={meta.tone}>{meta.label}</Tag>
                {mayMoveCargo && canAdvance && (
                  <Button size="xs" variant="ghost" iconOnly icon={ArrowRight} busy={moving === p.id} aria-label={`Move to ${PARCEL[FLOW[FLOW.indexOf(p.status) + 1]].label.toLowerCase()}`} title="Next step" onClick={() => advance(p)} />
                )}
              </div>
            );
          })}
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
          ? <Button variant="danger" icon={AlertTriangle} onClick={() => { setReassignOpen(true); setReassignError(''); setReplacement(''); }}>Emergency</Button>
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

      <section className="i-section" style={{ marginTop: 22 }}>
        {!selectedTrip ? (
          ready && mayTrips && !tripsQ.isError && !tripsQ.isLoading && trips.length > 0
            ? <Empty icon={Ticket} title="Choose a trip" body="Pick a trip above to see its live manifest." /> : null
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
              <div>
                <div style={{ font: '640 var(--t-md)/1.3 var(--font)', color: 'var(--text)' }}>{passengerName(boardTarget)}</div>
                {boardTarget.passenger?.legalName && <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>Name on ID: {boardTarget.passenger.legalName}</div>}
                <div style={{ font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' }}>Seat {(boardTarget.seats || []).map((s) => s.seatId).join(', ')} · {boardTarget.bookingRef}</div>
              </div>
            </div>
            <p style={{ margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' }}>
              Check the photo and the passenger's ID against this booking, then enter the AZM-ID they show you. The passenger is told at once and can report a boarding that was not them.
            </p>
            {boardError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{boardError}</div>}
            <Input label="Passenger AZM-ID" placeholder="AZM-..." value={azamanId} onChange={(e) => setAzamanId(e.target.value)} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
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
          <div style={{ display: 'grid', gap: 12 }}>
            {parcelError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{parcelError}</div>}
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Sender" value={parcelForm.senderName} onChange={(e) => setParcelForm({ ...parcelForm, senderName: e.target.value })} />
              <Input label="Sender phone (optional)" value={parcelForm.senderPhone} onChange={(e) => setParcelForm({ ...parcelForm, senderPhone: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Receiver" value={parcelForm.receiverName} onChange={(e) => setParcelForm({ ...parcelForm, receiverName: e.target.value })} />
              <Input label="Receiver phone" value={parcelForm.receiverPhone} onChange={(e) => setParcelForm({ ...parcelForm, receiverPhone: e.target.value })} />
            </div>
            <Input label="What it is" placeholder="Document envelope" value={parcelForm.description} onChange={(e) => setParcelForm({ ...parcelForm, description: e.target.value })} />
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
              <Input label="Weight (kg)" type="number" min="0" step="0.1" inputMode="decimal" value={parcelForm.weightKg} onChange={(e) => setParcelForm({ ...parcelForm, weightKg: e.target.value })} />
              <Input label="Price (USDC)" type="number" min="0" step="0.01" inputMode="decimal" value={parcelForm.priceUsdc} onChange={(e) => setParcelForm({ ...parcelForm, priceUsdc: e.target.value })} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--text)' }}>
              <input type="checkbox" checked={parcelForm.fragile} onChange={(e) => setParcelForm({ ...parcelForm, fragile: e.target.checked })} /> Fragile
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setParcelForm(null)}>Cancel</Button>
              <Button variant="primary" busy={busy} onClick={addParcel}>Add parcel</Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Emergency */}
      <Dialog open={reassignOpen} onClose={() => setReassignOpen(false)} title="Emergency reassignment" width={460}>
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', gap: 10, padding: 12, borderRadius: 'var(--r3)', background: 'var(--stop-bg)', border: '1px solid var(--stop-edge)', color: 'var(--stop)', font: '500 var(--t-sm)/1.45 var(--font)' }}>
            <AlertTriangle size={16} style={{ flex: 'none', marginTop: 1 }} />
            <span>This cancels this trip and moves its confirmed passengers and its parcels not yet on the road onto a new trip on the vehicle you choose.</span>
          </div>
          {reassignError && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{reassignError}</div>}
          {!mayFleet ? <NoRight what="the vehicles" right="transit.fleet.view" />
            : fleetQ.isError ? <LoadFailed query={fleetQ} subject="the vehicles" inline />
              : fleetQ.isLoading ? <Skel style={{ height: 36 }} />
                : (
                  <Select
                    label="Replacement vehicle"
                    value={replacement}
                    onChange={(e) => setReplacement(e.target.value)}
                    options={[{ value: '', label: 'Select a vehicle...' }, ...replacements.map((v) => ({ value: v.id, label: `${vehicleName(v)} (${v.licensePlate || 'no plate'})` }))]}
                  />
                )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setReassignOpen(false)}>Go back</Button>
            <Button variant="danger" busy={busy} disabled={!replacement} onClick={reassign}>Move the trip now</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
