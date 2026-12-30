import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Button, Card, Dialog, Input, Select, Skel, Tag, Textarea } from '@/components/instrument';
import QueryFailed from './QueryFailed';
import { dateText, idTail } from './retailModel';
import { actionBody, canConnect, dispatchBody, quantityOf, stockTransfers } from './stockTransfers';
import { serialLines, serialProblem } from './receiptSerials';
import StockScanner from './StockScanner';

const group = { display: 'grid', gap: 12, overflowWrap: 'anywhere' };
const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 };
const actions = { ...row, justifyContent: 'flex-end' };
const wording = {
  SEND: ['Send stock', 'Send from branch'],
  RECEIVE: ['Receive stock', 'Confirm receipt'],
  RETURN: ['Return stock', 'Confirm return'],
};
const quantityText = n => n + (n === 1 ? ' unit' : ' units');
const name = (product, size) => size ? product + ' · ' + size : product;
const route = t => t.fromLabel + ' (' + t.fromSku + ') → ' + t.toLabel + ' (' + t.toSku + ')';
const refused = e => e?.statusCode === 403 || e?.statusCode === 401;
const options = (placeholder, rows, label) => [{ value: '', label: placeholder },
  ...rows.map(p => ({ value: p.id, label: label(p) }))];

function status(t) {
  if (t.remainingQty) return t.remainingQty === t.quantity ? 'In transit' : 'Partly in transit';
  if (t.receivedQty === t.quantity) return 'Received';
  if (t.returnedQty === t.quantity) return 'Returned';
  return 'Closed after return';
}

function refusalMessage(code) {
  switch (code) {
    case 'SERIAL_UNAVAILABLE':
      return 'A serial is unavailable for this transfer. Verify the units, product and branches before trying again.';
    case 'INVALID_TRANSFER_SERIALS':
      return 'Check that every unit has one valid serial and no number is repeated.';
    case 'SERIALS_UNAVAILABLE':
      return 'Serial tracking is unavailable. Refresh before trying again.';
    case 'TRANSFER_REF_USED':
      return 'This request was already used for a different transfer. Refresh before trying again.';
    default:
      return 'The transfer could not be recorded. Refresh and check the branches and quantities.';
  }
}

function TransferList({ transfers, begin }) {
  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {transfers.map(t => (
        <li key={t.id} style={{ ...group, padding: 18, borderTop: '1px solid var(--line)' }}>
          <div style={row}>
            <strong>{name(t.productName, t.size)}</strong>
            <Tag tone={t.remainingQty ? 'hold' : 'neutral'}>{status(t)}</Tag>
            {t.serialsRequired && <Tag tone="neutral">Tracked by serial</Tag>}
          </div>
          <div>{route(t)}</div>
          <div className="i-small">Transfer …{idTail(t.id)} · {dateText(t.createdAt, { time: true })} · Barcode {t.barcode}</div>
          <div>Sent {t.quantity} · Received {t.receivedQty} · Returned {t.returnedQty} · Remaining {t.remainingQty}</div>
          {t.remainingQty > 0 && <div style={row}>
            <Button onClick={() => begin('RECEIVE', t)}>Receive at {t.toLabel}</Button>
            <Button onClick={() => begin('RETURN', t)}>Return to {t.fromLabel}</Button>
          </div>}
        </li>
      ))}
    </ol>
  );
}

// Hold the human-reviewed route and available quantity through confirmation.
// The server checks both branches, SKU, barcode, size and stock under lock.
function TransferDialog({ draft, write, commit, close }) {
  const { kind, transfer, products } = draft;
  const [origin, setOrigin] = useState('');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [size, setSize] = useState('');
  const [raw, setRaw] = useState('');
  const [serialText, setSerialText] = useState('');
  const [review, setReview] = useState(null);
  const [scanning, setScanning] = useState(false);
  const from = products.find(p => p.id === fromId);
  const destinations = products.filter(p => canConnect(from, p));
  const to = destinations.find(p => p.id === toId);
  const locations = [...new Map(products.filter(p => p.stockQty > 0).map(p => [p.locationId, p.locationLabel]))];
  const sources = products.filter(p => p.locationId === origin && p.stockQty > 0);
  const stock = from?.sizes ? from.sizes.find(s => s.name === size)?.left : from?.stockQty;
  const available = transfer ? transfer.remainingQty : to && stock != null
    ? Math.min(stock, 1_000_000 - to.stockQty) : null;
  const amount = quantityOf(raw, available);
  const required = transfer?.serialsRequired === true;
  const showSerials = transfer ? required : draft.serialsAllowed && to && from.sizes === null;
  const serialNumbers = showSerials && (required || serialText) ? serialLines(serialText) : undefined;
  const problem = amount && serialNumbers ? serialProblem(serialNumbers, amount) : null;
  const ready = amount !== null && (transfer || to) && !problem;
  const receiving = kind === 'RECEIVE';
  const changed = [400, 404, 409, 422].includes(write.error?.statusCode) || write.error?.code === 'SERIALS_UNAVAILABLE';
  const retry = write.isError && !changed;
  const item = transfer ?? from;
  const countedName = transfer ? name(transfer.productName, transfer.size) : from && name(from.name, size);

  function check(event) {
    event.preventDefault();
    if (!ready || review) return;
    const body = transfer ? actionBody(transfer, kind, amount, serialNumbers)
      : dispatchBody(from, to, size || null, amount, serialNumbers);
    setReview({ transfer, body });
  }

  return (
    <Dialog open title={wording[kind][0]} width={480} onClose={write.isPending ? undefined : close}>
      {transfer && <p className="i-small" style={{ overflowWrap: 'anywhere' }}>
        Transfer {transfer.id} · {dateText(transfer.createdAt, { time: true })}
      </p>}
      {scanning ? <>
        <strong>{countedName} · {item.barcode}</strong>
        <span>{transfer ? route(transfer) : from.locationLabel + ' → ' + to.locationLabel}</span>
        <StockScanner rows={[{ id: item.id, label: countedName, limit: available, barcode: item.barcode }]}
          cancel={() => setScanning(false)} apply={counts => { setRaw(String(counts[item.id])); setScanning(false); }} />
      </> : !review ? <form style={group} onSubmit={check}>
        {transfer ? <>
          <strong>{name(transfer.productName, transfer.size)}</strong>
          <span>{route(transfer)}</span>
          <span>Barcode {transfer.barcode}</span>
        </> : <>
          <Select label="From branch" value={origin} onChange={e => {
            setOrigin(e.target.value); setFromId(''); setToId(''); setSize(''); setRaw(''); setSerialText('');
          }} options={[{ value: '', label: 'Select a branch' }, ...locations.map(([value, label]) => ({ value, label }))]} />
          {origin && <Select label="Product" value={fromId} onChange={e => {
            setFromId(e.target.value); setToId(''); setSize(''); setRaw(''); setSerialText('');
          }} options={options('Select a product', sources, p => p.name + ' · ' + p.sku + ' · ' + p.barcode)} />}
          {from && (destinations.length ? <Select label="To branch and product" value={toId}
            onChange={e => { setToId(e.target.value); setSize(''); setRaw(''); setSerialText(''); }}
            options={options('Select a destination', destinations, p => p.locationLabel + ' · ' + p.name + ' · ' + p.sku)} />
            : <span role="status">No other available branch matches this barcode and size range.</span>)}
          {to && from.sizes && <Select label="Size" value={size} onChange={e => { setSize(e.target.value); setRaw(''); setSerialText(''); }}
            options={[{ value: '', label: 'Select a size' }, ...from.sizes.filter(s => s.left > 0)
              .map(s => ({ value: s.name, label: s.name + ' · ' + s.left + ' available' }))]} />}
        </>}
        {available === 0 && <span role="alert">The destination is at its stock limit.</span>}
        {available > 0 && <>
          {!raw && <Button type="button" style={{ minHeight: 48 }} onClick={() => setScanning(true)}>Count by barcode</Button>}
          <Input label="Units" value={raw} inputMode="numeric" autoComplete="off" onChange={e => setRaw(e.target.value)} />
          <span className="i-small">{quantityText(available)} {transfer ? 'remaining' : 'available'}</span>
          {showSerials && <>
            <Textarea label="Serial numbers" rows={3} value={serialText} required={required}
              autoComplete="off" autoCapitalize="none" spellCheck={false}
              hint={(required ? 'Required. ' : 'Optional. ') + 'Check the physical units and enter one serial per line, up to 100 units.'}
              onChange={e => setSerialText(e.target.value)} />
            {problem && <span role="alert">{problem}</span>}
          </>}
          {raw && amount === null && <span role="alert">Enter a whole number from 1 to {Math.min(available, 1_000_000)}.</span>}
        </>}
        <div style={actions}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!ready}>Review</Button>
        </div>
      </form> : <div style={group}>
        <strong>{quantityText(amount)} · {transfer ? name(transfer.productName, transfer.size) : name(from.name, size)}</strong>
        {transfer ? <>
          <span>{route(transfer)} · Barcode {transfer.barcode}</span>
          <span>Confirm only the units physically {receiving ? 'received at ' + transfer.toLabel : 'back at ' + transfer.fromLabel}.
            {' '}{quantityText(transfer.remainingQty - amount)} will remain in transit.</span>
        </> : <>
          <span>From {from.locationLabel} · {from.sku}</span>
          <span>To {to.locationLabel} · {to.name} · {to.sku}</span>
          <span>Barcode {from.barcode}</span>
          <span>This removes the units from {from.locationLabel}. They become available at {to.locationLabel} only after receipt.</span>
        </>}
        {review.body.serialNumbers && <span>{quantityText(amount)} with serial numbers.
          {!transfer && ' The receiving or returning branch must enter each serial again.'}</span>}
        {write.isError && <div role="alert">{changed
          ? refusalMessage(write.error.code)
          : 'The result is unknown. Retry this same request or refresh before doing anything else.'}</div>}
        <div style={actions}>
          {write.isError ? <Button onClick={close}>Refresh transfers</Button> :
            <Button variant="ghost" disabled={write.isPending} onClick={() => setReview(null)}>Edit</Button>}
          {!changed && <Button variant="primary" busy={write.isPending} onClick={() => commit(review)}>
            {retry ? 'Retry same request' : wording[kind][1]}
          </Button>}
        </div>
      </div>}
    </Dialog>
  );
}

export default function RetailTransfers({ businessId, userId }) {
  const client = useQueryClient();
  const api = useMemo(() => stockTransfers(businessId), [businessId]);
  const query = useQuery({
    queryKey: ['retail', 'stock-transfers', businessId, userId], queryFn: api.read,
    gcTime: 0, retry: false, placeholderData: () => undefined,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const [draft, setDraft] = useState(null);
  const [notice, setNotice] = useState('');
  const sending = useRef(false);
  const write = useMutation({
    mutationFn: api.commit, networkMode: 'always', retry: false, gcTime: 0,
    onSettled: () => { sending.current = false; },
  });

  function refresh() {
    setDraft(null);
    write.reset();
    client.invalidateQueries({ predicate: ({ queryKey: k }) => ['retail', 'products', 'pos-products'].includes(k[0]) &&
      k.at(-2) === businessId && k.at(-1) === userId });
  }
  function begin(kind, transfer) {
    setNotice('');
    setDraft({ kind, transfer, products: query.data.products, serialsAllowed: query.data.serialsAllowed });
  }
  function commit(review) {
    if (sending.current) return;
    sending.current = true;
    write.mutate(review, {
      onSuccess: t => {
        setNotice('Transfer recorded. ' + route(t) + '. ' + t.receivedQty + ' received, ' + t.returnedQty + ' returned, ' + t.remainingQty + ' remaining.');
        refresh();
      },
    });
  }

  if (refused(write.error)) return <QueryFailed error={write.error} what="stock transfers" right="retail.manage" />;
  if (query.isError) return <QueryFailed query={query} what="stock transfers" right="retail.manage" />;
  if (query.isPending || (query.isFetching && !draft)) return <Skel h={120} />;
  const { products, transfers } = query.data;
  const pending = transfers.filter(t => t.remainingQty > 0);
  const completed = transfers.filter(t => !t.remainingQty);
  return (
    <section style={group} aria-label="Branch transfers">
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <h2 className="i-h2">Branch transfers</h2>
        <div style={actions}>
          <Button onClick={() => { setNotice(''); refresh(); }}>Refresh</Button>
          {products.some(p => p.stockQty > 0) && <Button variant="primary" onClick={() => begin('SEND')}>Send stock</Button>}
        </div>
      </div>
      <span className="i-sub">Move stock between branches you manage. Both products need the same barcode and size range.</span>
      {notice && <div role="status">{notice}</div>}
      {pending.length ? <Card><TransferList transfers={pending} begin={begin} /></Card> : <p>No transfers in transit.</p>}
      {!products.some(p => p.stockQty > 0) && <p>No tracked units are available to send.</p>}
      {completed.length > 0 && <details>
        <summary>Recently closed transfers ({completed.length})</summary>
        <Card><TransferList transfers={completed} /></Card>
      </details>}
      {draft && <TransferDialog draft={draft} write={write} commit={commit}
        close={() => { if (write.isError) refresh(); else setDraft(null); }} />}
    </section>
  );
}
