import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import { Button, Dialog, Input, Skel } from '@/components/instrument';
import QueryFailed from './QueryFailed';
import { amountInput, balanceDifference, cedis, decimal, supplierRecords, validReference } from './supplierRecords';

const group = { display: 'grid', gap: 14, overflowWrap: 'anywhere' };
const actions = { display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' };
const line = { ...actions, justifyContent: 'space-between', alignItems: 'baseline' };
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Africa/Accra' });
const label = (kind) => kind === 'PAYMENT' ? 'payment' : 'invoice';

function BalanceCheck({ outstanding }) {
  const [value, setValue] = useState(null);
  const open = value !== null;
  const difference = balanceDifference(value, outstanding);
  return (
    <div style={group}>
      <Button type="button" aria-expanded={open} onClick={() => setValue(open ? null : '')}>
        {open ? 'Close comparison' : 'Compare balances'}
      </Button>
      {open && <>
        <Input inputMode="decimal" autoComplete="off" label="Supplier balance in cedis" value={value}
          onChange={event => setValue(event.target.value)} />
        <span className="i-sub">Use the same date for both balances. Nothing is saved or paid.</span>
        <span role="status">
          {!value.trim() ? null : difference === null
            ? 'Enter zero or a positive amount with up to two decimal places.'
            : difference === 0n
              ? 'Balances match. Check the individual invoices and payments too.'
              : `The supplier shows ${cedis(difference < 0n ? -difference : difference)} ${difference > 0n ? 'more' : 'less'} due. Check for missing invoices or payments.`}
        </span>
      </>}
    </div>
  );
}

const accessDenied = (error) => [401, 403].includes(error?.statusCode) || error?.code === 'SUPPLIER_ACCESS';

function History({ data: first, start, read, refresh, onDenied }) {
  const [data, setData] = useState(first);
  const [problem, setProblem] = useState(null);
  const [loading, setLoading] = useState(false);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function older() {
    if (pending.current || !data.nextCursor) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    try {
      const next = await read({ signal: controller.signal, previous: data });
      if (!controller.signal.aborted) setData(next);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (accessDenied(error)) onDenied(error);
      else setProblem(error || new Error());
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  if (problem) {
    return <div style={group}>
      <span role="alert">Could not confirm older entries. The statement may have changed.</span>
      <Button onClick={refresh}>Refresh statement</Button>
    </div>;
  }
  return (
    <div style={group}>
      <div style={line}><strong>Outstanding</strong><strong>{cedis(data.outstanding)}</strong></div>
      <div style={line}><span>Invoiced</span><span>{cedis(data.billed)}</span></div>
      <div style={line}><span>Paid</span><span>{cedis(data.paid)}</span></div>
      <p className="i-sub">This balance includes only recorded invoices and payments. Purchase orders do not change it.</p>
      <BalanceCheck outstanding={data.outstanding} />
      <div style={actions}>
        <Button disabled={loading} onClick={() => start('INVOICE')}>Record invoice</Button>
        {data.outstanding > 0n && <Button disabled={loading} onClick={() => start('PAYMENT')}>Record payment</Button>}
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
          {data.nextCursor && <Button busy={loading} onClick={older}>Load older entries</Button>}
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
  const [denied, setDenied] = useState(null);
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
  const refusal = denied || [statement.error, write.error].find(accessDenied);
  const unavailable = Boolean(refusal) || statement.isFetching || statement.isError || !statement.data;
  // A subsequent successful query must not bring a denied review back to life.
  useEffect(() => {
    if (refusal) {
      setDenied(refusal);
      start(null);
    }
  }, [refusal]);
  const changed = status === 409 || status === 400 || status === 404;

  function check(event) {
    event.preventDefault();
    if (!valid || unavailable || review) return;
    setReview({
      body: {
        requestId: crypto.randomUUID(), kind, amountGhs: decimal(entered),
        reference: reference.trim(), expectedOutstandingGhs: decimal(balance),
        expectedBilledGhs: decimal(statement.data.billed), expectedPaidGhs: decimal(statement.data.paid),
      },
      before: balance, after: payment ? balance - entered : balance + entered,
    });
  }

  function refresh() {
    start(null);
    write.reset();
    return statement.refetch();
  }

  function record() {
    if (!review || sending.current || unavailable || changed || write.isPending) return;
    sending.current = true;
    // Freeze the reviewed balance, amount, reference and UUID on a timeout.
    // A retry can only ask for the very same receipt.
    write.mutate(review.body, {
      onSuccess: async (entry) => {
        // A confirmed record does not grant permission to view the ledger.
        // Wait for the current worker's fresh read before showing any receipt.
        const updated = await refresh();
        if (updated.isSuccess && updated.data) setReceipt(entry);
      },
    });
  }

  function body() {
    if (refusal?.statusCode === 401) return <div role="alert">Sign in again to view this statement.</div>;
    if (refusal) return <QueryFailed error={refusal} what="this statement" right="retail.manage" />;
    if (statement.isFetching) return <Skel h={48} />;
    if (statement.isError || !statement.data) return <QueryFailed query={statement} what="this statement" right="retail.manage" />;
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
    if (!kind) return <History key={statement.dataUpdatedAt} data={statement.data} start={start}
      read={api.read} refresh={refresh} onDenied={setDenied} />;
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
      {receipt && !unavailable && <p role="status">Recorded {label(receipt.kind)} {receipt.reference} for {cedis(receipt.amount)}.</p>}
      {body()}
      <Button variant="ghost" disabled={write.isPending} onClick={onClose}>Close statement</Button>
    </Dialog>
  );
}
