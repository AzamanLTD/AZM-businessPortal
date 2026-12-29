/**
 * What happens to a parcel after it is taken in, the same on the Cargo page and
 * on a trip's manifest.
 *
 *   - `nextSteps` comes from the server; a step that is not in it is not offered
 *   - the receiver says a code of six digits. The server shows it once, when it
 *     is made (POST /transit/cargo and POST /transit/cargo/:id/code), and never
 *     again, so it stays on screen until the person says it was given
 *   - five wrong codes block it (CODE_BLOCKED); a new one is then made
 *   - sent back and lost always carry a reason
 *   - a parcel whose trip was cancelled, or left without it, has `needsTrip`
 */
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Truck } from '@/components/icons';
import { Button, Dialog, Input, Select, Tag } from '@/components/instrument';
import { FormProblem } from '@/components/transit/TransitBits';
import { parcelDeparture, sameDeparture, saveParcelStep } from '@/lib/parcelStep';
import { useAuth } from '@/lib/AuthContext';
import { when } from '@/lib/transitView';
import { toast } from '@/lib/toast';

const FORM = { display: 'grid', gap: 14 };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };
const CODE = { font: 'inherit', fontSize: 34, fontWeight: 600, letterSpacing: '0.14em', textAlign: 'center', padding: '14px 0', margin: 0 };
const has = (parcel, status) => Array.isArray(parcel.nextSteps) && parcel.nextSteps.includes(status);
const spaced = (code) => (/^\d{6}$/.test(String(code)) ? `${String(code).slice(0, 3)} ${String(code).slice(3)}` : String(code));

/** The code, shown once. `made` is { parcel, handoverCode } as the server answered. */
export function ParcelCode({ made, onDone }) {
  const { parcel, handoverCode } = made || {};
  return (
    <Dialog open={Boolean(made)} onClose={onDone} title="Code for the receiver" width={420}>
      {made && (
        <div style={FORM}>
          <p className="i-text" style={{ margin: 0, overflowWrap: 'anywhere' }}>
            {parcel.receiverName} says this code to collect the parcel. Give it to the sender now: it is not shown again.
          </p>
          <p className="i-well i-num" style={CODE} aria-label="Handover code">{spaced(handoverCode)}</p>
          {parcel.waybillNumber && <p className="i-text" style={{ margin: 0 }}>Parcel number <span className="i-strong i-num">{parcel.waybillNumber}</span>. Write it on the parcel.</p>}
          <div style={FOOT}><Button variant="primary" onClick={onDone}>I have given it</Button></div>
        </div>
      )}
    </Dialog>
  );
}

const OTHER = [
  { key: 'PENDING', label: 'Take it off the coach' },
  { key: 'RETURNED', label: 'Send it back to the sender', reason: 'Why is it sent back?', done: 'The parcel goes back to the sender' },
  { key: 'LOST', label: 'It cannot be found', reason: 'What happened?', done: 'Marked as lost' },
];

export default function ParcelSteps(props) {
  const { user, bizProfile, isAdminView } = useAuth();
  const { parcel } = props;
  if (isAdminView || !user?.id || !bizProfile?.id || parcel.businessProfileId !== bizProfile.id) return null;
  const key = JSON.stringify([user.id, bizProfile.id, parcel.id, parcel.transitTripId, parcel.status]);
  return <Steps {...props} key={key} businessId={bizProfile.id} />;
}

function Steps({ parcel, businessId, trips = [], onSaved }) {
  const flight = useRef(null);
  useEffect(() => () => flight.current?.abort(), []);
  // null, or { view, text, problem }: 'hand', 'photo', 'other', 'trip', or a status that needs a reason.
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(null);
  const [denied, setDenied] = useState(false);

  const show = (view) => setOpen({ view, text: '', problem: '', reviewed: open?.reviewed ?? parcel });
  const type = (text) => setOpen((o) => ({ ...o, text, problem: '' }));
  const wrong = (problem) => setOpen((o) => (o ? { ...o, problem } : o));
  const close = () => { if (!busy) setOpen(null); };

  const send = async (action, said) => {
    if (denied || flight.current) return;
    if (open && open.reviewed.waybillNumber !== parcel.waybillNumber) {
      setOpen(null);
      toast.stop('The waybill changed. Review the parcel again.');
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setBusy(true);
    try {
      const answer = await saveParcelStep(open?.reviewed ?? parcel, businessId, action, controller.signal);
      if (controller.signal.aborted) return;
      if (answer.retry) {
        setOpen({ view: 'hand', text: '', problem: answer.problem, reviewed: answer.retry });
        return;
      }
      if (answer.problem) toast.stop(answer.problem);
      else if (answer.recovered) toast.neutral(answer.recovered);
      else if (answer.saved && said) toast.go(said);
      if (answer.made) setMade({ ...answer.made, previous: parcel.updatedAt });
      setOpen(null);
      if (answer.denied) setDenied(true);
      else onSaved?.(action.kind);
    } finally {
      flight.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const to = (status, said, reason) => send({ kind: 'status', status, reason }, said);

  const handOver = (event) => {
    event.preventDefault();
    const code = open.text.replace(/\D/g, '');
    if (code.length !== 6) { wrong('The code has six numbers.'); return; }
    send({ kind: 'handover', code }, 'Handed over');
  };
  const photo = (event) => {
    event.preventDefault();
    const url = open.text.trim();
    if (!/^https?:\/\/\S+$/.test(url)) { wrong('That is not a web address (it starts with https://).'); return; }
    send({ kind: 'proof', url }, 'Proof link recorded. Parcel marked delivered.');
  };
  const newCode = () => send({ kind: 'code' });
  const mayUsePhoto = parcel.status === 'IN_TRANSIT';

  const other = OTHER.filter((o) => has(parcel, o.key));
  const closed = !Array.isArray(parcel.nextSteps) || parcel.nextSteps.length === 0;
  const needsReason = open && OTHER.find((o) => o.key === open.view && o.reason);
  const openTrips = open?.view === 'trip' ? trips.map(t => parcelDeparture(t, parcel)).filter(Boolean) : [];
  const selected = openTrips.find(t => sameDeparture(open?.departure, t));
  const visibleCode = made && (parcel.updatedAt === made.previous || parcel.updatedAt === made.parcel.updatedAt) ? made : null;

  if (denied) return <span className="i-small" role="status">Access changed. Reopen the parcel.</span>;
  if (closed) return null;
  return (
    <>
      {parcel.needsTrip && <Tag tone="stop">Needs another trip</Tag>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {parcel.needsTrip ? <Button size="sm" icon={Truck} onClick={() => show('trip')}>Put on another trip</Button> : (
          <>
            {has(parcel, 'LOADED') && <Button size="sm" icon={Truck} busy={busy && !open} onClick={() => to('LOADED', 'Parcel is now loaded')}>Move to loaded</Button>}
            {has(parcel, 'IN_TRANSIT') && <Button size="sm" icon={Truck} busy={busy && !open} onClick={() => to('IN_TRANSIT', 'Parcel is now on the road')}>Move to on the road</Button>}
          </>
        )}
        {has(parcel, 'DELIVERED') && <Button size="sm" icon={CheckCircle2} onClick={() => show('hand')}>Hand over</Button>}
        <Button size="sm" variant="ghost" aria-label={`Something else for ${parcel.description}`} onClick={() => show('other')}>Something else</Button>
      </div>

      <Dialog open={open?.view === 'hand'} onClose={close} title="Hand over the parcel" width={420}>
        {open?.view === 'hand' && (
          <form onSubmit={handOver} style={FORM}>
            <p className="i-text" style={{ margin: 0, overflowWrap: 'anywhere' }}>{parcel.description}, for {parcel.receiverName}.</p>
            {open.problem && <FormProblem>{open.problem}</FormProblem>}
            {parcel.hasCode && !parcel.codeBlocked
              ? <Input label="Code the receiver says" inputMode="numeric" autoComplete="off" maxLength={9} placeholder="123 456" value={open.text} onChange={(e) => type(e.target.value)} />
              : <p className="i-text" style={{ margin: 0 }}>{parcel.codeBlocked ? 'Too many wrong codes were typed.' : 'This parcel has no code.'} Make a new code for the receiver.</p>}
            <div style={FOOT}>
              {mayUsePhoto && <Button type="button" variant="ghost" disabled={busy} onClick={() => show('photo')}>Use a photo instead</Button>}
              {parcel.hasCode && !parcel.codeBlocked
                ? <Button type="submit" variant="primary" busy={busy}>Hand over</Button>
                : <Button type="button" variant="primary" busy={busy} onClick={newCode}>Make a new code</Button>}
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={open?.view === 'photo'} onClose={close} title="Proof of delivery" width={460}>
        {open?.view === 'photo' && (
          <form onSubmit={photo} style={FORM}>
            <p className="i-text" style={{ margin: 0 }}>
              A link to the delivery photo or signature for the parcel from <span className="i-strong">{parcel.senderName}</span> to <span className="i-strong">{parcel.receiverName}</span>.
              Recording the link marks the parcel delivered. Its contents are not verified.
            </p>
            {open.problem && <FormProblem>{open.problem}</FormProblem>}
            <Input label="Link to the proof" placeholder="https://..." value={open.text} onChange={(e) => type(e.target.value)} />
            <div style={FOOT}>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => show('hand')}>Back</Button>
              <Button type="submit" variant="primary" busy={busy} disabled={!open.text.trim()}>Attach and mark delivered</Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={open?.view === 'other'} onClose={close} title="Something else" width={420}>
        {open?.view === 'other' && (
          <div style={FORM}>
            <p className="i-text" style={{ margin: 0, overflowWrap: 'anywhere' }}>{parcel.description}, from {parcel.senderName} to {parcel.receiverName}.</p>
            {open.problem && <FormProblem>{open.problem}</FormProblem>}
            {['PENDING', 'LOADED'].includes(parcel.status) && !parcel.needsTrip && <Button disabled={busy} onClick={() => show('trip')}>Put on another trip</Button>}
            {other.map((o) => (
              <Button key={o.key} disabled={busy} onClick={() => (o.reason ? show(o.key) : to(o.key, 'The parcel is at the station again'))}>{o.label}</Button>
            ))}
            <Button disabled={busy} onClick={newCode}>Make a new code for the receiver</Button>
          </div>
        )}
      </Dialog>

      <Dialog open={Boolean(needsReason)} onClose={close} title={needsReason?.label || ''} width={420}>
        {needsReason && (
          <form
            style={FORM}
            onSubmit={(event) => {
              event.preventDefault();
              if (open.text.trim().length < 3) { wrong('Say what happened in a few words.'); return; }
              to(needsReason.key, needsReason.done, open.text.trim());
            }}
          >
            {open.problem && <FormProblem>{open.problem}</FormProblem>}
            <Input label={needsReason.reason} maxLength={300} value={open.text} onChange={(e) => type(e.target.value)} />
            <div style={FOOT}>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => show('other')}>Back</Button>
              <Button type="submit" variant="danger" busy={busy}>{needsReason.key === 'LOST' ? 'Mark as lost' : 'Send it back'}</Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={open?.view === 'trip'} onClose={close} title="Put on another trip" width={460}>
        {open?.view === 'trip' && (
          <form
            style={FORM}
            onSubmit={(event) => {
              event.preventDefault();
              if (!selected) { wrong('Choose an available trip.'); return; }
              send({ kind: 'move', departure: selected }, 'The parcel is on the other trip');
            }}
          >
            {open.problem && <FormProblem>{open.problem}</FormProblem>}
            {open.departure && !selected && <FormProblem>The departure changed. Choose a trip again.</FormProblem>}
            {openTrips.length === 0 ? <p className="i-text" style={{ margin: 0 }}>There is no other open trip to put it on.</p> : (
              <Select
                label="Trip that carries it"
                value={selected?.id || ''}
                disabled={busy}
                onChange={(e) => setOpen({ ...open, problem: '', departure: openTrips.find(t => t.id === e.target.value) })}
                options={[{ value: '', label: 'Select a trip...' }, ...openTrips.map((t) => ({ value: t.id, label: `${t.origin} to ${t.destination}, ${when(t.departureAt)}` }))]}
              />
            )}
            <div style={FOOT}>
              <Button type="button" variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy} disabled={!selected}>Move the parcel</Button>
            </div>
          </form>
        )}
      </Dialog>

      <ParcelCode made={visibleCode} onDone={() => setMade(null)} />
    </>
  );
}
