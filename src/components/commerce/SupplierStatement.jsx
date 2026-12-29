import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import { Button, Dialog, Input, Skel } from '@/components/instrument';
import QueryFailed from './QueryFailed';
import { amountInput, cedis, decimal, supplierRecords, validReference } from './supplierRecords';

const group = { display: 'grid', gap: 14, overflowWrap: 'anywhere' };
const actions = { display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' };
const line = { ...actions, justifyContent: 'space-between', alignItems: 'baseline' };
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Africa/Accra' });
const label = (kind) => kind === 'PAYMENT' ? 'payment' : 'invoice';

function History({ data, start }) {
  return (
    <div style={group}>
      <div style={line}><strong>Outstanding</strong><strong>{cedis(data.outstanding)}</strong></div>
      <div style={line}><span>Invoiced</span><span>{cedis(data.billed)}</span></div>
      <div style={line}><span>Paid</span><span>{cedis(data.paid)}</span></div>
      <p className="i-sub">This balance includes only recorded invoices and payments. Purchase orders do not change it.</p>
      <div style={actions}>
        <Button onClick={() => start('INVOICE')}>Record invoice</Button>
        {data.outstanding > 0n && <Button onClick={() => start('PAYMENT')}>Record payment</Button>}
      </div>
      {!data.entries.length ? <p>No entries yet</p> : (
        <details>
          <summary>{data.hasMore ? `Latest ${data.entries.length} entries` : 'Statement entries'}</summary>
          <ol style={{ ...group, padding: 0, listStyle: 'none' }}>
            {data.entries.map((row) => (
              <li key={row.id} style={line}>
                <div><strong>{row.reference}</strong><br />
                  <small>{row.kind === 'PAYMENT' ? 'Payment' : 'Invoice'} · {date.format(new Date(row.createdAt))}</small>
                </div>
                <span>{cedis(row.amount)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

export default function SupplierStatement({ businessId, userId, supplier, onClose }) {
  const api = supplierRecords(businessId, supplier.id);
  const statement = useQuery({
    queryKey: ['retail', 'supplier-statement', businessId, userId, supplier.id],
    queryFn: api.read,
    gcTime: 0, retry: false, placeholderData: () => undefined,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const [kind, setKind] = useState(null);
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [review, setReview] = useState(null);
  const sending = useRef(false);
  const [receipt, setReceipt] = useState(null);
  const payment = kind === 'PAYMENT';
  const balance = statement.data?.outstanding;
  const entered = amountInput(amount);
  const over = payment && entered !== null && entered > balance;
  const valid = entered !== null && !over && validReference(reference) && balance != null;

  function start(next) {
    setKind(next);
    setAmount('');
    setReference('');
    setReview(null);
    setReceipt(null);
  }

  const write = useMutation({
    mutationFn: api.record,
    // A disconnected till must not silently post a queued entry later.
    networkMode: 'always', retry: false, gcTime: 0,
    onSettled: () => { sending.current = false; },
  });
  const status = write.error?.statusCode;
  const refused = status === 403 || status === 401;
  const changed = status === 409 || status === 400 || status === 404;

  function check(event) {
    event.preventDefault();
    if (!valid || statement.isFetching || review) return;
    setReview({
      body: {
        requestId: crypto.randomUUID(), kind, amountGhs: decimal(entered),
        reference: reference.trim(), expectedOutstandingGhs: decimal(balance),
      },
      before: balance, after: payment ? balance - entered : balance + entered,
    });
  }

  function refresh() {
    start(null);
    write.reset();
    statement.refetch();
  }

  function record() {
    if (!review || sending.current || refused || changed || write.isPending) return;
    sending.current = true;
    // Freeze the reviewed balance, amount, reference and UUID on a timeout.
    // A retry can only ask for the very same receipt.
    write.mutate(review.body, {
      onSuccess: (entry) => {
        refresh();
        setReceipt(entry);
      },
    });
  }

  function body() {
    if (refused) return <QueryFailed error={write.error} what="this statement" right="retail.manage" />;
    if (review) return (
      <div style={group}>
        <strong>Record this {label(kind)}?</strong>
        <div style={line}><span>{review.body.reference}</span><strong>{cedis(entered)}</strong></div>
        <div style={line}><span>Outstanding now</span><span>{cedis(review.before)}</span></div>
        <div style={line}><span>Outstanding after entry</span><strong>{cedis(review.after)}</strong></div>
        <p>This updates the supplier statement. No money will be sent.</p>
        {write.isError && <div role="alert" className="i-banner i-banner--stop">
          {changed
            ? (write.error.code === 'REFERENCE_USED' ? 'This reference is already recorded. Check the statement.' : 'The entry was refused. Check the latest statement before trying again.')
            : 'The entry could not be confirmed. Check the statement or retry the same entry.'}
        </div>}
        <div style={actions}>
          {write.isIdle && <Button variant="ghost" onClick={() => setReview(null)}>Edit</Button>}
          {write.isError && <Button onClick={refresh}>Check statement</Button>}
          {!changed && <Button variant="primary" busy={write.isPending} onClick={record}>
            {write.isError ? 'Retry same entry' : `Record ${label(kind)}`}
          </Button>}
        </div>
      </div>
    );
    if (statement.isFetching) return <Skel h={48} />;
    if (statement.isError || !statement.data) return <QueryFailed query={statement} what="this statement" right="retail.manage" />;
    if (!kind) return <History data={statement.data} start={start} />;
    return (
      <form style={group} onSubmit={check}>
        <strong>Record {label(kind)}</strong>
        <span>{payment ? `Enter a payment already made. You owe ${cedis(balance)}.` : 'Enter the amount on the supplier’s invoice.'}</span>
        <Input required inputMode="decimal" label="Amount in cedis" value={amount} onChange={(event) => setAmount(event.target.value)} />
        {amount && entered === null && <span role="alert">Enter a positive amount with up to ten digits and two decimal places.</span>}
        {over && <span role="alert">The payment exceeds the outstanding balance.</span>}
        <Input required maxLength={80} label={payment ? 'Payment reference' : 'Invoice reference'} value={reference} onChange={(event) => setReference(event.target.value)} />
        <div style={actions}>
          <Button type="button" variant="ghost" onClick={() => start(null)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!valid}>Review</Button>
        </div>
      </form>
    );
  }

  return (
    <Dialog open title={`Statement · ${supplier.name}`} width={490} onClose={write.isPending ? undefined : onClose}>
      {receipt && <p role="status">Recorded {label(receipt.kind)} {receipt.reference} for {cedis(receipt.amount)}.</p>}
      {body()}
      <Button variant="ghost" disabled={write.isPending} onClick={onClose}>Close statement</Button>
    </Dialog>
  );
}
