import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, Input } from '@/components/instrument';
import { FormProblem } from '@/components/transit/TransitBits';
import { request } from '@/lib/apiCore';
import { workplaceRequest } from '@/lib/workplaceRequest';
import { when } from '@/lib/transitView';

const BASE = '/api/business-os/transit/cargo';
const labels = {
  CREATED: 'Parcel accepted', PENDING: 'Waiting', NEW_CODE: 'New collection code issued',
  LOADED: 'Loaded', UNLOADED: 'Unloaded', MOVED: 'Moved to another trip',
  IN_TRANSIT: 'On the road', ARRIVED: 'Arrived', DELIVERED: 'Handed over',
  RETURNED: 'Returned', LOST: 'Reported lost',
  TRANSFER: 'Received at connecting station', HANDOVER_FLAGGED: 'Handover needs follow-up',
  HANDOVER_CHECKED: 'Handover reviewed',
  PRICE_RECORDED: 'Price recorded', PRICE_CHANGED: 'Price changed',
};
const label = step => Object.hasOwn(labels, step) ? labels[step] : '—';
const text = value => typeof value === 'string' && value.trim() ? value.trim() : '—';

// A number locates the record. It does not authorise a handover. Read across
// all trips, without changing the board filters or caching the station record.
async function findParcel(businessId, number, signal, mayManage) {
  const send = workplaceRequest(request, businessId);
  const options = { signal, cache: 'no-store' };
  const list = await send(BASE + '?waybill=' + encodeURIComponent(number), options);
  if (list?.success !== true || !Array.isArray(list.parcels)) throw new Error();
  if (!list.parcels.length) return null;
  const [match] = list.parcels;
  if (list.parcels.length !== 1 || match?.waybillNumber !== number ||
      match.businessProfileId !== businessId || !/^[A-Za-z0-9_-]+$/.test(match.id || '')) throw new Error();
  if (signal.aborted) return null;
  const result = await send(BASE + '/' + encodeURIComponent(match.id), options);
  const parcel = result?.parcel;
  if (result?.success !== true || parcel?.id !== match.id || parcel.waybillNumber !== number ||
      parcel.businessProfileId !== businessId || !Array.isArray(result.history)) throw new Error();
  return { number, description: text(parcel.description), status: label(parcel.status),
    sender: text(parcel.senderName), receiver: text(parcel.receiverName),
    history: result.history.filter(event => mayManage || !['PRICE_RECORDED', 'PRICE_CHANGED'].includes(event.step)).map(event => ({
      step: label(event.step), at: typeof event.at === 'string' ? when(event.at) : '—',
      by: text(event.by),
    })).reverse(),
  };
}

function Search({ businessId, mayManage, close }) {
  const pending = useRef(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [parcel, setParcel] = useState(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function submit(event) {
    event.preventDefault();
    if (pending.current) return;
    const suffix = input.trim().toUpperCase().replace(/^W-/, '');
    setParcel(null);
    if (!/^[2-9A-HJKMNP-Z]{6}$/.test(suffix)) {
      setProblem('Enter the six characters after W- on the waybill.');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setProblem('');
    setBusy(true);
    try {
      const record = await findParcel(businessId, 'W-' + suffix, controller.signal, mayManage);
      if (controller.signal.aborted) return;
      if (record) setParcel(record);
      else setProblem('No parcel has this waybill at this business.');
    } catch (err) {
      if (!controller.signal.aborted) setProblem(err?.statusCode === 403
        ? 'You do not have permission to view this parcel.'
        : 'Could not confirm this parcel. Check the number and try again.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <Dialog open onClose={close} title="Find by waybill" width={460}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        <Input label="Waybill number" autoComplete="off" placeholder="W-…" value={input}
          disabled={busy} onChange={event => {
            setInput(event.target.value); setProblem(''); setParcel(null);
          }} />
        <div className="i-small">Search all trips. Use the waybill on the parcel, never the receiver’s collection code.</div>
        <Button type="submit" variant="primary" busy={busy} disabled={!input.trim()}>Find parcel</Button>
        {problem && <FormProblem>{problem}</FormProblem>}
      </form>
      {parcel && (
        <div aria-live="polite" style={{ overflowWrap: 'anywhere', marginTop: 16 }}>
          <strong>{parcel.number} · {parcel.status}</strong>
          <p>{parcel.description}<br />{parcel.sender} to {parcel.receiver}</p>
          <h3 className="i-strong">Parcel history</h3>
          {!parcel.history.length && <p>No steps recorded.</p>}
          <ol style={{ display: 'grid', gap: 8, padding: 0, listStyle: 'none' }}>
            {parcel.history.map((event, i) => (
              <li key={i} className="i-well" style={{ padding: 12 }}>
                <strong>{event.step}</strong>
                <div className="i-small">{event.at} · {event.by}</div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Dialog>
  );
}

export default function WaybillLookup({ businessId, mayManage = false }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)}>Find by waybill</Button>
    {open && <Search key={JSON.stringify([businessId, mayManage])} businessId={businessId} mayManage={mayManage} close={() => setOpen(false)} />}
  </>;
}
