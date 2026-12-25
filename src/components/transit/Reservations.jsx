// src/components/transit/Reservations.jsx
// Seats reserved in the app and not paid yet: who, which seats, what to collect and until when they are
// kept, with what to do about each: record the payment, keep the seats and collect later, or release them.
// The requests and the server's rules are in lib/transitReservations.js.

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Banknote, Clock, Search, Ticket } from '@/components/icons';
import {
  Button, Card, CardBody, Dialog, Empty, Input, Skel, Tag,
} from '@/components/instrument';
import { PaymentChip, usePaymentsOf } from '@/components/payments/PaymentLink';
import OutOfDate from '@/components/OutOfDate';
import { useAuth } from '@/lib/AuthContext';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { usePaneActive } from '@/lib/paneActive';
import { toast } from '@/lib/toast';
import { saleOutcome } from '@/lib/transitCounterModel';
import { ghs, serverSaid, useRights } from '@/lib/transitView';
import {
  PAID_METHODS, RESERVATION_CAP, RESERVATION_CONFIRM, RESERVATION_VIEW, confirmsRelease, confirmsReservation, holdText,
  matchReservations, momentText, reservationsApi, reservedBy, seatsText, toCollectText,
} from '@/lib/transitReservations';
import { Code, FormProblem, LoadFailed, Notice } from './TransitBits';

const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 };
const TAP = { minHeight: 48 };
const NO_PLACEHOLDER = () => undefined;
const seatWord = (r) => `seat${(r.seats || []).length === 1 ? '' : 's'} ${seatsText(r)}`;

/** Everything that shows a seat, a payment or a passenger is read again after a change. */
function readAgain(qc) {
  [['transit', 'reservations'], ['transit-trips'], ['transit-manifest'], ['trip-report'], ['counter-seats'], ['counter-trips'], ['counter-manifest']]
    .forEach((queryKey) => qc.invalidateQueries({ queryKey }));
}

const WORDS = {
  paid: { title: 'Record the payment', verb: 'Record as paid', busy: 'recorded', failed: 'The payment could not be recorded.' },
  keep: { title: 'Keep the seats, collect later?', verb: 'Keep, collect later', busy: 'kept', failed: 'The seats could not be kept.' },
  release: { title: 'Release these seats?', verb: 'Release the seats', busy: 'released', failed: 'The seats could not be released.' },
};

/**
 * One step on one reservation. `act` is { kind: 'paid' | 'keep' | 'release', row }; `kept` says the seats
 * were already confirmed, so only the payment is recorded.
 */
export function ReservationAction({ act, onClose }) {
  return (
    <Dialog containFocus open={Boolean(act)} onClose={onClose} title={act ? WORDS[act.kind].title : ''} width={460}>
      {act && <ActionForm key={`${act.kind}-${act.row.id}`} act={act} onClose={onClose} />}
    </Dialog>
  );
}

function ActionForm({ act: { kind, row, kept = false }, onClose }) {
  const qc = useQueryClient();
  const [method, setMethod] = useState('');
  const [problem, setProblem] = useState('');
  const [unknown, setUnknown] = useState(false);
  const words = WORDS[kind];
  const who = reservedBy(row);

  const send = useMutation({
    ...SEND_NOW,
    mutationFn: async () => {
      const answer = kind === 'release'
        ? await reservationsApi.release(row.id)
        : await reservationsApi.confirm(row.id, kind === 'paid' ? { paid: true, method } : { paid: false });
      const said = kind === 'release' ? confirmsRelease(answer, row) : confirmsReservation(answer, { id: row.id, paid: kind === 'paid' });
      if (!said) throw new Error('The server\'s answer did not confirm it.');
      return answer;
    },
    onSuccess: (answer) => {
      toast.go(kind === 'release' ? `Released ${seatWord(row)}`
        : kind === 'keep' ? `Kept ${seatWord(row)} for ${who}, not paid yet`
          : answer.paymentRecorded === false ? `${row.bookingRef} was already recorded as paid` : `${who} recorded as paid`);
      readAgain(qc);
      onClose();
    },
    onError: (e) => {
      const lost = saleOutcome(e) === 'unknown';
      setUnknown(lost);
      setProblem(serverSaid(e, words.failed));
      // A refusal may mean the row on screen is out of date; no answer means it may have changed.
      if (lost || e.statusCode === 409 || e.statusCode === 404) readAgain(qc);
    },
  });

  const submit = (event) => {
    event.preventDefault();
    if (send.isPending) return;
    if (kind === 'paid' && !method) { setProblem('Choose how you were paid.'); return; }
    setProblem('');
    setUnknown(false);
    send.mutate();
  };

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
      <div style={{ minWidth: 0 }}>
        <div className="i-h3" style={{ overflowWrap: 'anywhere' }}>{who}</div>
        <div className="i-small">Seat {seatsText(row)} · <Code>{row.bookingRef}</Code></div>
      </div>
      {kind === 'paid' && (
        <>
          <div>
            <div className="i-caption">{kept ? 'To collect' : 'To collect now'}</div>
            <div className="i-num" data-testid="reservation-amount" style={{ font: '600 24px/1.3 var(--font)', color: 'var(--text)' }}>{ghs(row.amountGhs)}</div>
          </div>
          <div role="group" aria-label="How they paid you" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {PAID_METHODS.map((x) => (
              <Button key={x.value} type="button" style={TAP} variant={method === x.value ? 'primary' : 'outline'} aria-pressed={method === x.value}
                disabled={send.isPending} onClick={() => { setMethod(x.value); setProblem(''); }}>{x.label}</Button>
            ))}
          </div>
          <p className="i-text" style={{ margin: 0 }}>
            Record it only when you have the money: Azaman does not see this payment. It is kept under your name
            {kept ? '.' : ', and the passenger is told their seats are confirmed.'}
          </p>
        </>
      )}
      {kind === 'keep' && (
        <p className="i-text" style={{ margin: 0 }}>
          The seats stay {who}&apos;s and are not put back on sale when the hold ends. {row.amountGhs == null ? 'The fare' : ghs(row.amountGhs)} is
          still to be collected: record it from the trip&apos;s manifest when they pay.
        </p>
      )}
      {kind === 'release' && (
        <p className="i-text" style={{ margin: 0 }}>
          The reservation is cancelled, the seats go back on sale at once and the passenger is told. This cannot be undone.
        </p>
      )}
      {problem && !unknown && <FormProblem>{problem}</FormProblem>}
      {unknown && (
        <Notice tone="hold" icon={AlertTriangle} role="alert" title={`It is not known whether this was ${words.busy}`}>
          {problem} {kind === 'release'
            ? 'The list has been read again: if this reservation is gone from it, the seats were released.'
            : 'You can send it again safely: it is recorded once.'}
        </Notice>
      )}
      <div style={FOOT}>
        <Button type="button" variant="ghost" style={TAP} disabled={send.isPending} onClick={onClose}>Go back</Button>
        <Button type="submit" variant={kind === 'release' ? 'danger' : 'primary'} style={TAP} busy={send.isPending}>{words.verb}</Button>
      </div>
    </form>
  );
}

/**
 * The reservations not paid yet, of one trip (`tripId`) or of every trip.
 *
 * @param {object} props
 * @param {string|null} [props.tripId]
 * @param {string} [props.tripName]     the trip in words, when the list is of one trip
 * @param {() => void} [props.onAllTrips]  shows every trip's reservations again
 * @param {boolean} [props.quiet]       nothing at all when there is no reservation (beside other work)
 * @param {object} [props.style]
 */
export default function Reservations({ tripId = null, tripName = '', onAllTrips, quiet = false, style }) {
  const { isOwner, isAdminView } = useAuth();
  const { ready, can } = useRights();
  const inUse = usePaneActive();
  const [find, setFind] = useState('');
  const [act, setAct] = useState(null);
  const maySee = ready && can(RESERVATION_VIEW);
  const mayConfirm = can(RESERVATION_CONFIRM) && !isAdminView;
  const mayRelease = Boolean(isOwner) && !isAdminView; // the release route answers the business's owner only

  const q = useQuery({
    ...ASK_NOW,
    queryKey: ['transit', 'reservations', tripId || 'all'],
    queryFn: async () => {
      const answer = await reservationsApi.list(tripId);
      if (!answer || !Array.isArray(answer.reservations)) throw new Error('The server answered the reservations in a shape this page does not know.');
      return answer.reservations;
    },
    enabled: maySee,
    // Holds run out and new ones come in: read again each minute while the page is in use.
    refetchInterval: (query) => (inUse && query.state.error?.statusCode !== 404 ? 60_000 : false),
    placeholderData: NO_PLACEHOLDER,
    retry: (count, error) => count < 1 && !(error?.statusCode >= 400 && error?.statusCode < 500),
  });

  const paymentOf = usePaymentsOf('SEAT', (q.data || []).map((r) => r.id));

  // The server has no reservations to serve yet: nothing is shown rather than an empty list.
  if (!maySee || (isLost(q) && q.error?.statusCode === 404)) return null;
  const rows = q.data || [];
  if (quiet && !isLost(q) && rows.length === 0 && !act) return null;

  const shown = matchReservations(rows, find);
  const searchable = rows.length > 5 || Boolean(find);
  const many = rows.length >= RESERVATION_CAP;

  const body = () => {
    if (isLost(q)) return <Card><LoadFailed query={q} subject="the reservations" /></Card>;
    if (q.isLoading) return <Skel style={{ height: 96 }} />;
    if (rows.length === 0) {
      return (
        <Card>
          <Empty icon={Ticket} title={tripId ? 'Nothing waiting for payment on this trip' : 'No reservation is waiting for payment'}
            body={tripId ? 'A reservation leaves this list when it is paid, kept or released. The manifest shows who has a seat.'
              : 'Seats passengers reserve in the app and pay you for directly are listed here until you confirm them.'} />
        </Card>
      );
    }
    return (
      <Card>
        <CardBody style={{ display: 'grid', gap: 12 }}>
          {searchable && <Input label="Find a reservation" type="search" icon={Search} placeholder="Name, reference or AZM-ID" value={find} onChange={(e) => setFind(e.target.value)} />}
          {shown.length === 0 && <p className="i-small" style={{ margin: 0 }}>No reservation matches &quot;{find.trim()}&quot;.</p>}
          <div className="i-rows" role="list" aria-label="Reservations not paid yet">
            {shown.map((r) => {
              const hold = holdText(r);
              const who = reservedBy(r);
              const named = (r.seats || []).filter((s) => s.passengerName && s.passengerName !== who).map((s) => `${s.seatId} ${s.passengerName}`);
              return (
                <div key={r.id} role="listitem" data-testid={`reservation-${r.id}`} className="i-row" style={{ flexWrap: 'wrap', rowGap: 10 }}>
                  <div className="i-row__main" style={{ flex: '1 1 260px' }}>
                    <div className="i-row__title">{who}</div>
                    <div className="i-row__meta" style={{ overflowWrap: 'anywhere' }}>
                      Seat {seatsText(r)} · <Code>{r.bookingRef}</Code>{r.passenger?.azamanId ? <> · <Code>{r.passenger.azamanId}</Code></> : ''}
                    </div>
                    {!tripId && r.trip && <div className="i-row__meta">{r.trip.origin} to {r.trip.destination}, leaves {momentText(r.trip.departureAt) || '—'}</div>}
                    {named.length > 0 && <div className="i-row__meta">Also for {named.join(', ')}</div>}
                    {r.customerNote && <div className="i-row__meta">Note: {r.customerNote}</div>}
                  </div>
                  <div className="i-row__end" style={{ flex: '0 1 auto', minWidth: 0, flexWrap: 'wrap', rowGap: 8 }}>
                    <span className="i-small"><span className="i-num" style={{ color: 'var(--text)', fontWeight: 600 }}>{ghs(r.amountGhs)}</span> to collect</span>
                    <Tag tone={hold.over ? 'stop' : 'hold'}>{hold.text}</Tag>
                    <PaymentChip payment={paymentOf(r.id)} whose={`${who}, ${r.bookingRef}`} />
                    {mayConfirm && (
                      <>
                        <Button variant="primary" icon={Banknote} style={TAP} disabled={q.isError} aria-label={`Paid: ${who}, ${r.bookingRef}`} onClick={() => setAct({ kind: 'paid', row: r })}>Paid</Button>
                        <Button style={TAP} icon={Clock} disabled={q.isError} aria-label={`Keep, collect later: ${who}, ${r.bookingRef}`} onClick={() => setAct({ kind: 'keep', row: r })}>Keep, collect later</Button>
                      </>
                    )}
                    {mayRelease && (
                      <Button variant="ghost" style={TAP} disabled={q.isError} aria-label={`Release: ${who}, ${r.bookingRef}`} onClick={() => setAct({ kind: 'release', row: r })}>Release</Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {many && <p className="i-small" role="status" style={{ margin: 0 }}>The server sent its first {RESERVATION_CAP} reservations; there may be more.</p>}
        </CardBody>
      </Card>
    );
  };

  return (
    <section className="i-section" data-testid="reservations" aria-label="Reserved, not paid" style={style}>
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Reserved, not paid</h2>
          <p className="i-section__lede">
            {tripId && tripName ? `${tripName}. ` : ''}
            {rows.length > 0 && !isLost(q)
              ? <>{rows.length}{many ? '+' : ''} reservation{rows.length === 1 ? '' : 's'}, <span data-testid="reservations-to-collect">{toCollectText(rows)}</span> to collect. Unconfirmed seats go back on sale when the hold ends.</>
              : 'Seats go back on sale when the hold ends, unless you confirm them.'}
          </p>
        </div>
        {tripId && onAllTrips && <Button size="sm" onClick={onAllTrips}>Show every trip</Button>}
      </div>
      <OutOfDate query={q} subject="This list" style={{ marginBottom: 12 }}>Confirming waits until it is read again.</OutOfDate>
      {body()}
      <ReservationAction act={act} onClose={() => setAct(null)} />
    </section>
  );
}
