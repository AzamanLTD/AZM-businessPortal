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
 *   - the proof of delivery PATCH marks an IN_TRANSIT parcel delivered
 *   - the trip names come from GET /api/marketplace/business/trips (owner or staff holding
 *     transit.trips.view / .manage; an admin looking in is refused)
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Link as LinkIcon, Package, Plus, Truck } from '@/components/icons';
import { cargoApi, transit as transitApi } from '@/lib/marketplaceApi';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, isLost } from '@/lib/liveRead';
import { FormProblem, LoadFailed, NoRight } from '@/components/transit/TransitBits';
import ParcelPrice, { PRICE_PROBLEM } from '@/components/transit/ParcelPrice';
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
const NEXT = { PENDING: 'LOADED', LOADED: 'IN_TRANSIT', IN_TRANSIT: 'DELIVERED' };
const LABEL = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label]));
const BLANK = {
  transitTripId: '', senderName: '', senderPhone: '', receiverName: '', receiverPhone: '', receiverAddress: '',
  description: '', weightKg: '', priceGhs: '', fragile: false, notes: '',
};
// Two fields side by side, one above the other on a phone.
const PAIR = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };
// A quiet fact with a small icon in front.
const FACT = { display: 'flex', alignItems: 'center', gap: 6 };

const tripLabel = (t) => `${t.origin} to ${t.destination}, ${when(t.departureAt)}`;

export default function TransitCargo() {
  const qc = useQueryClient();
  const { isAdminView } = useAuth();
  const { ready, can } = useRights();
  const mayView = can('transit.cargo.view');
  const mayManage = can('transit.cargo.manage');
  const mayTrips = can(['transit.trips.view', 'transit.trips.manage']);

  const [filterTrip, setFilterTrip] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(null);
  const [proofFor, setProofFor] = useState(null);
  const [proofUrl, setProofUrl] = useState('');
  const [proofError, setProofError] = useState('');

  const cargoQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-cargo', filterTrip, filterStatus],
    queryFn: async () => {
      const params = {};
      if (filterTrip) params.tripId = filterTrip;
      if (filterStatus) params.status = filterStatus;
      const answer = await cargoApi.list(params);
      if (!answer || !Array.isArray(answer.parcels)) throw new Error('The server answered the parcels in a shape this page does not know.');
      return answer.parcels;
    },
    enabled: ready && mayView,
  });
  const parcels = cargoQ.data || [];

  const tripsQ = useQuery({
    ...ASK_NOW,
    queryKey: ['transit-trips'],
    queryFn: async () => {
      const answer = await transitApi.list();
      if (!answer || !Array.isArray(answer.trips)) throw new Error('The server answered the trip list in a shape this page does not know.');
      return answer.trips;
    },
    enabled: ready && !isAdminView && mayTrips,
  });
  const trips = tripsQ.data || [];
  const openTrips = trips.filter((t) => isOpenTrip(t.status));
  const refresh = () => qc.invalidateQueries({ queryKey: ['transit-cargo'] });

  const submit = async (e) => {
    e.preventDefault();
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
    for (const k of ['senderPhone', 'receiverAddress', 'notes']) if (f[k].trim()) body[k] = f[k].trim();
    setBusy(true);
    try {
      await cargoApi.create(body);
      toast.go('Parcel added');
      setForm(null);
      refresh();
    } catch (err) {
      setFormError(serverSaid(err, 'The parcel could not be added.'));
    }
    setBusy(false);
  };

  const move = async (p) => {
    setMoving(p.id);
    try {
      await cargoApi.updateStatus(p.id, NEXT[p.status]);
      toast.go(`Parcel is now ${LABEL[NEXT[p.status]].toLowerCase()}`);
      refresh();
    } catch (err) {
      toast.stop(serverSaid(err, 'The status could not be changed.'));
    }
    setMoving(null);
  };

  const attachProof = async () => {
    if (!/^https?:\/\/\S+$/.test(proofUrl.trim())) { setProofError('That is not a web address (it starts with https://).'); return; }
    setBusy(true);
    setProofError('');
    try {
      await cargoApi.attachProof(proofFor.id, proofUrl.trim());
      toast.go('Proof attached; the parcel is delivered');
      setProofFor(null);
      setProofUrl('');
      refresh();
    } catch (err) {
      setProofError(serverSaid(err, 'The proof could not be attached.'));
    }
    setBusy(false);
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
                        <ParcelPrice parcel={p} mayManage={mayManage} onSaved={refresh} />
                      </div>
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
                      {mayManage && p.status === 'IN_TRANSIT' && !p.proofOfDeliveryUrl && (
                        <Button size="sm" icon={LinkIcon} onClick={() => { setProofFor(p); setProofUrl(''); setProofError(''); }} style={{ marginTop: 4 }}>Attach proof</Button>
                      )}
                      {mayManage && NEXT[p.status] && (
                        <Button size="sm" icon={Truck} busy={moving === p.id} onClick={() => move(p)}>Move to {LABEL[NEXT[p.status]].toLowerCase()}</Button>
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
        actions={mayManage && !isAdminView ? <Button variant="primary" icon={Plus} onClick={() => { setForm(BLANK); setFormError(''); }}>Add a parcel</Button> : null}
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

      <section className="i-section" style={{ marginTop: 32 }}>
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Parcels</h2>
            <p className="i-section__lede">Each parcel moves one step at a time; delivery is closed with its proof.</p>
          </div>
        </div>
        <OutOfDate query={cargoQ} subject="The parcels" />
        {board()}
      </section>

      <Dialog open={Boolean(form)} onClose={() => setForm(null)} title="Add a parcel" width={520}>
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
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>Add parcel</Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={Boolean(proofFor)} onClose={() => setProofFor(null)} title="Proof of delivery" width={460}>
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="i-text" style={{ margin: 0 }}>
            A link to the delivery photo or signature for the parcel from <span className="i-strong">{proofFor?.senderName}</span> to <span className="i-strong">{proofFor?.receiverName}</span>.
            Attaching it marks the parcel delivered.
          </p>
          {proofError && <FormProblem>{proofError}</FormProblem>}
          <Input label="Link to the proof" placeholder="https://..." value={proofUrl} onChange={(e) => setProofUrl(e.target.value)} />
          <div style={FOOT}>
            <Button variant="ghost" onClick={() => setProofFor(null)}>Cancel</Button>
            <Button variant="primary" busy={busy} disabled={!proofUrl.trim()} onClick={attachProof}>Attach and mark delivered</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
