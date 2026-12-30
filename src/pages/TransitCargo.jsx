/**
 * Cargo: parcels carried on a business's trips, from loading to delivery.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business-os/transit/cargo (transit.cargo.view) sends { success, parcels: [...] },
 *     newest first, each with `transitTrip` { origin, destination, departureAt, routeName };
 *     it honours ?tripId= and ?status=
 *   - a parcel's status is PENDING, LOADED, IN_TRANSIT, DELIVERED, RETURNED or LOST
 *   - POST (transit.cargo.manage) is refused by the database without a name, receiver phone and
 *     description, and with a weight or price that is not a number; weightKg is a number and
 *     priceGhs the price in cedis, sent as it was typed
 *   - PATCH /:id { priceGhs } gives a price to a parcel written down before prices were in cedis
 *   - POST answers { parcel, handoverCode }: the receiver's code, shown this once. The steps after
 *     that (hand over by code, send back, lost, another trip) are in components/transit/ParcelSteps
 *   - the trip names come from GET /api/marketplace/business/trips (owner or staff holding
 *     transit.trips.view / .manage; an admin looking in is refused)
 */
import { useLocation } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Link as LinkIcon, Package, Plus, Truck } from '@/components/icons';
import { cargoApi, transit as transitApi } from '@/lib/marketplaceApi';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import ParcelLimits, { ParcelSize } from '@/components/transit/ParcelLimits';
import { toast } from '@/lib/toast';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, isLost } from '@/lib/liveRead';
import { FormProblem, LoadFailed, NoRight } from '@/components/transit/TransitBits';
import { useParcelIntake, intakeReceipt, intakeRefused, checkBoard } from '@/lib/parcelIntake';
import ParcelPrice, { PRICE_PROBLEM } from '@/components/transit/ParcelPrice';
import ParcelSteps, { ParcelCode } from '@/components/transit/ParcelSteps';
import WaybillLookup from '@/components/transit/WaybillLookup';
import ParcelRecord from '@/components/transit/ParcelRecord';
import { cediAmount, isOpenTrip, serverSaid, toNum, useRights, when } from '@/lib/transitView';
import { safeUrl } from '@/lib/safeUrl';

const COLUMNS = [
  { key: 'PENDING', label: 'Waiting', tone: 'neutral' },
  { key: 'LOADED', label: 'Loaded', tone: 'cool' },
  { key: 'IN_TRANSIT', label: 'On the road', tone: 'hold' },
  { key: 'DELIVERED', label: 'Delivered', tone: 'go' },
  { key: 'RETURNED', label: 'Returned', tone: 'neutral' },
  { key: 'LOST', label: 'Lost', tone: 'stop' },
];
const BLANK = {
  transitTripId: '', senderName: '', senderPhone: '', receiverName: '', receiverPhone: '', receiverAddress: '',
  description: '', size: '', weightKg: '', priceGhs: '', fragile: false, notes: '',
};
// Two fields side by side, one above the other on a phone.
const PAIR = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };
// A quiet fact with a small icon in front.
const FACT = { display: 'flex', alignItems: 'center', gap: 6 };

const tripLabel = (t) => `${t.origin} to ${t.destination}, ${when(t.departureAt)}`;

export default function TransitCargo() {
  const qc = useQueryClient();
  const { isAdminView, user, bizProfile } = useAuth();
  const rights = usePermission();
  const location = useLocation();
  const link = new URLSearchParams(location.search);
  const linkedTrip = bizProfile?.id && link.get('business') === String(bizProfile.id) &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(link.get('requests') || '') ? link.get('requests') : null;
  const { ready, can } = useRights();
  const mayView = can('transit.cargo.view');
  const mayManage = Boolean(rights.status === 'resolved' && !isAdminView && user?.id && bizProfile?.id && mayView && can('transit.cargo.manage'));
  const mayTrips = can(['transit.trips.view', 'transit.trips.manage']);

  const [filterTrip, setFilterTrip] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const intake = useParcelIntake(user?.id, bizProfile?.id, mayManage);
  const { form, setForm, pending: busy } = intake;
  const [formError, setFormError] = useState('');


  const cargoQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-cargo', filterTrip, filterStatus, user?.id, bizProfile?.id],
    placeholderData: () => undefined,
    queryFn: async () => {
      const params = {};
      if (filterTrip) params.tripId = filterTrip;
      if (filterStatus) params.status = filterStatus;
      const answer = await cargoApi.list(params, bizProfile?.id);
      if (!answer || !Array.isArray(answer.parcels)) throw new Error('The answer about the parcels could not be read.');
      return answer.parcels;
    },
    enabled: ready && mayView,
  });
  const parcels = cargoQ.data || [];

  const tripsQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-trips', user?.id, bizProfile?.id],
    placeholderData: () => undefined,
    queryFn: async () => {
      const answer = await transitApi.list({}, bizProfile?.id);
      if (!answer || !Array.isArray(answer.trips)) throw new Error('The answer about the trip list could not be read.');
      return answer.trips;
    },
    enabled: ready && !isAdminView && mayTrips,
  });
  const trips = tripsQ.data || [];
  const openTrips = trips.filter((t) => isOpenTrip(t.status));
  const refresh = (step) => {
    if (step === 'move') qc.invalidateQueries({ queryKey: ['transit-trips', user?.id, bizProfile?.id] });
    qc.invalidateQueries({ queryKey: ['transit-cargo'] });
    qc.invalidateQueries({ queryKey: ['transit-manifest-cargo'] });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy || !mayManage || !form) return;
    const f = form;
    if (!f.transitTripId) { setFormError('Choose the trip that carries it.'); return; }
    if (!f.senderName.trim() || !f.receiverName.trim() || !f.receiverPhone.trim() || !f.description.trim()) {
      setFormError('Fill in who sends it, who receives it (and their phone), and what it is.'); return;
    }
    const weightKg = Number(f.weightKg);
    const priceGhs = cediAmount(f.priceGhs, { allowZero: true });
    if (!Number.isFinite(weightKg) || weightKg <= 0) { setFormError('The weight is a number of kilograms above 0.'); return; }
    if (priceGhs === null) { setFormError(PRICE_PROBLEM); return; }
    const body = {
      transitTripId: f.transitTripId, senderName: f.senderName.trim(), receiverName: f.receiverName.trim(),
      receiverPhone: f.receiverPhone.trim(), description: f.description.trim(), weightKg, priceGhs, fragile: f.fragile,
    };
    if (f.size) body.size = f.size;
    for (const k of ['senderPhone', 'receiverAddress', 'notes']) if (f[k].trim()) body[k] = f[k].trim();
    setFormError('');
    await intake.send(body, err => setFormError(serverSaid(err, 'The parcel could not be added.')),
      () => toast.go('Parcel added'), refresh);
  };

  // ── what is shown ───────────────────────────────────────────────────────
  const loading = !ready || cargoQ.isLoading;
  const failed = isLost(cargoQ);
  const inStatus = (...s) => parcels.filter((p) => s.includes(p.status)).length;

  const board = () => {
    if (!ready) return <Skel style={{ height: 260 }} />;
    if (!mayView) return <NoRight what="the cargo" right="transit.cargo.view" />;
    if (isLost(cargoQ)) return <Card><LoadFailed query={cargoQ} subject="the parcels" /></Card>;
    if (cargoQ.isLoading) return <Skel style={{ height: 260 }} />;
    if (parcels.length === 0) {
      return (
        <Card>
          <Empty
            icon={Package}
            title={filterTrip || filterStatus ? 'No parcel matches these filters' : 'No parcels'}
            body={filterTrip || filterStatus ? 'Change a filter to see the rest.' : 'A parcel is added against a trip, and shows here from loading to delivery.'}
          />
        </Card>
      );
    }
    return (
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: `repeat(${COLUMNS.length}, minmax(232px, 1fr))`, overflowX: 'auto', alignItems: 'start', paddingBottom: 4 }}>
        {COLUMNS.map((col) => {
          const here = parcels.filter((p) => p.status === col.key);
          return (
            <Card key={col.key}>
              <CardHead>
                <span>{col.label}</span>
                <span className="i-count">{here.length}</span>
              </CardHead>
              <CardBody style={{ padding: 12 }}>
                <div style={{ display: 'grid', gap: 10 }}>
                  {here.length === 0 && <div className="i-small" style={{ textAlign: 'center', padding: '16px 0' }}>None</div>}
                  {here.map((p) => (
                    <div key={p.id} className="i-well" style={{ padding: 12, display: 'grid', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                        <div style={{ minWidth: 0 }}>
                          <div className="i-strong" style={{ fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{p.senderName}</div>
                          <div className="i-small" style={{ overflowWrap: 'anywhere' }}>to {p.receiverName}</div>
                        </div>
                        {p.fragile && <Tag tone="hold">Fragile</Tag>}
                      </div>
                      <div className="i-text" style={{ overflowWrap: 'anywhere' }}>{p.description}</div>
                      <div className="i-small" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: 'var(--text-2)' }}>
                        <span className="i-num">{toNum(p.weightKg) == null ? '—' : `${toNum(p.weightKg)} kg`}</span>
                        <ParcelPrice businessId={bizProfile?.id} parcel={p} mayManage={mayManage} onSaved={refresh} />
                      </div>
                      {p.waybillNumber && <div className="i-small i-num">{p.waybillNumber}</div>}
                      {p.transitTrip && (
                        <div className="i-small">{p.transitTrip.routeName || `${p.transitTrip.origin} to ${p.transitTrip.destination}`}, {when(p.transitTrip.departureAt)}</div>
                      )}
                      {p.loadedAt && <div className="i-small" style={FACT}><Clock size={14} strokeWidth={1.75} aria-hidden style={{ flex: 'none' }} /> Loaded {when(p.loadedAt)}</div>}
                      {p.deliveredAt && <div className="i-small" style={{ ...FACT, color: 'var(--go)' }}><CheckCircle2 size={14} strokeWidth={1.75} aria-hidden style={{ flex: 'none' }} /> Delivered {when(p.deliveredAt)}</div>}
                      {safeUrl(p.proofOfDeliveryUrl) && (
                        <div className="i-small">
                          <a className="i-link" href={safeUrl(p.proofOfDeliveryUrl)} target="_blank" rel="noopener noreferrer" style={FACT}>
                            <LinkIcon size={14} strokeWidth={1.75} aria-hidden style={{ flex: 'none' }} /> Proof of delivery
                          </a>
                        </div>
                      )}
                      {mayManage && <ParcelSteps parcel={p} trips={trips} onSaved={refresh} />}
                      {rights.status === 'resolved' && mayView && mayManage && !isAdminView && user?.id && bizProfile?.id && (
                        <ParcelRecord key={JSON.stringify([user.id, bizProfile.id, p.id, p.status, p.transitTripId])}
                          parcel={p} businessId={bizProfile.id} mayTrips={mayTrips} onSaved={refresh} />
                      )}
                    </div>
                  ))}
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>
    );
  };

  const filters = (
    <div className="i-toolbar">
      <div style={{ width: 320, maxWidth: '100%' }}>
        <Select
          label="Trip"
          aria-label="Trip"
          value={filterTrip}
          disabled={trips.length === 0}
          onChange={(e) => setFilterTrip(e.target.value)}
          options={[{ value: '', label: 'All trips' }, ...trips.map((t) => ({ value: t.id, label: tripLabel(t) }))]}
        />
      </div>
      <div style={{ width: 200, maxWidth: '100%' }}>
        <Select
          label="Status"
          aria-label="Status"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          options={[{ value: '', label: 'Every status' }, ...COLUMNS.map((c) => ({ value: c.key, label: c.label }))]}
        />
      </div>
    </div>
  );

  return (
    <div>
      <PageHead
        title="Cargo"
        lede="Parcels carried on your trips, from loading to delivery."
        actions={mayManage && !isAdminView ? <>
          {rights.status === 'resolved' && <ParcelLimits key={JSON.stringify([user?.id, bizProfile?.id])} />}
          <Button variant="primary" icon={Plus} onClick={() => { setForm(BLANK); setFormError(''); }}>Add a parcel</Button></> : null}
      >
        {ready && mayView && filters}
      </PageHead>

      {(ready && mayView) && (
        <div className="i-stat-row">
          <StatCard label="Parcels" icon={Package} value={parcels.length} hint="In this view" loading={loading} failed={failed} />
          <StatCard label="Waiting" icon={Clock} value={inStatus('PENDING')} hint="Not yet loaded" loading={loading} failed={failed} />
          <StatCard label="On the road" icon={Truck} value={inStatus('LOADED', 'IN_TRANSIT')} hint="Loaded or on the way" loading={loading} failed={failed} />
          <StatCard label="Delivered" icon={CheckCircle2} value={inStatus('DELIVERED')} loading={loading} failed={failed} />
        </div>
      )}

      {(isAdminView || (!isAdminView && ready && !mayTrips) || (!isAdminView && tripsQ.isError)) && (
        <div style={{ marginTop: 16, display: 'grid', gap: 8 }}>
          {isAdminView && <OwnerOnlyRefusal label="The trip list (trip filters)" testId="transit-cargo-owner-only" />}
          {!isAdminView && ready && !mayTrips && (
            <p className="i-small" style={{ margin: 0 }}>
              The trip names and adding a parcel need the right to see trips (transit.trips.view).
            </p>
          )}
          {!isAdminView && tripsQ.isError && <LoadFailed query={tripsQ} subject="the trip list" inline unavailable />}
        </div>
      )}

      {rights.status === 'resolved' && mayManage && !isAdminView && (
        <RequestDesk key={JSON.stringify([user?.id, bizProfile?.id, location.key])} linkedTrip={linkedTrip}
          userId={user?.id} businessId={bizProfile?.id} tripId={filterTrip} refresh={refresh} />
      )}

      <section className="i-section" style={{ marginTop: 32 }}>
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Parcels</h2>
            <p className="i-section__lede">Each parcel moves one step at a time; the receiver says a code to collect it.</p>
          </div>
          {rights.status === 'resolved' && mayView && user?.id && bizProfile?.id && !isAdminView && (
            <WaybillLookup key={JSON.stringify([user.id, bizProfile.id, mayManage])} businessId={bizProfile.id} mayManage={mayManage} />
          )}
        </div>
        <OutOfDate query={cargoQ} subject="The parcels" />
        {board()}
      </section>

      <Dialog open={Boolean(form || intake.problem)} onClose={intake.close} title="Add a parcel" width={520}>
        {intake.problem && <FormProblem>{intake.problem}</FormProblem>}
        {form && (
          <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
            {formError && <FormProblem>{formError}</FormProblem>}
            {tripsQ.isError ? <LoadFailed query={tripsQ} subject="the trip list" inline unavailable /> : (
              <Select
                label="Trip"
                value={form.transitTripId}
                onChange={(e) => setForm({ ...form, transitTripId: e.target.value })}
                options={[{ value: '', label: tripsQ.isLoading ? 'Loading trips...' : 'Select a trip...' }, ...openTrips.map((t) => ({ value: t.id, label: tripLabel(t) }))]}
              />
            )}
            <div style={PAIR}>
              <Input label="Sender" placeholder="Ama Owusu" value={form.senderName} onChange={(e) => setForm({ ...form, senderName: e.target.value })} />
              <Input label="Sender phone (optional)" placeholder="+233 24 123 4567" value={form.senderPhone} onChange={(e) => setForm({ ...form, senderPhone: e.target.value })} />
            </div>
            <div style={PAIR}>
              <Input label="Receiver" placeholder="Kofi Boateng" value={form.receiverName} onChange={(e) => setForm({ ...form, receiverName: e.target.value })} />
              <Input label="Receiver phone" placeholder="+233 55 123 4567" value={form.receiverPhone} onChange={(e) => setForm({ ...form, receiverPhone: e.target.value })} />
            </div>
            <Input label="Receiver address (optional)" placeholder="House 12, Adum, Kumasi" value={form.receiverAddress} onChange={(e) => setForm({ ...form, receiverAddress: e.target.value })} />
            <ParcelSize label="Parcel size" value={form.size} onChange={(size) => setForm({ ...form, size })} />
            <Input label="What it is" placeholder="Documents, a laptop, sacks of garri" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            <div style={PAIR}>
              <Input label="Weight (kg)" type="number" min="0" step="0.1" inputMode="decimal" placeholder="5" value={form.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} />
              <Input label="Price (GHS)" inputMode="decimal" autoComplete="off" placeholder="25.00" value={form.priceGhs} onChange={(e) => setForm({ ...form, priceGhs: e.target.value })} />
            </div>
            <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
              <input type="checkbox" checked={form.fragile} onChange={(e) => setForm({ ...form, fragile: e.target.checked })} /> Fragile
            </label>
            <Input label="Notes (optional)" placeholder="Handling instructions" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            <div style={FOOT}>
              <Button type="button" variant="ghost" disabled={busy} onClick={intake.close}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>Add parcel</Button>
            </div>
          </form>
        )}
      </Dialog>

      <ParcelCode made={intake.made} onDone={intake.close} />
    </div>
  );
}

// The request is a declaration. Only station inspection creates a waybill.
// Leave contact data out of the board and discard the queue on close.
function RequestDesk({ userId, businessId, tripId, refresh, linkedTrip }) {
  // A notice targets only its departure. Closing it restores the board filter.
  const [open, setOpen] = useState(linkedTrip ? 'notice' : false);
  const requestTrip = open === 'notice' ? linkedTrip : tripId;
  const [made, setMade] = useState(null);
  return (
    <section className="i-section">
      <Button icon={Package} onClick={() => setOpen(true)}>Parcel requests</Button>
      {open && <RequestQueue key={requestTrip} userId={userId} businessId={businessId} tripId={requestTrip}
        close={() => setOpen(false)} accepted={(answer) => {
          setOpen(false);
          setMade(answer);
          refresh();
        }} />}
      <ParcelCode made={made} onDone={() => setMade(null)} />
    </section>
  );
}

function RequestQueue({ userId, businessId, tripId, close, accepted }) {
  // Remember only the opaque page boundaries, never a stack of contact details.
  const [pages, setPages] = useState([null]);
  const [uncertain, setUncertain] = useState(false);
  const cursor = pages.at(-1);
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [weight, setWeight] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const queue = useQuery({
    ...ASK_NOW, queryKey: ['transit-parcel-requests', userId, businessId, tripId, cursor],
    gcTime: 0, placeholderData: () => undefined,
    queryFn: async () => {
      const answer = await cargoApi.requests(tripId, cursor, businessId);
      if (!Array.isArray(answer?.requests)) throw new Error('Could not read parcel requests.');
      return { rows: answer.requests, nextCursor: answer.nextCursor };
    },
  });
  const { rows = [], nextCursor } = queue.isError ? {} : queue.data || {};
  const canAdvance = typeof nextCursor === 'string' && nextCursor.length > 0 && !pages.includes(nextCursor);
  const changePage = (path) => {
    setSelected(null);
    setReason(null);
    setPrice('');
    setWeight('');
    setError('');
    setPages(path);
  };
  const item = rows.find(r => r.id === selected);
  const submit = async (event) => {
    event.preventDefault();
    if (!item || busy || uncertain || queue.isFetching) return;
    if (reason !== null) {
      if (!reason) return setError('Choose a reason for the sender.');
      setBusy(true);
      setError('');
      try {
        const answer = await cargoApi.declineRequest(item.id, reason, businessId);
        if (!active.current) return;
        const saved = answer?.request;
        if (answer?.success !== true || saved?.id !== item.id || saved.status !== 'DECLINED' ||
            saved.declineReason !== reason) {
          throw new Error('Decline not confirmed. Check the queue before trying again.');
        }
        toast.go('Request declined');
        changePage(pages);
      } catch (err) {
        if (!active.current) return;
        setError(serverSaid(err, 'Decline not confirmed. Check the queue before trying again.'));
      }
      await queue.refetch();
      setBusy(false);
      return;
    }
    const weightKg = Number(weight);
    const priceGhs = cediAmount(price, { allowZero: true });
    if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 5000) return setError('Weigh the parcel and enter more than 0 and up to 5000 kg.');
    if (priceGhs === null || !price.trim()) return setError(PRICE_PROBLEM);
    setBusy(true);
    setError('');
    try {
      const { id, transitTripId, senderName, senderPhone, receiverName, receiverPhone, description, fragile } = item;
      const body = {
        parcelRequestId: id, transitTripId, senderName, senderPhone, receiverName, receiverPhone,
        description, fragile, weightKg, priceGhs,
      };
      const answer = intakeReceipt(await cargoApi.create(body, businessId), body, businessId);
      if (!answer) throw new Error(checkBoard);
      if (active.current) accepted(answer);
    } catch (err) {
      if (!active.current) return;
      if (!intakeRefused(err)) {
        setUncertain(true);
        setBusy(false);
        return;
      }
      setError(serverSaid(err, 'Intake not confirmed. Check the cargo board before trying again.'));
      await queue.refetch();
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={() => { if (!busy) close(); }} title="Parcel requests" width={520}>
      {error && <FormProblem>{error}</FormProblem>}
      {uncertain ? <FormProblem>{checkBoard}</FormProblem> : queue.isLoading ? <Skel style={{ height: 120 }} /> : queue.isError ?
        <LoadFailed query={queue} subject="parcel requests" /> : item ? (
        <form onSubmit={submit} style={{ display: 'grid', gap: 14, overflowWrap: 'anywhere' }}>
          <strong>{tripLabel(item)}</strong>
          <div>From {item.senderName} · {item.senderPhone}<br />To {item.receiverName} · {item.receiverPhone}</div>
          <div>{item.description} · {item.size} · {item.weightKg} kg declared{item.fragile && ' · Fragile'}</div>
          {reason !== null ? <>
            <p className="i-small">The sender will see this reason. No waybill will be issued.</p>
            <Select label="Reason for declining" disabled={busy} value={reason}
              onChange={e => { setReason(e.target.value); setError(''); }}
              options={[
                { value: '', label: 'Select a reason' },
                { value: 'SIZE', label: 'Too large' },
                { value: 'WEIGHT', label: 'Too heavy' },
                { value: 'CONTENTS', label: 'Contents cannot be carried' },
                { value: 'CAPACITY', label: 'No space on this departure' },
                { value: 'OTHER', label: 'Other reason' },
              ]} />
            <div style={FOOT}>
              <Button type="button" disabled={busy} onClick={() => { setReason(null); setError(''); }}>Back to inspection</Button>
              <Button type="submit" variant="primary" disabled={!reason || queue.isFetching} busy={busy}>Confirm decline</Button>
            </div>
          </> : <>
          <p className="i-small">Check both contacts, inspect the parcel and agree the fare with the sender before taking custody.</p>
          <div style={PAIR}>
            <Input label="Measured weight (kg)" type="number" step="any" inputMode="decimal" value={weight} onChange={e => setWeight(e.target.value)} disabled={busy} />
            <Input label="Agreed fare (GHS)" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} disabled={busy} />
          </div>
          <div style={FOOT}>
            <Button type="button" disabled={busy} onClick={() => { setSelected(null); setError(''); }}>Back</Button>
            <Button type="button" disabled={busy || queue.isFetching} onClick={() => { setReason(''); setError(''); }}>Decline request</Button>
            <Button type="submit" variant="primary" disabled={queue.isFetching} busy={busy}>Accept and issue waybill</Button>
          </div>
          </>}
        </form>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <Button disabled={busy || queue.isFetching} onClick={() => queue.refetch()}>Refresh requests</Button>
          {selected && <p role="status">This request is no longer waiting. Check the cargo board.</p>}
          {!rows.length && <p>{tripId ? 'No requests awaiting inspection for this trip.' : 'No requests awaiting inspection.'}</p>}
          {rows.length === 100 && nextCursor === undefined && <p>Showing the first 100 requests. Filter by trip to narrow the list.</p>}
          {rows.map(r => (
            <div key={r.id} className="i-well" style={{ padding: 12, overflowWrap: 'anywhere' }}>
              <strong>{tripLabel(r)}</strong>
              <p>{r.senderName} · {r.description}</p>
              <Button disabled={busy || queue.isFetching} onClick={() => {
                setSelected(r.id); setReason(null); setWeight(''); setPrice(''); setError('');
              }}>Inspect parcel</Button>
            </div>
          ))}
        </div>
      )}
      {!item && (pages.length > 1 || canAdvance) && (
        <div style={FOOT}>
          <Button disabled={busy || pages.length === 1} onClick={() => changePage(pages.slice(0, -1))}>Previous requests</Button>
          <span role="status">Page {pages.length}</span>
          <Button disabled={busy || queue.isFetching || !canAdvance} onClick={() => changePage([...pages, nextCursor])}>Next requests</Button>
        </div>
      )}
    </Dialog>
  );
}
