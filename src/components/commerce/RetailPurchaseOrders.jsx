/**
 * The Purchase orders tab: orders for stock, what they cost (in cedis) and whether
 * they have arrived. Seeing them needs retail.view; making, receiving and
 * cancelling them needs retail.manage.
 *
 * The server adds a received order's quantities to stock only for a line that
 * is tied to a product (`productId`). So the form lets a line be tied to one of
 * the business's products, and receiving says plainly how many lines will and
 * will not change stock.
 *
 * Receiving asks what came, because a delivery is often short (WhatCame.jsx).
 *
 * A line may be ordered in packs (`unitsPerPack`): its quantity is then packs
 * and its cost is the cost of one pack, and the form and the receive step say
 * how many units that is, because stock is kept in units.
 *
 * Costs are entered and shown in cedis and sent as exact 2dp strings
 * (`unitCostGhs`); totals are added up in whole pesewas. An order made before
 * costs were kept in cedis has only USDC figures: it says it has no cedi cost
 * yet, and the USDC figures are never shown or converted.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, FileText, Plus, X } from '@/components/icons';

import { useRetailClient } from './retailQueries';
import { Button, Card, Dialog, Empty, Input, Select, Skel, Tag, Textarea } from '@/components/instrument';
import { Do, Dots, Pair, Row, Rows, Says, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import { fmtCedi, fmtCount } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import WhatCame, { confirmsDelivery, deliveryOf } from './WhatCame';
import StockScanner, { confirmsCount, scanLines } from './StockScanner';
import {
  asList, cediFieldText, dateText, hasFigure, MAX_PACK_LINE_UNITS, NO_CEDI_COST, packsText, pesewasOf, pesewasText, plainMessage, PO_OPEN, PO_STATUS,
  statusOf, unitCountText, unitsOfLine, wholeNumber,
} from './retailModel';

const BLANK_LINE = { productId: '', name: '', sku: '', quantity: '1', inPacks: false, packSize: '', unitCost: '', costTyped: false };
const CODE = { color: 'var(--text-2)' };

/** How many units the line's pack holds: a whole number of 2 or more, or null. */
const packSizeOf = (line) => {
  const size = wholeNumber(line.packSize);
  return size !== null && size >= 2 && size <= MAX_PACK_LINE_UNITS ? size : null;
};

/** A refusal from the server, on the form that was refused. */
function Problem({ children }) {
  return (
    <div className="i-banner i-banner--stop" role="alert" data-testid="po-error">
      <AlertCircle size={16} strokeWidth={1.75} />
      <div className="i-banner__body">{children}</div>
    </div>
  );
}

/** Whole pesewas as cedis: "GH₵ 1,250.00". */
const cedisOf = (pesewas) => fmtCedi(pesewas / 100);

/** An order made in cedis carries its cedi total; an older one has only USDC figures. */
const isCediOrder = (order) => hasFigure(order?.totalCostGhs);

/** An order's total in cedis, or "No cedi cost yet" for an older order. */
function OrderTotal({ order }) {
  if (isCediOrder(order)) return fmtCedi(order.totalCostGhs);
  return <span className="i-small" data-testid="po-no-cedi-cost">{NO_CEDI_COST}</span>;
}

function StatusTag({ status }) {
  const { label, tone } = statusOf(PO_STATUS, status);
  return <Tag tone={tone}>{label}</Tag>;
}

// ── Make an order ────────────────────────────────────────────────────────────
function OrderForm({ suppliers, products, productsNote, onClose, onDenied }) {
  const { retailApi } = useRetailClient();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([{ ...BLANK_LINE }]);
  const [problem, setProblem] = useState(null);

  const create = useMutation({
    mutationFn: (body) => retailApi.createPurchaseOrder(body),
    onSuccess: (answer) => {
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      const number = answer?.purchaseOrder?.poNumber;
      toast.go(number ? `Purchase order ${number} made` : 'Purchase order made');
      onClose();
    },
    onError: (error) => refused(error) ? onDenied(error) : setProblem(plainMessage(error, 'The purchase order was not made.')),
  });

  const touch = (i, patch) => setLines((all) => all.map((l, at) => (at === i ? { ...l, ...patch } : l)));
  /**
   * The line with the product's own cedi cost for what it orders: one unit, or
   * one pack once its size is known. A cost someone typed is left alone, and an
   * older USDC cost is never brought in.
   */
  const withOwnCost = (line) => {
    const each = pesewasOf(cediFieldText(products.find((p) => p.id === line.productId)?.costPriceGhs));
    if (line.costTyped || each === null) return line;
    const units = line.inPacks ? packSizeOf(line) : 1;
    return { ...line, unitCost: units === null ? '' : pesewasText(each * units) };
  };
  const retouch = (i, patch) => setLines((all) => all.map((l, at) => (at === i ? withOwnCost({ ...l, ...patch }) : l)));
  // The cost field changes meaning with this choice, so a cost is never carried across it.
  const pickPacks = (i, inPacks) => retouch(i, { inPacks, packSize: '', unitCost: '', costTyped: false });
  const pickProduct = (i, id) => {
    const product = products.find((p) => p.id === id);
    if (!product) return touch(i, { productId: '' });
    return retouch(i, {
      productId: id, name: product.name, sku: product.sku || '',
      ...(hasFigure(product.costPriceGhs) ? { costTyped: false } : {}),
    });
  };

  // A line with nothing typed in it is not a line.
  const used = lines.filter((l) => l.productId || l.name.trim() || l.unitCost.trim());
  const checked = used.map((l) => {
    const quantity = wholeNumber(l.quantity);
    const unitPesewas = pesewasOf(l.unitCost);
    const unitsPerPack = l.inPacks ? packSizeOf(l) : null;
    const units = quantity !== null && quantity >= 1 && (!l.inPacks || unitsPerPack) ? unitsOfLine({ quantity, unitsPerPack }) : null;
    const tooMany = l.inPacks && units !== null && units > MAX_PACK_LINE_UNITS;
    const ok = l.name.trim() && units !== null && !tooMany && unitPesewas !== null;
    return { l, quantity, unitsPerPack, units, tooMany, unitPesewas, ok: Boolean(ok) };
  });
  const lineMoney = (line) => {
    const c = checked.find((x) => x.l === line);
    return c?.ok ? cedisOf(c.quantity * c.unitPesewas) : '—';
  };
  const total = checked.reduce((sum, c) => (c.ok ? sum + c.quantity * c.unitPesewas : sum), 0);
  const ready = supplierId && checked.length > 0 && checked.every((c) => c.ok);

  const submit = (event) => {
    event.preventDefault();
    if (!ready) return;
    setProblem(null);
    create.mutate({
      supplierId,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(expectedDate ? { expectedDate } : {}),
      items: checked.map(({ l, quantity, unitsPerPack, unitPesewas }) => ({
        ...(l.productId ? { productId: l.productId } : {}),
        productName: l.name.trim(), ...(l.sku.trim() ? { sku: l.sku.trim() } : {}), quantity,
        ...(unitsPerPack ? { unitsPerPack } : {}), unitCostGhs: pesewasText(unitPesewas),
      })),
    });
  };

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <Select label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
          <option value="">Choose a supplier</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <Input label="Expected on" type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
      </div>

      <div style={{ display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
          <span className="i-label">What you are ordering (cost in cedis)</span>
          <Button type="button" size="sm" icon={Plus} onClick={() => setLines((all) => [...all, { ...BLANK_LINE }])}>Add a line</Button>
        </div>
        {productsNote && <div className="i-small">{productsNote}</div>}
        {lines.map((line, i) => {
          const tied = Boolean(line.productId);
          const check = checked.find((c) => c.l === line);
          return (
            <div key={i} data-testid="po-line" className="i-well" style={{ display: 'grid', gap: 8, padding: 12 }}>
              {products.length > 0 && (
                <Select aria-label={`Product for line ${i + 1}`} value={line.productId} onChange={(e) => pickProduct(i, e.target.value)}>
                  <option value="">Not one of my products (typed in)</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              )}
              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }}>
                <Input aria-label={`Name for line ${i + 1}`} placeholder="Product name" value={line.name} readOnly={tied} maxLength={200} onChange={(e) => touch(i, { name: e.target.value })} />
                <Input aria-label={`SKU for line ${i + 1}`} placeholder="SKU" value={line.sku} readOnly={tied} maxLength={50} onChange={(e) => touch(i, { sku: e.target.value })} />
              </div>
              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
                <Select aria-label={`How line ${i + 1} is ordered`} value={line.inPacks ? 'PACKS' : 'UNITS'} onChange={(e) => pickPacks(i, e.target.value === 'PACKS')}>
                  <option value="UNITS">In single units</option>
                  <option value="PACKS">In packs or cartons</option>
                </Select>
                {line.inPacks && <Input aria-label={`Units in one pack for line ${i + 1}`} placeholder="Units in one pack" inputMode="numeric" value={line.packSize} onChange={(e) => retouch(i, { packSize: e.target.value })} />}
              </div>
              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto auto', alignItems: 'center' }}>
                <Input aria-label={line.inPacks ? `Number of packs for line ${i + 1}` : `Quantity for line ${i + 1}`} placeholder={line.inPacks ? 'Packs' : 'Quantity'} inputMode="numeric" value={line.quantity} onChange={(e) => touch(i, { quantity: e.target.value })} />
                <Input aria-label={line.inPacks ? `Cost of one pack in cedis for line ${i + 1}` : `Unit cost in cedis for line ${i + 1}`} placeholder={line.inPacks ? 'Cost of one pack (GH₵)' : 'Unit cost (GH₵)'} inputMode="decimal" value={line.unitCost} onChange={(e) => touch(i, { unitCost: e.target.value, costTyped: true })} />
                <span className="i-num" style={{ minWidth: 76, textAlign: 'right', color: 'var(--text-2)' }}>{lineMoney(line)}</span>
                <Button type="button" size="sm" variant="ghost" iconOnly icon={X} aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((_, at) => at !== i))} />
              </div>
              {line.unitCost.trim() && pesewasOf(line.unitCost) === null && (
                <div className="i-small" data-testid="po-line-cost-problem">{line.inPacks ? 'The cost of one pack' : 'The unit cost'} is an amount in cedis of 0 or more, with at most two decimal places.</div>
              )}
              {line.inPacks && line.packSize.trim() && packSizeOf(line) === null && (
                <div className="i-small" data-testid="po-line-pack-problem">A pack holds a whole number of units, 2 or more.</div>
              )}
              {line.inPacks && check?.units && (
                <div className="i-small" data-testid="po-line-units">
                  {check.tooMany
                    ? `One line can bring in at most ${unitCountText(MAX_PACK_LINE_UNITS)}. Check the packs and the pack size.`
                    : `${packsText(check.quantity, check.unitsPerPack)} is ${unitCountText(check.units)}.`}
                </div>
              )}
              {!tied && line.name.trim() && <div className="i-small">Not tied to a product: receiving this line will not change any stock.</div>}
            </div>
          );
        })}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, font: '600 14px/1.4 var(--font)', color: 'var(--text)' }}>
          Total <span className="i-num" data-testid="po-form-total">{cedisOf(total)}</span>
        </div>
      </div>

      <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={2} placeholder="Delivery instructions" />
      {problem && <Problem>{problem}</Problem>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" busy={create.isPending} disabled={!ready}>Make purchase order</Button>
      </div>
    </form>
  );
}

// ── Look at one order; receive or cancel it ──────────────────────────────────
function OrderDetail({ order, start, canManage, allowSerials, scanProducts, onClose, onDenied }) {
  const { retailApi, businessId, userId } = useRetailClient();
  const current = useRef(true);
  useEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);
  const inCedis = isCediOrder(order);
  const queryClient = useQueryClient();
  const [intent, setStep] = useState(start); // null | 'receive' | 'cancel'
  const [problem, setProblem] = useState(null);
  const [typed, setTyped] = useState({}); // what came, by line, as typed
  const lines = asList(order.items).map(line => !allowSerials && line.receiptTrace?.serialsAllowed
    ? { ...line, receiptTrace: { ...line.receiptTrace, serialsAllowed: false } } : line);
  const delivery = deliveryOf(lines, typed);
  // Orders received before anybody was asked how much came say 0 on every line.
  const knowsWhatCame = order.status === 'RECEIVED' && lines.some((l) => l.receivedQty > 0);
  const tied = lines.filter((l) => l.productId).length;
  const packed = lines.filter((l) => l.productId && l.unitsPerPack);
  const [checkHistory, setCheckHistory] = useState(false);
  const open = canManage && PO_OPEN.includes(order.status) && !checkHistory;
  const step = open ? intent : null;
  const [scanner, setScanner] = useState(null);
  const [counted, setCounted] = useState(null);
  const rows = (step === 'receive' || counted) && scanProducts ? scanLines(lines, scanProducts, businessId) : [];
  const scope = JSON.stringify([rows, lines.map(line => [line.id, line.productId, line.quantity,
    line.unitsPerPack, line.sizes, line.receiptTrace?.locationId])]);
  // Even without a barcode scan, changing the order after serial entry
  // cannot move printed identifiers to a replacement product or branch.
  const receiptScope = JSON.stringify([order.supplierId ?? order.supplier?.id, lines.map(line =>
    [line.id, line.productId, line.quantity, line.unitsPerPack, line.receiptTrace?.locationId, line.receiptTrace?.serialsAllowed])]);
  const [serialScope, setSerialScope] = useState(null);
  function editReceipt(next) {
    setTyped(next);
    const hasSerials = Object.values(next).some(line => line.receiptTrace?.serialText?.trim());
    setSerialScope(hasSerials ? receiptScope : null);
  }
  const [invalidated, setInvalidated] = useState(false);
  const stale = invalidated || (serialScope !== null && serialScope !== receiptScope) || ((scanner ?? counted) !== null && (scanner ?? counted) !== scope);
  useEffect(() => {
    if (stale) setInvalidated(true);
  }, [stale]);
  const scanning = scanner !== null;
  function applyCount(counts) {
    setTyped(Object.fromEntries(lines.map(line => [line.id, { came: String(counts[line.id] ?? 0) }])));
    setCounted(scope);
    setScanner(null);
  }

  const change = useMutation({
    mutationFn: (body) => retailApi.updatePurchaseOrder(order.id, body),
    gcTime: 0,
    networkMode: 'always', retry: false,
    // A refresh while the receipt travels must not replace the lines the
    // clerk actually submitted, even when they counted without a scanner.
    onMutate: () => order,
    onSuccess: (result, body, reviewed) => {
      queryClient.invalidateQueries({ predicate: ({ queryKey: key }) =>
        ['retail', 'products', 'pos-products'].includes(key[0]) &&
        (current.current || (key.at(-2) === businessId && key.at(-1) === userId)) });
      if (!current.current) return;
      const supplierId = reviewed.supplierId ?? reviewed.supplier?.id;
      const saved = result?.purchaseOrder;
      if (!confirmsDelivery(result, reviewed.id, body) || (body.status === 'RECEIVED' &&
          (!businessId || (supplierId && (saved.supplierId ?? saved.supplier?.id) !== supplierId)
            || !confirmsCount(saved, businessId, asList(reviewed.items), body)))) {
        setCheckHistory(true);
        setProblem('We could not confirm all the details. Check the order and stock history before trying again.');
        return;
      }
      toast.go(body.status === 'RECEIVED' ? `${order.poNumber} received` : `${order.poNumber} cancelled`);
      onClose();
    },
    onError: (error, body) => {
      if (!current.current) return;
      if (refused(error)) return onDenied(error);
      if (body.status === 'RECEIVED' && error?.statusCode === 409 && error.code === 'SERIAL_ALREADY_RECEIVED') {
        setProblem('A serial number was already received by this shop. Check the original receipt before correcting it.');
        return;
      }
      if (body.status === 'RECEIVED' && (!error?.statusCode || error.statusCode >= 500
          || error.statusCode === 408 || error.statusCode === 409)) {
        setCheckHistory(true);
        setProblem('The receipt is unconfirmed. Check stock history before trying again.');
        queryClient.invalidateQueries({ queryKey: ['retail'] });
        return;
      }
      setProblem(plainMessage(error, 'The purchase order was not updated.'));
    },
  });

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <dl className="i-kv">
        <dt>Supplier</dt><dd>{order.supplier?.name || '—'}</dd>
        <dt>Status</dt><dd><StatusTag status={order.status} /></dd>
        <dt>Ordered</dt><dd>{dateText(order.createdAt, { time: true })}</dd>
        {order.expectedDate && <><dt>Expected</dt><dd>{dateText(order.expectedDate)}</dd></>}
        {order.receivedDate && <><dt>Received</dt><dd>{dateText(order.receivedDate, { time: true })}</dd></>}
      </dl>
      {order.notes && <div className="i-well i-text" style={{ padding: '12px 14px' }}>{order.notes}</div>}
      {!inCedis && (
        <div className="i-small" data-testid="po-older-order">This order was made before costs were kept in cedis, so it has no cedi cost yet.</div>
      )}

      <Card style={{ minWidth: 0 }}>
        <div className="i-table-wrap">
          <table className="i-table">
            <thead>
              <tr><th>Product</th><th>SKU</th><th data-numeric>Qty</th><th data-numeric>Unit cost</th><th data-numeric>Line total</th></tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td style={{ color: 'var(--text)', paddingTop: 10, paddingBottom: 10 }}>{l.productName}{!l.productId && <div className="i-small">Not tied to a product</div>}</td>
                  <td>{l.sku ? <span className="i-code" style={CODE}>{l.sku}</span> : '—'}</td>
                  <td data-numeric>{l.unitsPerPack ? <>{packsText(l.quantity, l.unitsPerPack)}<div className="i-small">{unitCountText(unitsOfLine(l))}</div></> : fmtCount(l.quantity)}{knowsWhatCame && l.receivedQty !== l.quantity && <div className="i-small">{l.receivedQty === 0 ? 'None came' : `${fmtCount(l.receivedQty)} came`}</div>}</td>
                  <td data-numeric>{inCedis && hasFigure(l.unitCostGhs) ? fmtCedi(l.unitCostGhs) : '—'}{l.unitsPerPack && <div className="i-small">per pack</div>}</td>
                  <td data-numeric>{inCedis && hasFigure(l.lineTotalGhs) ? fmtCedi(l.lineTotalGhs) : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} style={{ textAlign: 'right', padding: '12px 12px 12px 20px', borderTop: '1px solid var(--line)', color: 'var(--text-3)' }}>Total</td>
                <td className="i-num" style={{ textAlign: 'right', padding: '12px 20px 12px 12px', borderTop: '1px solid var(--line)', fontWeight: 600, color: 'var(--text)' }}><OrderTotal order={order} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {step === 'receive' && !scanning && !stale && (
        <div className="i-banner">
          <CheckCircle2 size={16} strokeWidth={1.75} />
          <div className="i-banner__body">
          <div className="i-banner__title">Receive {order.poNumber}?</div>
          <div>
            {tied > 0
              ? `${tied} of ${lines.length} line${lines.length === 1 ? '' : 's'} ${tied === 1 ? 'is' : 'are'} tied to a product and will add ${tied === 1 ? 'its' : 'their'} quantity to stock.`
              : 'None of its lines is tied to a product, so no stock will change.'}
            {packed.length > 0 && ` Packs are added as single units: ${packed.map((l) => `${l.productName}, ${packsText(l.quantity, l.unitsPerPack)} = ${unitCountText(unitsOfLine(l))}`).join('; ')}.`}
            {tied > 0 && tied < lines.length && ` The other ${lines.length - tied} will not change any stock.`}
            {tied > 0 && ' A product you do not count stays uncounted.'}
            {' '}A received order cannot be changed.
          </div>
          </div>
        </div>
      )}
      {step === 'receive' && (stale ? <>
        <div role="alert">The order or product list changed. Check the latest quantities before receiving stock.</div>
        <Button onClick={() => { editReceipt({}); setScanner(null); setCounted(null); setInvalidated(false); }}>Discard count and check again</Button>
      </> : scanning ? <StockScanner purchase rows={rows} cancel={() => setScanner(null)} apply={applyCount} /> : (
        <fieldset disabled={change.isPending} style={{ minWidth: 0, border: 0, margin: 0, padding: 0 }}>
          {rows.length > 0 && Object.keys(typed).length === 0 && <Button type="button" style={{ minHeight: 48 }}
            onClick={() => setScanner(scope)}>Count by barcode</Button>}
          {counted && <p className="i-small">Review each quantity. Unscanned lines start at zero. Enter full packs and split units by size before receiving.</p>}
          <WhatCame lines={lines} typed={typed} onChange={editReceipt} />
          {delivery.serialConflict && <div className="i-small" role="status">{delivery.serialConflict}</div>}
        </fieldset>
      ))}
      {step === 'receive' && delivery.nothing && <div className="i-small" role="status">Nothing came at all? Go back and cancel the order instead.</div>}
      {step === 'cancel' && (
        <div className="i-banner">
          <X size={16} strokeWidth={1.75} />
          <div className="i-banner__body">
            <div className="i-banner__title">Cancel {order.poNumber}?</div>
            <div>A cancelled order cannot be reopened, and no stock changes.</div>
          </div>
        </div>
      )}
      {problem && <Problem>{problem}</Problem>}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {canManage && open && step === null && (
          <>
            <Button icon={X} onClick={() => setStep('cancel')}>Cancel order</Button>
            <Button variant="primary" icon={CheckCircle2} onClick={() => setStep('receive')}>Receive</Button>
          </>
        )}
        {step === 'receive' && !scanning && !stale && (
          <>
            <Button variant="ghost" disabled={change.isPending} onClick={() => { setStep(null); setProblem(null); }}>Back</Button>
            <Button variant="primary" icon={CheckCircle2} busy={change.isPending} disabled={!delivery.ready} onClick={() => change.mutate(delivery.body)}>
              {tied > 0 ? 'Receive and add to stock' : 'Mark received'}
            </Button>
          </>
        )}
        {step === 'cancel' && (
          <>
            <Button variant="ghost" disabled={change.isPending} onClick={() => { setStep(null); setProblem(null); }}>Back</Button>
            <Button variant="danger" busy={change.isPending} onClick={() => change.mutate({ status: 'CANCELLED' })}>Cancel this order</Button>
          </>
        )}
        {step === null && <Button variant="ghost" onClick={onClose}>Close</Button>}
      </div>
    </div>
  );
}

const refused = (error) => [401, 403].includes(error?.statusCode);

export default function RetailPurchaseOrders(props) {
  const { businessId, userId } = useRetailClient();
  if (refused(props.query.error)) {
    return <Card><QueryFailed query={props.query} what="the purchase orders" right="retail.view" /></Card>;
  }
  return <OrdersAtWorkplace key={JSON.stringify([businessId, userId])} {...props} />;
}

function OrdersAtWorkplace({ query, suppliers, catalogue, adminView, canManage, canScan, allowSerials }) {
  const [denial, setDenial] = useState(null);
  // A cycle can fail while validating a newly fetched page. Only offer
  // continuation when there is still a verified cursor to retry.
  const retryOlder = query.isFetchNextPageError && query.hasNextPage;
  const failed = query.isError && !retryOlder;
  const [making, setMaking] = useState(false);
  const [look, setLook] = useState(null); // { id, start }
  const orders = useMemo(() => asList(query.data?.purchaseOrders), [query.data]);
  const looked = look && !failed ? orders.find((o) => o.id === look.id) : null;
  if (denial) {
    return <Card><QueryFailed error={denial} what="purchase order changes" right="retail.manage" /></Card>;
  }

  const activeSuppliers = asList(suppliers.data?.suppliers).filter((s) => s.isActive !== false);
  const products = asList(catalogue.data?.products).filter((p) => p.isActive !== false);
  const productsNote = adminView
    ? 'The product list is the owner\'s, so lines here are typed in and will not change stock when received.'
    : catalogue.isError
      ? 'Your products could not be loaded just now, so lines here are typed in and will not change stock when received.'
      : null;

  const cannotMake = suppliers.isPending ? 'Loading your suppliers…'
    : suppliers.isError ? 'Your suppliers could not be loaded just now, so an order cannot be made.'
      : activeSuppliers.length === 0 ? 'Add an active supplier on the Suppliers tab before making an order.'
        : null;

  let body;
  if (query.isPending) {
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 20 }}><Skel h={14} /><Skel h={34} /><Skel h={34} /></div></Card>;
  } else if (failed) {
    body = <Card><QueryFailed query={query} what="the purchase orders" right="retail.view" /></Card>;
  } else if (orders.length === 0) {
    body = <Card><Empty icon={FileText} title="No purchase orders yet" body="Make an order to buy stock from one of your suppliers." /></Card>;
  } else {
    body = (
      <Rows name="Purchase orders" testId="retail-purchase-orders" dots={canManage} head={['Supplier', 'Total', 'How it stands', '']}>
        {orders.map((po) => {
          const open = canManage && PO_OPEN.includes(po.status);
          const look = () => setLook({ id: po.id, start: null });
          const lines = asList(po.items).length;
          return (
            <Row key={po.id} onOpen={look} code={po.poNumber}>
              <Who name={po.supplier?.name || 'No supplier'} openLabel={po.poNumber} onOpen={look} detail={`${po.poNumber} · ${dateText(po.createdAt)}`} />
              <Pair figure main={<OrderTotal order={po} />} sub={`${fmtCount(lines)} ${lines === 1 ? 'line' : 'lines'}`} />
              <Pair main={<StatusTag status={po.status} />} />
              <Says>{open ? <Do icon={CheckCircle2} label={`Receive ${po.poNumber}`} onClick={() => setLook({ id: po.id, start: 'receive' })}>Receive</Do> : null}</Says>
              {canManage && <Dots of={po.poNumber} items={[open && { label: 'Cancel the order', icon: X, danger: true, onClick: () => setLook({ id: po.id, start: 'cancel' }) }]} />}
            </Row>
          );
        })}
      </Rows>
    );
  }

  return (
    <section className="i-section" aria-label="Purchase orders">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Purchase orders</h2>
          <p className="i-section__lede">
            Orders for stock from your suppliers. Receiving one adds its quantities to stock for the lines tied to a product.
            {orders.length >= 100 && ' Beyond the latest 100, only open orders are listed.'}
          </p>
        </div>
        {canManage && (
          <Button variant="primary" icon={Plus} disabled={Boolean(cannotMake)} onClick={() => setMaking(true)}>Make purchase order</Button>
        )}
      </div>
      {canManage && cannotMake && <div className="i-failed i-failed--inline" role="status" data-testid="po-cannot-make">{cannotMake}</div>}
      {body}
      {retryOlder && (
        <div className="i-small" role="alert">Earlier open orders could not be loaded. Try again.</div>
      )}
      {query.hasNextPage && !failed && (
        <div><Button size="sm" busy={query.isFetchingNextPage} disabled={query.isFetching}
          onClick={() => query.fetchNextPage()}>Show earlier open orders</Button></div>
      )}
      <Dialog open={making} onClose={() => setMaking(false)} title="Make purchase order" width={620}>
        {making && <OrderForm suppliers={activeSuppliers} products={products} productsNote={productsNote} onClose={() => setMaking(false)} onDenied={setDenial} />}
      </Dialog>
      <Dialog open={!!looked} onClose={() => setLook(null)} title={looked ? `Purchase order ${looked.poNumber}` : 'Purchase order'} width={620}>
        {looked && <OrderDetail key={JSON.stringify([looked.id, look.start, canManage, allowSerials])}
          order={looked} start={look.start} allowSerials={allowSerials && !adminView} canManage={canManage} onClose={() => setLook(null)} onDenied={setDenial}
          scanProducts={canScan && !adminView && !catalogue.isError && !catalogue.data?.truncated ? products : null} />}
      </Dialog>
    </section>
  );
}
