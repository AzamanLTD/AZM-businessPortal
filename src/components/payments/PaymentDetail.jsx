// One payment, read from the server, with everything a person needs to say
// whether the money came: the proof, the amounts side by side, where it was
// paid to, and what was said before.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Copy, Undo2 } from '@/components/icons';

import {
  billOf, cedis, compare, customerOf, directPayments, fieldWords, historyLine, latestOf, methodOf, moment, paymentPath, problemWords, stateOf, titleOf,
} from '@/lib/directPayments';
import { printed } from '@/lib/receivingAccount';
import { qk } from '@/lib/queryKeys';
import { toast } from '@/lib/toast';
import { Avatar, Button, Card, Failed, Skel, Tag } from '@/components/instrument';
import ProofPicture from './ProofPicture';

const NETWORK = { MTN: 'MTN MoMo', TELECEL: 'Telecel Cash', AT: 'AT Money' };

function Warning({ title, children }) {
  return (
    <div className="i-banner i-banner--hold">
      <AlertTriangle size={18} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body"><div className="i-banner__title">{title}</div>{children && <div>{children}</div>}</div>
    </div>
  );
}

function CopyId({ value }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); toast.go('Copied'); } catch { toast.stop('This could not be copied. Select it by hand.'); }
  };
  return <><span className="i-num">{value}</span> <Button variant="ghost" icon={Copy} onClick={copy} aria-label={`Copy the transaction ID ${value}`} style={{ minHeight: 48 }}>Copy</Button></>;
}

/** Sent beside due, and what the difference is. */
function Sums({ payment, attempt }) {
  const verdict = compare(attempt.amount, attempt.due);
  const came = attempt.received && compare(attempt.received, attempt.amount)?.side !== 'SAME' ? attempt.received : null;
  const says = verdict ? { SAME: 'The same amount', LESS: `${verdict.by} less than is due`, MORE: `${verdict.by} more than is due` }[verdict.side]
    : 'The customer did not say how much they sent. Read it from the picture.';
  return (
    <dl className="pay-sums">
      <div><dt>Customer says they sent</dt><dd>{cedis(attempt.amount)}</dd></div>
      <div><dt>Due</dt><dd>{cedis(attempt.due ?? payment.due)}</dd></div>
      <div className="pay-sums__verdict" data-side={verdict?.side}>{says}{came && `. ${cedis(came)} came, says the business.`}</div>
    </dl>
  );
}

function PaidTo({ to, oldDetails }) {
  if (!to) return <div><dt>Paid to</dt><dd>—<br /><span className="i-small">This payment is older than the record of account details.</span></dd></div>;
  return (
    <div>
      <dt>Paid to</dt>
      <dd>
        <span className="pay-facts__number">{printed(to.accountNumber, to.channel)}</span><br />
        {to.accountName || 'Name not known'}, {NETWORK[to.provider] || to.provider || (to.channel === 'BANK' ? 'Bank' : 'Mobile money')}
        {(oldDetails || to.inUse === false) && <><br /><span className="i-small">These are your older details. Look in this account too.</span></>}
      </dd>
    </div>
  );
}

function Facts({ attempt }) {
  const from = [attempt.senderName, attempt.senderNumber].filter(Boolean).join(', ');
  return (
    <dl className="pay-facts">
      <PaidTo to={attempt.paidTo} oldDetails={attempt.paidToOldDetails} />
      <div><dt>Transaction ID</dt><dd>{attempt.transactionId ? <CopyId value={attempt.transactionId} /> : '—'}</dd></div>
      <div><dt>From</dt><dd>{from || '—'}</dd></div>
      <div><dt>Paid</dt><dd>{moment(attempt.paidAt)}</dd></div>
      <div><dt>Proof sent</dt><dd>{moment(attempt.sentAt)}</dd></div>
      {attempt.reference && <div><dt>Reference</dt><dd>{attempt.reference}</dd></div>}
    </dl>
  );
}

const CLOSED = {
  TAKEN: 'Someone else has bought this item since.',
  NOT_PAID_IN_TIME: 'It was not paid in time, so it was let go.',
  CANCELLED: 'It was cancelled.',
};

function Warnings({ payment, attempt }) {
  const missing = fieldWords(attempt.missing);
  const typed = fieldWords(attempt.typed);
  return (
    <>
      {payment.test && <Warning title="This is a test payment. No real money moved." />}
      {payment.closed && ['WAITING', 'PROBLEM'].includes(payment.state) && (
        <Warning title="This bill was closed before you answered">{CLOSED[payment.closed.reason] || ''} If the money came, say what happens with it.</Warning>
      )}
      {(attempt.usedBefore || []).map((use, i) => (
        <Warning key={use.id || i} title={use.same === 'TRANSACTION_ID' ? 'This transaction ID was used before' : 'This picture was used before'}>
          {use.elsewhere ? 'At another business' : (
            <Link to={paymentPath(use.kind, use.id)}>For {use.reference || 'another bill'} of yours</Link>
          )}, {moment(use.sentAt)}{use.sameCustomer ? ', by the same customer' : ', by another customer'}{use.confirmed ? '. That payment was confirmed.' : '.'}
        </Warning>
      ))}
      {missing && <p className="i-text">The customer did not have {missing}.</p>}
      {typed && <p className="i-text">Typed by the customer, not read from the proof: {typed}.</p>}
    </>
  );
}

function Refund({ refund }) {
  const state = {
    OWED: refund.missing ? `The customer says it did not arrive. ${cedis(refund.left)} still has to go back.` : `${cedis(refund.left)} still has to go back.`,
    SENT: 'You sent it. The customer has not said yet that it arrived.',
    RECEIVED: 'The customer has it.',
  }[refund.state];
  const row = { SENT: 'On its way', RECEIVED: 'Arrived', MISSING: 'Did not arrive' };
  return (
    <section aria-label="Money back">
      <h3 className="i-h2">Money back: {cedis(refund.amount)}</h3>
      <p className="i-text">{state}</p>
      <ul className="pay-lines">
        {(refund.sent || []).map((one) => (
          <li key={one.number}>
            <span><strong className="i-num">{cedis(one.amount)}</strong>{methodOf(one.method) && `, ${methodOf(one.method)}`}{one.sentOn && `, ${new Date(`${one.sentOn}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`}{one.reference && `, ${one.reference}`}</span>
            <Tag tone={one.state === 'MISSING' ? 'stop' : one.state === 'RECEIVED' ? 'go' : 'neutral'}>{row[one.state] || one.state}</Tag>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What was already said about the latest proof, and by whom. */
function Answer({ payment, attempt }) {
  if (payment.direct && !attempt) {
    return <p className="i-text">You wrote down yourself that this was paid{methodOf(payment.direct.method) ? ` by ${methodOf(payment.direct.method).toLowerCase()}` : ''}, {moment(payment.direct.at)}. No proof was sent.</p>;
  }
  if (!attempt?.reviewedAt) return null;
  return (
    <p className="i-text">
      <strong>{attempt.problem ? problemWords(attempt.problem) : `The money came${methodOf(attempt.method) ? `, ${methodOf(attempt.method).toLowerCase()}` : ''}.`}</strong><br />
      Answered by {attempt.reviewedBy?.name || 'someone at the business'}, {moment(attempt.reviewedAt)}
    </p>
  );
}

function History({ businessId, payment }) {
  const [open, setOpen] = useState(false);
  const asked = useQuery({
    queryKey: qk.payments.history(businessId, payment.kind, payment.id), queryFn: () => directPayments.history(payment.kind, payment.id),
    enabled: open, placeholderData: () => undefined,
  });
  return (
    <details className="i-card pay-more" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>What happened so far</summary>
      <div className="pay-more__body">
        {asked.isError ? <Failed inline onRetry={asked.refetch} /> : !asked.data ? <Skel h={80} /> : (
          <>
            {asked.data.intact === false && <Warning title="These lines do not fit together any more. Tell Azaman." />}
            <ol className="pay-lines">
              {asked.data.history.map(historyLine).map((line, i) => (
                <li key={i}><span><strong>{line.who}</strong>: {line.what}{line.amount && `, ${line.amount}`}</span><span className="i-small">{line.at}</span></li>
              ))}
            </ol>
          </>
        )}
      </div>
    </details>
  );
}

/**
 * @param {object} props
 * @param {any} props.payment
 * @param {boolean} [props.whole]        false while only the list's shorter copy is here
 * @param {string|null} [props.notice]   what this person should know first (somebody else answered)
 * @param {(to: string) => boolean} props.mayOpen
 * @param {(what: string) => void} props.onAnswer
 * @param {import('react').ReactNode} [props.after]  what comes next, once it is answered
 */
export default function PaymentDetail({ businessId, payment, whole = true, notice, mayOpen, onAnswer, after }) {
  const attempt = latestOf(payment);
  const name = customerOf(payment);
  const state = stateOf(payment);
  const bill = billOf(payment);
  const earlier = (payment.attempts || []).slice(0, -1).reverse();
  const may = (what) => whole && payment.next?.includes(what);
  const back = may('REFUND_SENT') || may('GIVE_BACK');
  return (
    <>
      <Card flush>
        <div className="pay-one__head">
          <Avatar squircle size={48} name={name} src={payment.customer?.profilePictureUrl} />
          <div className="pay-one__main">
            <h2 className="pay-one__name" tabIndex={-1} data-pay-name>{name}</h2>
            <div className="i-text">{titleOf(payment)}{payment.reference && <> · <span className="i-num">{payment.reference}</span></>}</div>
          </div>
          <Tag tone={state.tone} mark={state.mark}>{state.label}</Tag>
        </div>
        {notice && <div role="alert" className="i-banner i-banner--hold" style={{ margin: 'var(--s-4) var(--s-5) 0' }}><div className="i-banner__body">{notice}</div></div>}
        <div className="pay-one__body">
          {attempt ? <ProofPicture key={attempt.number} businessId={businessId} payment={payment} attempt={attempt} name={name} /> : (
            <div className="pay-shot pay-shot--none"><strong>No proof was sent</strong><span className="i-text">The business recorded this payment itself.</span></div>
          )}
          <div className="pay-one__facts">
            {attempt ? <Sums payment={payment} attempt={attempt} /> : (
              <dl className="pay-sums"><div><dt>Paid</dt><dd>{cedis(payment.received ?? payment.amount)}</dd></div><div><dt>Bill</dt><dd>{cedis(payment.amount)}</dd></div></dl>
            )}
            <Answer payment={payment} attempt={attempt} />
            {payment.refund && <Refund refund={payment.refund} />}
            {attempt && <Warnings payment={payment} attempt={attempt} />}
            {attempt && <Facts attempt={attempt} />}
            {bill && mayOpen(bill.to) && <Link className="pay-chip" to={bill.to}>{bill.label}</Link>}
          </div>
        </div>
        {(may('CONFIRM') || may('PROBLEM') || back) && (
          <div className="pay-answer" role="group" aria-label="Your answer">
            {may('CONFIRM') && <Button variant="primary" icon={Check} onClick={() => onAnswer('CAME')}>Yes, it came</Button>}
            {may('PROBLEM') && <Button onClick={() => onAnswer('NOT_COME')}>It did not come</Button>}
            {may('PROBLEM') && <Button onClick={() => onAnswer('AMOUNT')}>Wrong amount</Button>}
            {back && (
              <Button variant={payment.refund?.state === 'OWED' ? 'primary' : 'default'} icon={Undo2} onClick={() => onAnswer('GIVE_BACK')}>
                {payment.refund?.state === 'SENT' && !may('GIVE_BACK') ? 'Correct what you sent' : 'Give money back'}
              </Button>
            )}
          </div>
        )}
        {after}
      </Card>
      {earlier.length > 0 && (
        <details className="i-card pay-more">
          <summary>{earlier.length === 1 ? 'The proof before this one' : `${earlier.length} proofs before this one`}</summary>
          <div className="pay-more__body">
            <ol className="pay-lines">
              {earlier.map((one) => (
                <li key={one.number}>
                  <span><strong className="i-num">{cedis(one.amount)}</strong>{one.transactionId && `, ${one.transactionId}`}. {one.problem ? problemWords(one.problem) : ''}</span>
                  <span className="i-small">{moment(one.sentAt)}{one.reviewedBy?.name && `, answered by ${one.reviewedBy.name}`}</span>
                </li>
              ))}
            </ol>
          </div>
        </details>
      )}
      {whole && <History businessId={businessId} payment={payment} />}
    </>
  );
}
