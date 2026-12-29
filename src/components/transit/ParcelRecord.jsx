import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, Select } from '@/components/instrument';
import { FormProblem } from '@/components/transit/TransitBits';
import { request } from '@/lib/apiCore';
import { workplaceRequest } from '@/lib/workplaceRequest';
import { when } from '@/lib/transitView';
import { toast } from '@/lib/toast';

const METHODS = {
  CODE: 'Collection code accepted.',
  WITHOUT_CODE: 'Handover recorded without a code.',
  PROOF_LINK: 'A proof link was recorded. Its contents have not been verified.',
};
const OPEN = ['SCHEDULED', 'BOARDING', 'DELAYED'];
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const station = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
const atStation = p => p.status === 'IN_TRANSIT' && ['ARRIVED', 'COMPLETED'].includes(p.transitTrip?.status) &&
  p.transitTrip?.id === p.transitTripId && !!station(p.transitTrip?.destination);
const sameParcel = (a, b) => a?.id === b.id && a.businessProfileId === b.businessProfileId &&
  a.waybillNumber === b.waybillNumber;

function validReview(r) {
  return id(r?.deliveryId) && id(r.version) && typeof r.independent === 'boolean' &&
    Object.hasOwn(METHODS, r.method) && ['PENDING', 'FOLLOW_UP', 'CHECKED'].includes(r.state);
}

// The board filter has just one page. Read all upcoming departures in this
// workplace on demand, stopping at the first historical page boundary.
async function departures(send, options, parcel) {
  const result = new Map();
  const seen = new Set();
  const now = Date.now();
  let cursor = '';
  do {
    const page = await send('/api/marketplace/business/trips' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), options);
    if (page?.success !== true || !Array.isArray(page.trips) || options.signal.aborted) throw new Error();
    let past = false;
    for (const trip of page.trips) {
      if (trip?.businessProfileId !== parcel.businessProfileId || !id(trip.id)) throw new Error();
      if (!OPEN.includes(trip.status) || !(Date.parse(trip.departureAt) > now)) {
        past = true;
        continue;
      }
      if (trip.id !== parcel.transitTripId && station(trip.origin) === station(parcel.transitTrip.destination) &&
          station(trip.destination) && station(trip.destination) !== station(trip.origin)) result.set(trip.id, trip);
    }
    if (past || !page.hasMore) break;
    cursor = page.nextCursor;
    if (typeof cursor !== 'string' || !/^[\w-]{1,2048}$/.test(cursor)) throw new Error();
    if (seen.has(cursor) || seen.size >= 100 || !page.trips.length) throw new Error();
    seen.add(cursor);
  } while (!options.signal.aborted);
  return [...result.values()];
}

async function readRecord(send, path, parcel, signal) {
  const options = { signal, cache: 'no-store' };
  const answer = await send(path, options);
  const current = answer?.parcel;
  if (signal.aborted || answer?.success !== true || !sameParcel(current, parcel) ||
      current.status !== parcel.status || current.transitTripId !== parcel.transitTripId) throw new Error();
  if (parcel.status === 'DELIVERED') {
    if (!validReview(current.handoverReview)) throw new Error();
    return { review: current.handoverReview, deliveredAt: current.deliveredAt };
  }
  if (!atStation(current) || !id(current.transferArrivalId)) throw new Error();
  return { arrival: current.transferArrivalId, terminal: current.transitTrip.destination,
    trips: await departures(send, options, current) };
}

function RecordDialog({ parcel: initial, businessId, close, title, onSaved }) {
  // A board refresh must never silently replace the version being reviewed.
  const [parcel] = useState(initial);
  const [record, setRecord] = useState(null);
  const [tripId, setTripId] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const posting = useRef(false);
  const mounted = useRef(false);
  const path = '/api/business-os/transit/cargo/' + encodeURIComponent(parcel.id);
  const review = record?.review;
  const next = record?.trips?.find(t => t.id === tripId);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    readRecord(workplaceRequest(request, businessId), path, parcel, controller.signal)
      .then(data => { if (!controller.signal.aborted) setRecord(data); })
      .catch(() => { if (!controller.signal.aborted) setProblem('Could not confirm this station record. Refresh the parcels and try again.'); });
    return () => { mounted.current = false; controller.abort(); };
  }, [businessId, path, parcel]);

  async function save(decision) {
    if (posting.current || problem) return;
    if (!review && (!next || !(Date.parse(next.departureAt) > Date.now()))) {
      setProblem('This departure is no longer available. Open the parcel again.');
      return;
    }
    posting.current = true;
    setBusy(true);
    const body = review ? { deliveryId: review.deliveryId, version: review.version, decision } : {
      arrivalId: record.arrival, fromTripId: parcel.transitTripId, tripId: next.id,
      origin: next.origin, destination: next.destination, departureAt: next.departureAt, receivedAtStation: true,
    };
    try {
      const send = workplaceRequest(request, businessId);
      const answer = await send(path + (review ? '/review' : '/transfer'), { method: 'POST', body: JSON.stringify(body) });
      if (!mounted.current) return;
      if (answer?.success !== true || typeof answer.changed !== 'boolean') throw new Error();
      const r = answer.review;
      if (review) {
        if (!validReview(r) || !r.independent || r.deliveryId !== review.deliveryId || r.method !== review.method ||
            r.version === review.version || r.state !== decision) throw new Error();
        toast.go(decision === 'CHECKED' ? 'Handover reviewed' : 'Handover flagged for follow-up');
      } else {
        if (!sameParcel(answer.parcel, parcel) || answer.parcel.status !== 'PENDING' ||
            answer.parcel.transitTripId !== tripId) throw new Error();
        toast.go('Received at ' + record.terminal + '. Load it on the next coach.');
      }
      close();
      onSaved();
    } catch (err) {
      if (!mounted.current) return;
      setProblem(err?.statusCode === 403 ? 'You cannot make this change.' :
        'Could not confirm the change. Refresh the parcel before trying again.');
      setBusy(false);
      onSaved();
    }
  }

  return (
    <Dialog open onClose={() => { if (!busy) close(); }} title={title} width={460}>
      <div style={{ display: 'grid', gap: 14, overflowWrap: 'anywhere' }}>
        <strong>{parcel.waybillNumber} · {parcel.description || '—'}</strong>
        {problem ? <FormProblem>{problem}</FormProblem> : !record ? <div role="status">Checking station record…</div> :
          review ? <>
            <span>Handed over · {when(record.deliveredAt)}</span>
            <span>{METHODS[review.method]}</span>
            <div className="i-small">This internal review does not verify identity or change delivery.</div>
            {review.state === 'CHECKED' ? <strong>Handover reviewed</strong> : <>
              {review.state === 'FOLLOW_UP' && <strong>Needs follow-up</strong>}
              {!review.independent ? <span>Another member of the cargo team must review this handover.</span> : <>
                {review.state === 'PENDING' && <Button disabled={busy} onClick={() => save('FOLLOW_UP')}>Flag for follow-up</Button>}
                <Button variant="primary" disabled={busy} onClick={() => save('CHECKED')}>
                  {review.state === 'FOLLOW_UP' ? 'Resolve follow-up' : 'Mark record reviewed'}
                </Button>
              </>}
            </>}
          </> : <>
            <span>Check the waybill on the parcel at {record.terminal}. The receiver keeps the same collection code.</span>
            {!record.trips.length ? <span>No upcoming departures from this station.</span> : <>
              <Select label="Next coach" value={tripId} disabled={busy} onChange={e => setTripId(e.target.value)}
                options={[{ value: '', label: 'Select a departure' }, ...record.trips.map(t => ({
                  value: t.id, label: t.origin + ' to ' + t.destination + ', ' + when(t.departureAt),
                }))]} />
              <Button variant="primary" busy={busy} disabled={!next} onClick={() => save()}>I received the parcel</Button>
            </>}
          </>}
      </div>
    </Dialog>
  );
}

export default function ParcelRecord({ businessId, parcel, mayTrips, onSaved }) {
  const [open, setOpen] = useState(false);
  if (parcel.businessProfileId !== businessId || !id(parcel.id) || !id(parcel.transitTripId) ||
      !id(parcel.waybillNumber) || (parcel.status !== 'DELIVERED' && !(mayTrips && atStation(parcel)))) return null;
  const title = parcel.status === 'DELIVERED' ? 'Review handover' : 'Transfer to another coach';
  return <>
    <Button onClick={() => setOpen(true)}>{title}</Button>
    {open && <RecordDialog {...{ businessId, parcel, title, onSaved }} close={() => setOpen(false)} />}
  </>;
}
