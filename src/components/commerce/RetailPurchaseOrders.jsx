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
 * Costs are entered and shown in cedis and sent as exact 2dp strings
 * (`unitCostGhs`); totals are added up in whole pesewas. An order made before
 * costs were kept in cedis has only USDC figures: it says it has no cedi cost
 * yet, and the USDC figures are never shown or converted.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, FileText, Plus, X } from '@/components/icons';

import { retailApi } from '@/lib/marketplaceApi';
import { Button, Card, Dialog, Empty, Input, Select, Skel, Tag, Textarea } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { fmtCedi, fmtCount } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import {
  asList, cediFieldText, dateText, hasFigure, NO_CEDI_COST, pesewasOf, pesewasText, plainMessage, PO_OPEN, PO_STATUS,
  statusOf, wholeNumber,
} from './retailModel';

const BLANK_LINE = { productId: '', name: '', sku: '', quantity: '1', unitCost: '' };
const CODE = { color: 'var(--text-2)' };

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
function OrderForm({ suppliers, products, productsNote, onClose }) {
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
    onError: (error) => setProblem(plainMessage(error, 'The purchase order was not made.')),
  });

  const touch = (i, patch) => setLines((all) => all.map((l, at) => (at === i ? { ...l, ...patch } : l)));
  const pickProduct = (i, id) => {
    const product = products.find((p) => p.id === id);
    if (!product) return touch(i, { productId: '' });
    return touch(i, {
      productId: id, name: product.name, sku: product.sku || '',
      // The product's own cedi cost, when it has one; an older USDC cost is never brought in.
      unitCost: hasFigure(product.costPriceGhs) ? cediFieldText(product.costPriceGhs) : lines[i].unitCost,
    });
  };

  // A line with nothing typed in it is not a line.
  const used = lines.filter((l) => l.productId || l.name.trim() || l.unitCost.trim());
  const checked = used.map((l) => {
    const quantity = wholeNumber(l.quantity);
    const unitPesewas = pesewasOf(l.unitCost);
    const ok = l.name.trim() && quantity !== null && quantity >= 1 && unitPesewas !== null;
    return { l, quantity, unitPesewas, ok: Boolean(ok) };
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
      items: checked.map(({ l, quantity, unitPesewas }) => ({
        ...(l.productId ? { productId: l.productId } : {}),
        productName: l.name.trim(), ...(l.sku.trim() ? { sku: l.sku.trim() } : {}), quantity, unitCostGhs: pesewasText(unitPesewas),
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
              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto auto', alignItems: 'center' }}>
                <Input aria-label={`Quantity for line ${i + 1}`} placeholder="Quantity" inputMode="numeric" value={line.quantity} onChange={(e) => touch(i, { quantity: e.target.value })} />
                <Input aria-label={`Unit cost in cedis for line ${i + 1}`} placeholder="Unit cost (GH₵)" inputMode="decimal" value={line.unitCost} onChange={(e) => touch(i, { unitCost: e.target.value })} />
                <span className="i-num" style={{ minWidth: 76, textAlign: 'right', color: 'var(--text-2)' }}>{lineMoney(line)}</span>
                <Button type="button" size="sm" variant="ghost" iconOnly icon={X} aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((_, at) => at !== i))} />
              </div>
              {line.unitCost.trim() && pesewasOf(line.unitCost) === null && (
                <div className="i-small" data-testid="po-line-cost-problem">The unit cost is an amount in cedis of 0 or more, with at most two decimal places.</div>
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
function OrderDetail({ order, start, canManage, onClose }) {
  const inCedis = isCediOrder(order);
  const queryClient = useQueryClient();
  const [step, setStep] = useState(start); // null | 'receive' | 'cancel'
  const [problem, setProblem] = useState(null);
  const lines = asList(order.items);
  const tied = lines.filter((l) => l.productId).length;
  const open = PO_OPEN.includes(order.status);

  const change = useMutation({
    mutationFn: (status) => retailApi.updatePurchaseOrder(order.id, { status }),
    onSuccess: (_, status) => {
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      toast.go(status === 'RECEIVED' ? `${order.poNumber} received` : `${order.poNumber} cancelled`);
      onClose();
    },
    onError: (error) => setProblem(plainMessage(error, 'The purchase order was not updated.')),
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
                  <td data-numeric>{fmtCount(l.quantity)}</td>
                  <td data-numeric>{inCedis && hasFigure(l.unitCostGhs) ? fmtCedi(l.unitCostGhs) : '—'}</td>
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

      {step === 'receive' && (
        <div className="i-banner">
          <CheckCircle2 size={16} strokeWidth={1.75} />
          <div className="i-banner__body">
          <div className="i-banner__title">Receive {order.poNumber}?</div>
          <div>
            {tied > 0
              ? `${tied} of ${lines.length} line${lines.length === 1 ? '' : 's'} ${tied === 1 ? 'is' : 'are'} tied to a product and will add ${tied === 1 ? 'its' : 'their'} quantity to stock.`
              : 'None of its lines is tied to a product, so no stock will change.'}
            {tied > 0 && tied < lines.length && ` The other ${lines.length - tied} will not change any stock.`}
            {' '}A received order cannot be changed.
          </div>
          </div>
        </div>
      )}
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
        {step === 'receive' && (
          <>
            <Button variant="ghost" onClick={() => { setStep(null); setProblem(null); }}>Back</Button>
            <Button variant="primary" icon={CheckCircle2} busy={change.isPending} onClick={() => change.mutate('RECEIVED')}>
              {tied > 0 ? 'Receive and add to stock' : 'Mark received'}
            </Button>
          </>
        )}
        {step === 'cancel' && (
          <>
            <Button variant="ghost" onClick={() => { setStep(null); setProblem(null); }}>Back</Button>
            <Button variant="danger" busy={change.isPending} onClick={() => change.mutate('CANCELLED')}>Cancel this order</Button>
          </>
        )}
        {step === null && <Button variant="ghost" onClick={onClose}>Close</Button>}
      </div>
    </div>
  );
}

export default function RetailPurchaseOrders({ query, suppliers, catalogue, adminView, canManage }) {
  const [making, setMaking] = useState(false);
  const [look, setLook] = useState(null); // { id, start }
  const orders = useMemo(() => asList(query.data?.purchaseOrders), [query.data]);
  const looked = look ? orders.find((o) => o.id === look.id) : null;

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
  } else if (query.isError) {
    body = <Card><QueryFailed query={query} what="the purchase orders" right="retail.view" /></Card>;
  } else if (orders.length === 0) {
    body = <Card><Empty icon={FileText} title="No purchase orders yet" body="Make an order to buy stock from one of your suppliers." /></Card>;
  } else {
    body = (
      <Card style={{ minWidth: 0 }}>
        <div className="i-table-wrap">
          <table className="i-table" data-testid="retail-purchase-orders">
            <thead>
              <tr>
                <th>Order</th><th>Supplier</th><th data-numeric>Lines</th><th data-numeric>Total</th><th>Ordered</th><th>Status</th>
                {canManage && <th data-numeric><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {orders.map((po) => (
                <tr key={po.id}>
                  <td style={{ paddingLeft: 8 }}><Button size="sm" variant="ghost" onClick={() => setLook({ id: po.id, start: null })}><span className="i-code" style={CODE}>{po.poNumber}</span></Button></td>
                  <td style={{ color: 'var(--text)' }}>{po.supplier?.name || '—'}</td>
                  <td data-numeric>{fmtCount(asList(po.items).length)}</td>
                  <td data-numeric><OrderTotal order={po} /></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{dateText(po.createdAt)}</td>
                  <td><StatusTag status={po.status} /></td>
                  {canManage && (
                    <td data-numeric>
                      {PO_OPEN.includes(po.status) && (
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <Button size="sm" icon={CheckCircle2} onClick={() => setLook({ id: po.id, start: 'receive' })} aria-label={`Receive ${po.poNumber}`}>Receive</Button>
                          <Button size="sm" variant="ghost" onClick={() => setLook({ id: po.id, start: 'cancel' })} aria-label={`Cancel ${po.poNumber}`}>Cancel</Button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    );
  }

  return (
    <section className="i-section" aria-label="Purchase orders">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Purchase orders</h2>
          <p className="i-section__lede">
            Orders for stock from your suppliers. Receiving one adds its quantities to stock for the lines tied to a product.
            {orders.length >= 100 && ' The latest 100 are shown.'}
          </p>
        </div>
        {canManage && (
          <Button variant="primary" icon={Plus} disabled={Boolean(cannotMake)} onClick={() => setMaking(true)}>Make purchase order</Button>
        )}
      </div>
      {canManage && cannotMake && <div className="i-failed i-failed--inline" role="status" data-testid="po-cannot-make">{cannotMake}</div>}
      {body}
      <Dialog open={making} onClose={() => setMaking(false)} title="Make purchase order" width={620}>
        {making && <OrderForm suppliers={activeSuppliers} products={products} productsNote={productsNote} onClose={() => setMaking(false)} />}
      </Dialog>
      <Dialog open={!!looked} onClose={() => setLook(null)} title={looked ? `Purchase order ${looked.poNumber}` : 'Purchase order'} width={620}>
        {looked && <OrderDetail key={`${looked.id}-${look.start}`} order={looked} start={look.start} canManage={canManage} onClose={() => setLook(null)} />}
      </Dialog>
    </section>
  );
}
