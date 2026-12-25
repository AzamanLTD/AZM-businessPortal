// What the business says about a payment, one dialog for each answer. A dialog
// only collects the answer: the page sends it, and shows what the server made of it.
import { useState } from 'react';

import { cedis, compare, customerOf, latestOf, METHODS, today, typedAmount } from '@/lib/directPayments';
import { Button, Dialog, Input, Select, Textarea } from '@/components/instrument';

const HOW = [{ value: '', label: 'Choose' }, ...METHODS];

/** The end of every form: what went wrong, then back or send. */
function End({ busy, error, onClose, send, disabled = false, variant = 'primary' }) {
  return (
    <>
      {error && <div className="i-banner i-banner--hold" role="alert"><div className="i-banner__body">{error}</div></div>}
      <div className="pay-form__end">
        <Button type="button" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant={variant} busy={busy} disabled={disabled}>{busy ? 'Saving…' : send}</Button>
      </div>
    </>
  );
}
const submit = (send) => (event) => { event.preventDefault(); send(); };

function Came({ payment, onSend, ...end }) {
  const latest = latestOf(payment);
  const closed = payment.then?.length > 0;
  const [method, setMethod] = useState(latest?.method || '');
  const [then, setThen] = useState('');
  return (
    <form className="pay-form" onSubmit={submit(() => onSend({
      type: 'CONFIRM', received: payment.expected, checkedExternally: true, ...(method && { method }), ...(closed && { then }),
    }))}>
      <div>
        <p className="i-text">Look in your own account first. Did this amount arrive?</p>
        <p className="pay-form__sum">{cedis(payment.expected)}</p>
      </div>
      <Select label="How it came" options={HOW} value={method} onChange={(e) => setMethod(e.target.value)} />
      {closed && (
        <fieldset className="pay-choice">
          <legend>This {payment.kind === 'ORDER' ? 'order' : 'bill'} was closed before the money came. What happens now?</legend>
          {payment.then.includes('HAND_OVER') && (
            <label><input type="radio" name="then" value="HAND_OVER" checked={then === 'HAND_OVER'} onChange={() => setThen('HAND_OVER')} />I still have the item and hand it over</label>
          )}
          {payment.then.includes('REFUND') && (
            <label><input type="radio" name="then" value="REFUND" checked={then === 'REFUND'} onChange={() => setThen('REFUND')} />I will send the money back</label>
          )}
        </fieldset>
      )}
      <p className="i-text">
        {then === 'REFUND' ? `${customerOf(payment)} is told that you have the money and will send it back.`
          : `The bill is marked as paid and ${customerOf(payment)} is told. This cannot be undone here.`}
      </p>
      <End {...end} send="Yes, it came" disabled={closed && !then} />
    </form>
  );
}

function NotCome({ payment, onSend, ...end }) {
  const [reason, setReason] = useState('NOT_RECEIVED');
  const [note, setNote] = useState('');
  const words = note.replace(/\s+/g, ' ').trim();
  const needsNote = reason === 'OTHER' && !words;
  return (
    <form className="pay-form" onSubmit={submit(() => onSend({ type: 'PROBLEM', reason, ...(words && { note: words }) }))}>
      <fieldset className="pay-choice">
        <legend>What is wrong?</legend>
        <label><input type="radio" name="reason" checked={reason === 'NOT_RECEIVED'} onChange={() => setReason('NOT_RECEIVED')} />The money is not in my account</label>
        <label><input type="radio" name="reason" checked={reason === 'OTHER'} onChange={() => setReason('OTHER')} />Something else</label>
      </fieldset>
      <Textarea
        label={reason === 'OTHER' ? 'What is wrong' : 'Add a word, if it helps'} maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)}
        required={reason === 'OTHER'} hint={`${customerOf(payment)} reads exactly this. Say what they can do now, for example send the right picture.`}
      />
      <End {...end} send="Tell the customer" disabled={needsNote} />
    </form>
  );
}

function OtherAmount({ payment, onSend, ...end }) {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const amount = typedAmount(text);
  const found = amount && compare(amount, payment.expected);
  const words = note.replace(/\s+/g, ' ').trim();
  const says = {
    LESS: `${found?.by} is still missing. The customer is asked to send the rest.`,
    MORE: `That is ${found?.by} more than was owed. The customer is told. Agree with them what happens with the extra, then answer "Yes, it came".`,
    SAME: 'That is exactly what was owed. Go back and choose "Yes, it came".',
  }[found?.side] || (text.trim() && !amount ? 'Write an amount, for example 45.50.' : `${cedis(payment.expected)} was owed.`);
  return (
    <form className="pay-form" onSubmit={submit(() => onSend({ type: 'PROBLEM', reason: found.side, received: amount, ...(words && { note: words }) }))}>
      <Input label="How much came, in cedis" inputMode="decimal" autoComplete="off" required value={text} onChange={(e) => setText(e.target.value)}
        aria-invalid={Boolean(text.trim()) && !amount} />
      <p className="i-text" aria-live="polite">{says}</p>
      <Textarea label="Add a word, if it helps" maxLength={500} rows={2} value={note} onChange={(e) => setNote(e.target.value)} hint="The customer reads this." />
      <End {...end} send="Tell the customer" disabled={!found || found.side === 'SAME'} />
    </form>
  );
}

function GiveBack({ payment, onSend, ...end }) {
  const refund = payment.refund;
  const owed = refund?.state === 'OWED' ? refund.left : null;
  const last = refund?.sent?.at(-1) || null;
  // Everything is on its way: the server then puts the last entry right.
  const correcting = refund?.state === 'SENT' && !payment.next.includes('GIVE_BACK');
  const most = payment.canGiveBack;
  const [text, setText] = useState(owed || (correcting ? '' : most));
  const [method, setMethod] = useState((correcting && last?.method) || latestOf(payment)?.method || payment.direct?.method || '');
  const [sentOn, setSentOn] = useState((correcting && last?.sentOn) || today());
  const [reference, setReference] = useState((correcting && last?.reference) || '');
  const amount = typedAmount(text);
  const tooMuch = amount && compare(amount, most)?.side === 'MORE';
  const words = reference.trim();
  return (
    <form className="pay-form" onSubmit={submit(() => onSend({
      ...(!correcting && { amount }), ...(method && { method }), ...(sentOn && { sentOn }), ...(words && { reference: words }),
    }))}>
      <div className="i-banner"><div className="i-banner__body">
        Azaman does not move this money. Send it to the customer yourself, then write here what you sent.
      </div></div>
      {correcting ? <p className="i-text">You wrote that you sent {cedis(last?.amount)}. Put right how, when or the reference.</p> : (
        <Input label="How much you sent, in cedis" inputMode="decimal" autoComplete="off" required value={text} onChange={(e) => setText(e.target.value)}
          aria-invalid={!amount || tooMuch} hint={tooMuch ? `You can give back at most ${cedis(most)}.` : owed ? `${cedis(owed)} has to go back.` : `All or a part of ${cedis(most)}.`} />
      )}
      <Select label="How you sent it" options={HOW} required value={method} onChange={(e) => setMethod(e.target.value)} />
      <Input label="On which day" type="date" required max={today()} value={sentOn} onChange={(e) => setSentOn(e.target.value)} />
      <Input label="Transaction ID or reference, if there is one" maxLength={120} autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} />
      <p className="i-text">{customerOf(payment)} is told, and says whether it arrived.</p>
      <End {...end} send={correcting ? 'Save' : 'I sent it'} disabled={!method || !sentOn || (!correcting && (!amount || tooMuch))} />
    </form>
  );
}

const FORMS = {
  CAME: { title: 'Did the money come?', Form: Came },
  NOT_COME: { title: 'It did not come', Form: NotCome },
  AMOUNT: { title: 'Another amount came', Form: OtherAmount },
  GIVE_BACK: { title: 'Give money back', Form: GiveBack },
};

/** `what`: the answer being given (a key of FORMS), or null. */
export default function PaymentAnswer({ what, payment, busy, error, onSend, onClose }) {
  const chosen = FORMS[what];
  return (
    <Dialog open={Boolean(chosen)} onClose={busy ? undefined : onClose} title={chosen?.title || ''} width={480} containFocus>
      {chosen && <chosen.Form payment={payment} busy={busy} error={error} onClose={onClose} onSend={(body) => onSend(what, body)} />}
    </Dialog>
  );
}
