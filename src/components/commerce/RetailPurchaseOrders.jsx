/**
 * The Purchase orders tab: orders for stock, what they cost (USDC) and whether
 * they have arrived. Seeing them needs retail.view; making, receiving and
 * cancelling them needs retail.manage.
 *
 * The server adds a received order's quantities to stock only for a line that
 * is tied to a product (`productId`). So the form lets a line be tied to one of
 * the business's products, and receiving says plainly how many lines will and
 * will not change stock.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText, Plus, X } from 'lucide-react';

import { retailApi } from '@/lib/marketplaceApi';
import { Button, Card, Dialog, Empty, Input, Select, Skel, Tag, Textarea } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { fmtCount, fmtDollar } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import {
  amountNumber, asList, dateText, plainMessage, PO_OPEN, PO_STATUS, statusOf, wholeNumber,
} from './retailModel';

const BLANK_LINE = { productId: '', name: '', sku: '', quantity: '1', unitCost: '' };
const small = { font: '400 12px/1.4 var(--font)', color: 'var(--text-3)' };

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
      unitCost: product.costPrice === null || product.costPrice === undefined ? lines[i].unitCost : String(product.costPrice),
    });
  };

  // A line with nothing typed in it is not a line.
  const used = lines.filter((l) => l.productId || l.name.trim() || l.unitCost.trim());
  const checked = used.map((l) => {
    const quantity = wholeNumber(l.quantity);
    const unitCost = amountNumber(l.unitCost);
    const ok = l.name.trim() && quantity !== null && quantity >= 1 && unitCost !== null && unitCost >= 0;
    return { l, quantity, unitCost, ok: Boolean(ok) };
  });
  const lineMoney = (line) => {
    const c = checked.find((x) => x.l === line);
    return c?.ok ? fmtDollar(c.quantity * c.unitCost) : '—';
  };
  const total = checked.reduce((sum, c) => (c.ok ? sum + c.quantity * c.unitCost : sum), 0);
  const ready = supplierId && checked.length > 0 && checked.every((c) => c.ok);

  const submit = (event) => {
    event.preventDefault();
    if (!ready) return;
    setProblem(null);
    create.mutate({
      supplierId,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(expectedDate ? { expectedDate } : {}),
      items: checked.map(({ l, quantity, unitCost }) => ({
        ...(l.productId ? { productId: l.productId } : {}),
        productName: l.name.trim(), ...(l.sku.trim() ? { sku: l.sku.trim() } : {}), quantity, unitCost,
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
          <span className="i-label">What you are ordering (cost in USDC)</span>
          <Button type="button" size="xs" variant="outline" icon={Plus} onClick={() => setLines((all) => [...all, { ...BLANK_LINE }])}>Add a line</Button>
        </div>
        {productsNote && <div style={small}>{productsNote}</div>}
        {lines.map((line, i) => {
          const tied = Boolean(line.productId);
          return (
            <div key={i} data-testid="po-line" style={{ display: 'grid', gap: 8, padding: 10, borderRadius: 'var(--r3)', background: 'var(--surface-sunk)' }}>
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
                <Input aria-label={`Unit cost for line ${i + 1}`} placeholder="Unit cost" inputMode="decimal" value={line.unitCost} onChange={(e) => touch(i, { unitCost: e.target.value })} />
                <span className="i-num" style={{ minWidth: 76, textAlign: 'right', color: 'var(--text-2)' }}>{lineMoney(line)}</span>
                <Button type="button" size="xs" variant="ghost" iconOnly icon={X} aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((_, at) => at !== i))} />
              </div>
              {!tied && line.name.trim() && <div style={small}>Not tied to a product: receiving this line will not change any stock.</div>}
            </div>
          );
        })}
        <div style={{ display: 'flex', justifyContent: 'flex-end', font: '620 13px/1.4 var(--font)', color: 'var(--text)' }}>
          Total {fmtDollar(total)}
        </div>
      </div>

      <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={2} placeholder="Delivery instructions" />
      {problem && <div className="i-failed i-failed--inline" role="alert" data-testid="po-error">{problem}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" busy={create.isPending} disabled={!ready}>Make purchase order</Button>
      </div>
    </form>
  );
}

// ── Look at one order; receive or cancel it ──────────────────────────────────
function OrderDetail({ order, start, canManage, onClose }) {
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
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
        <div><div style={small}>Supplier</div><div style={{ color: 'var(--text)', fontWeight: 560 }}>{order.supplier?.name || '—'}</div></div>
        <div><div style={small}>Status</div><StatusTag status={order.status} /></div>
        <div><div style={small}>Ordered</div><div>{dateText(order.createdAt, { time: true })}</div></div>
        {order.expectedDate && <div><div style={small}>Expected</div><div>{dateText(order.expectedDate)}</div></div>}
        {order.receivedDate && <div><div style={small}>Received</div><div>{dateText(order.receivedDate, { time: true })}</div></div>}
      </div>
      {order.notes && <div style={{ padding: 10, borderRadius: 'var(--r3)', background: 'var(--surface-sunk)', font: '400 12.5px/1.5 var(--font)', color: 'var(--text-2)' }}>{order.notes}</div>}

      <Card flush>
        <div style={{ overflowX: 'auto' }}>
          <table className="i-table">
            <thead>
              <tr><th>Product</th><th>SKU</th><th data-numeric>Qty</th><th data-numeric>Unit cost</th><th data-numeric>Line total</th></tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td style={{ color: 'var(--text)' }}>{l.productName}{!l.productId && <div style={small}>Not tied to a product</div>}</td>
                  <td style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{l.sku || '—'}</td>
                  <td data-numeric>{fmtCount(l.quantity)}</td>
                  <td data-numeric>{fmtDollar(l.unitCost)}</td>
                  <td data-numeric>{fmtDollar(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} style={{ textAlign: 'right', padding: '10px', color: 'var(--text-3)' }}>Total</td>
                <td data-numeric style={{ padding: '10px', fontWeight: 620 }}>{fmtDollar(order.totalCost)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {step === 'receive' && (
        <div style={{ display: 'grid', gap: 8, padding: 12, borderRadius: 'var(--r3)', border: '1px solid var(--line-firm)' }}>
          <div style={{ font: '620 13px/1.4 var(--font)', color: 'var(--text)' }}>Receive {order.poNumber}?</div>
          <div style={{ font: '400 12.5px/1.5 var(--font)', color: 'var(--text-2)' }}>
            {tied > 0
              ? `${tied} of ${lines.length} line${lines.length === 1 ? '' : 's'} ${tied === 1 ? 'is' : 'are'} tied to a product and will add ${tied === 1 ? 'its' : 'their'} quantity to stock.`
              : 'None of its lines is tied to a product, so no stock will change.'}
            {tied > 0 && tied < lines.length && ` The other ${lines.length - tied} will not change any stock.`}
            {' '}A received order cannot be changed.
          </div>
        </div>
      )}
      {step === 'cancel' && (
        <div style={{ display: 'grid', gap: 8, padding: 12, borderRadius: 'var(--r3)', border: '1px solid var(--line-firm)' }}>
          <div style={{ font: '620 13px/1.4 var(--font)', color: 'var(--text)' }}>Cancel {order.poNumber}?</div>
          <div style={{ font: '400 12.5px/1.5 var(--font)', color: 'var(--text-2)' }}>A cancelled order cannot be reopened, and no stock changes.</div>
        </div>
      )}
      {problem && <div className="i-failed i-failed--inline" role="alert" data-testid="po-error">{problem}</div>}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {canManage && open && step === null && (
          <>
            <Button variant="outline" icon={X} onClick={() => setStep('cancel')}>Cancel order</Button>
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
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 14 }}><Skel h={14} /><Skel h={34} /><Skel h={34} /></div></Card>;
  } else if (query.isError) {
    body = <Card><QueryFailed query={query} what="the purchase orders" right="retail.view" /></Card>;
  } else if (orders.length === 0) {
    body = <Card><Empty icon={FileText} title="No purchase orders yet" body="Make an order to buy stock from one of your suppliers." /></Card>;
  } else {
    body = (
      <Card flush>
        <div style={{ overflowX: 'auto' }}>
          <table className="i-table" data-testid="retail-purchase-orders">
            <thead>
              <tr>
                <th>Order</th><th>Supplier</th><th data-numeric>Lines</th><th data-numeric>Total (USDC)</th><th>Ordered</th><th>Status</th>
                {canManage && <th data-numeric><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {orders.map((po) => (
                <tr key={po.id}>
                  <td><Button size="xs" variant="ghost" onClick={() => setLook({ id: po.id, start: null })}>{po.poNumber}</Button></td>
                  <td style={{ color: 'var(--text)' }}>{po.supplier?.name || '—'}</td>
                  <td data-numeric>{fmtCount(asList(po.items).length)}</td>
                  <td data-numeric>{fmtDollar(po.totalCost)}</td>
                  <td>{dateText(po.createdAt)}</td>
                  <td><StatusTag status={po.status} /></td>
                  {canManage && (
                    <td data-numeric>
                      {PO_OPEN.includes(po.status) && (
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <Button size="xs" variant="outline" icon={CheckCircle2} onClick={() => setLook({ id: po.id, start: 'receive' })} aria-label={`Receive ${po.poNumber}`}>Receive</Button>
                          <Button size="xs" variant="ghost" onClick={() => setLook({ id: po.id, start: 'cancel' })} aria-label={`Cancel ${po.poNumber}`}>Cancel</Button>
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
          <Button variant="primary" size="sm" icon={Plus} disabled={Boolean(cannotMake)} onClick={() => setMaking(true)}>Make purchase order</Button>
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
