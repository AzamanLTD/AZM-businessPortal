/**
 * One order: what was ordered and by whom, what it is worth, how it was paid, what
 * has happened to it, and the two things the business can do with it.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business/orders/:id  { success, order }: the order is NESTED under `order`. 404 when
 *     there is no such order; 403 'Not authorized to view this order.' unless the caller acts for the
 *     order's business with orders.view or orders.manage (or bought it).
 *   - the order's times are createdAt, deliveredAt, completedAt, cancelledAt; it was paid when its
 *     escrow was funded (`escrow.fundedAt`). Nothing records when a dispute or refund happened.
 *   - PATCH /api/business/orders/:id/delivered { deliveryNotes } (orders.manage): only a PAID order,
 *     and an escrow-backed one only while its payment is held (else 409 ORDER_NOT_PAID). It is the
 *     ONLY way notes are written, so "saving notes" and "marking delivered" are one action.
 *   - POST /api/business-os/orders/:id/refund { reason } (orders.refund) raises a DISPUTE on the
 *     escrow: { success, escrow, orderRef }. No money moves until Azaman rules on it.
 */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CornerUpLeft, Edit3, SearchX, Truck } from 'lucide-react';

import { orders as ordersApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { formatDateTime, relativeTime } from '@/lib/utils';
import { fmtDollar, moneyIn, orderMoney, showMoney, toNumber } from '@/lib/commerceMoney';
import {
  ORDER_READ, ORDER_REFUND, ORDER_WORK, buyerOf, canHandOver, canRefund, escrowOf, paidOutAt, paymentMethodOf, statusOf,
  timelineOf, useOrderRights,
} from '@/lib/ordersModel';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, PageHead, Skel, Tag, Textarea,
} from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';

const NOTES_PLACEHOLDER = 'Enter courier, tracking link, dispatch timestamps, etc.';
const small = { font: '400 var(--t-xs)/1.45 var(--font)', color: 'var(--text-3)' };
const body = { margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' };
const when = (at) => (at ? `${formatDateTime(at)} (${relativeTime(at)})` : null);
const yesNo = (v) => (v === true ? 'Yes' : v === false ? 'Not yet' : '—');

/** A list of facts: what it is, and what the server says. */
function Facts({ rows }) {
  const shown = rows.filter(Boolean);
  return (
    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(110px, auto) 1fr', gap: '8px 16px' }}>
      {shown.map(([term, value]) => (
        <div key={term} style={{ display: 'contents' }}>
          <dt style={{ ...small, paddingTop: 1 }}>{term}</dt>
          <dd style={{ margin: 0, font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--text)', minWidth: 0, overflowWrap: 'anywhere' }}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What has happened to the order, with only the times the server holds. */
function Timeline({ order }) {
  const steps = timelineOf(order);
  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0 }} data-testid="order-timeline">
      {steps.map((s, i) => (
        <li key={s.key} style={{ position: 'relative', display: 'grid', gridTemplateColumns: '18px 1fr', gap: 10, paddingBottom: i < steps.length - 1 ? 16 : 0 }}>
          {i < steps.length - 1 && (
            <span aria-hidden style={{ position: 'absolute', left: 5, top: 16, bottom: 0, width: 2, borderRadius: 1, background: steps[i + 1].reached ? 'var(--accent-edge)' : 'var(--line)' }} />
          )}
          <span
            aria-hidden
            style={{
              width: 12, height: 12, marginTop: 3, borderRadius: '50%', boxSizing: 'border-box',
              border: `2px solid ${s.reached ? 'var(--accent-ink)' : 'var(--line-firm)'}`,
              background: s.current ? 'var(--accent)' : s.reached ? 'var(--accent-soft)' : 'var(--surface)',
            }}
          />
          <div style={{ minWidth: 0 }}>
            <div style={{ font: '600 var(--t-sm)/1.35 var(--font)', color: s.reached ? 'var(--text)' : 'var(--text-3)' }}>{s.label}</div>
            <div style={small}>{s.reached ? (when(s.at) || 'Time not recorded') : 'Not yet'}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

const backToOrders = (
  <Link to="/orders" style={{ textDecoration: 'none' }}>
    <Button variant="ghost" size="sm" icon={ArrowLeft}>All orders</Button>
  </Link>
);

export default function OrderDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { isAdminView } = useAuth();
  const { ready, can } = useOrderRights();
  const mayRead = can(ORDER_READ);
  const mayManage = can(ORDER_WORK);
  const mayRefund = can(ORDER_REFUND);

  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [reason, setReason] = useState('');

  const orderQ = useQuery({
    queryKey: ['order', id],
    queryFn: async () => {
      const answer = await ordersApi.get(id);
      if (!answer || !answer.order || typeof answer.order !== 'object') {
        throw new Error('The server answered with something this page does not know as an order.');
      }
      return answer.order;
    },
    enabled: !isAdminView && ready && mayRead && Boolean(id),
  });
  const order = orderQ.data || null;

  // The notes on the record; they can only be written by marking the order delivered.
  useEffect(() => { setNotes(order?.deliveryNotes || ''); }, [order?.deliveryNotes]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['order', id] });
    qc.invalidateQueries({ queryKey: ['orders'] });
    qc.invalidateQueries({ queryKey: ['orders-stats'] });
  };

  const markDelivered = useMutation({
    mutationFn: (deliveryNotes) => ordersApi.markDelivered(id, deliveryNotes),
    onSuccess: () => {
      toast.go('Marked delivered', { description: 'The customer has been told it was handed over.' });
      setEditing(false);
      refresh();
    },
    onError: (err) => toast.stop(err.message || 'The order was not marked delivered'),
  });

  const refund = useMutation({
    mutationFn: (why) => bookingOpsApi.refundOrder(id, why),
    onSuccess: () => {
      toast.go('Dispute raised', { description: 'The payment stays held while Azaman reviews it. Nothing goes back to the customer until it is ruled on.' });
      setRefundOpen(false);
      setReason('');
      refresh();
    },
    onError: (err) => toast.stop(err.message || 'The refund was not started'),
  });

  // ── Everything but the order ───────────────────────────────────────────────
  const shell = (content, title = 'Order') => (
    <div>
      <PageHead title={title} lede="One order: what was bought, how it was paid, and what has happened to it." actions={backToOrders} />
      {content}
    </div>
  );

  // Admin view: the order route finds the business from the person asking, and refuses an admin.
  if (isAdminView) return shell(<OwnerOnlyRefusal label="This order record" testId="order-detail-owner-only" />);
  if (!ready) return shell(<Skel h={320} />);
  if (!mayRead) return shell(<QueryFailed error={{ statusCode: 403 }} what="this order" right={ORDER_READ} testId="order-no-right" />);
  if (orderQ.isLoading) return shell(<Skel h={320} />);
  if (orderQ.isError) {
    const code = orderQ.error?.statusCode;
    if (code === 404) {
      return shell(
        <Empty
          icon={SearchX}
          title="Order not found"
          body="There is no order at this address. It may have been typed wrongly."
          action={backToOrders}
        />,
      );
    }
    if (code === 403) {
      return shell(
        <Failed
          testId="order-refused"
          title="You are not allowed to see this order."
          body={`The server said: "${orderQ.error.message}" It belongs to another business, or your account no longer holds orders.view or orders.manage.`}
        />,
      );
    }
    return shell(<QueryFailed query={orderQ} what="this order" right={ORDER_READ} testId="order-failed" />);
  }
  if (!order) return shell(<Skel h={320} />);

  // ── The order ─────────────────────────────────────────────────────────────
  const status = statusOf(order.status);
  const money = orderMoney(order);
  const escrow = order.escrow || null;
  const held = escrow ? escrowOf(escrow.status) : null;
  const method = paymentMethodOf(order);
  const product = order.product?.name || null;
  const handOver = mayManage && canHandOver(order);
  const notesEditable = mayManage && order.status === 'PAID';
  const releaseAt = paidOutAt(order);
  const pending = markDelivered.isPending;
  const cash = (field) => (toNumber(order[field]) === null ? null : showMoney(moneyIn(money?.currency || 'USDC', order[field])));
  // The order's lines (services/businessOrderService.js ORDER_INCLUDE `items`), in the
  // order's own currency. A single-product order has none and is shown by its product.
  const lines = Array.isArray(order.items) ? order.items : [];
  const lineCurrency = money?.currency || (order.currency === 'GHS' ? 'GHS' : 'USDC');
  const lineMoney = (value) => showMoney(moneyIn(lineCurrency, value));

  return (
    <div>
      <PageHead
        title={order.orderRef || `Order ${String(order.id).slice(0, 8)}`}
        lede={`${product || order.title || 'An order'} for ${buyerOf(order) || 'a customer'}, placed ${formatDateTime(order.createdAt)}.`}
        actions={(
          <>
            {backToOrders}
            {handOver && (
              <Button variant="primary" icon={Truck} disabled={pending} onClick={() => markDelivered.mutate(notes)}>
                {pending ? 'Marking delivered…' : 'Mark as delivered'}
              </Button>
            )}
          </>
        )}
      />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        {/* The order, what happened, the hand-over */}
        <div style={{ flex: '2 1 420px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Card data-testid="order-summary">
            <CardHead>
              <span>The order</span>
              <Tag tone={status.tone}>{status.label}</Tag>
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 16 }}>
              <div>
                <div className="i-eyebrow">Total</div>
                <div className="i-num" data-testid="order-total" style={{ font: '640 26px/1.15 var(--mono)', color: 'var(--text)', letterSpacing: '-0.03em' }}>
                  {showMoney(money)}
                </div>
                <div style={small}>{money ? (money.currency === 'GHS' ? 'Charged in cedis' : 'Charged in USDC') : 'The order carries no amount'}</div>
              </div>
              <Facts rows={[
                ['Customer', (
                  <span>
                    {buyerOf(order) || '—'}
                    {order.customer?.azamanId && <span style={{ ...small, marginLeft: 8 }} className="i-num">{order.customer.azamanId}</span>}
                  </span>
                )],
                ['Product', product || 'No product linked'],
                order.title && order.title !== product && ['Ordered as', order.title],
                order.description && ['Description', order.description],
                ['Paid with', method || 'Not recorded'],
                cash('cashReceived') && ['Cash received', cash('cashReceived')],
                cash('cashChange') && ['Change given', cash('cashChange')],
                order.ticket && ['Ticket', order.ticket.name || order.ticket.id],
                order.customerNotes && ['Customer\'s note', order.customerNotes],
              ]} />
            </CardBody>
          </Card>

          {lines.length > 0 && (
            <Card data-testid="order-lines" flush>
              <CardHead><span>What was ordered</span><span style={small}>{lines.length} line{lines.length === 1 ? '' : 's'}</span></CardHead>
              <table className="i-table" aria-label="The order's lines">
                <thead>
                  <tr><th>Item</th><th data-numeric>Each</th><th data-numeric>Line</th></tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.id || `${line.productId}-${line.name}`} data-testid="order-line">
                      <td>
                        <div>{toNumber(line.quantity) ?? '—'}× {line.name || 'An item'}</div>
                        {line.notes && <div style={small}>{line.notes}</div>}
                      </td>
                      <td data-numeric className="i-num">{lineMoney(line.unitPrice)}</td>
                      <td data-numeric className="i-num">{lineMoney(line.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <Card>
            <CardHead><span>What has happened</span></CardHead>
            <CardBody><Timeline order={order} /></CardBody>
          </Card>

          <Card data-testid="order-handover">
            <CardHead>
              <span>Hand-over notes</span>
              {!notesEditable ? (
                // Notes are written only by the PAID -> DELIVERED step; after it they are a record.
                <span style={small}>
                  {order.status === 'PAID' ? 'Marking it delivered needs orders.manage.' : 'Notes are recorded when the order is marked delivered'}
                </span>
              ) : !editing ? (
                <Button variant="ghost" size="xs" icon={Edit3} onClick={() => setEditing(true)}>Edit</Button>
              ) : (
                <span style={{ display: 'inline-flex', gap: 6 }}>
                  <Button variant="ghost" size="xs" onClick={() => { setEditing(false); setNotes(order.deliveryNotes || ''); }}>Cancel</Button>
                  <Button variant="primary" size="xs" disabled={pending} onClick={() => markDelivered.mutate(notes)}>Save & Mark Delivered</Button>
                </span>
              )}
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 10 }}>
              <Textarea
                aria-label="Hand-over notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={NOTES_PLACEHOLDER}
                disabled={!notesEditable || !editing}
                maxLength={500}
              />
              {notesEditable && (
                <p style={small}>Notes cannot be saved on their own: saving them marks the order delivered and tells the customer.</p>
              )}
              {releaseAt && (
                <p style={body} data-testid="order-release">
                  Waiting for the customer to confirm. Unless they confirm or report a problem first, the payment is released to the store on {formatDateTime(releaseAt)}.
                </p>
              )}
            </CardBody>
          </Card>
        </div>

        {/* The payment, and the record */}
        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Card data-testid="order-payment">
            <CardHead>
              <span>Payment</span>
              {held && <Tag tone={held.tone}>{held.label}</Tag>}
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 12 }}>
              {escrow ? (
                <>
                  <p style={body}>{held.says}</p>
                  <Facts rows={[
                    ['Held in escrow', <span className="i-num">{fmtDollar(escrow.amountUsdc)} USDC</span>],
                    toNumber(escrow.feeUsdc) !== null && ['Azaman fee', <span className="i-num">{fmtDollar(escrow.feeUsdc)}</span>],
                    ['Paid', when(escrow.fundedAt) || 'Not yet'],
                    escrow.settledAt && ['Paid out', when(escrow.settledAt)],
                    ['Store handed over', yesNo(escrow.payeeSatisfied)],
                    ['Customer confirmed', yesNo(escrow.payerSatisfied)],
                  ]} />
                  {money?.currency === 'GHS' && <p style={small}>The order is priced in cedis; the escrow holds USDC.</p>}
                </>
              ) : (
                <p style={body}>
                  {order.status === 'AWAITING_PAYMENT'
                    ? 'Not paid yet. No escrow is attached to this order.'
                    : order.paymentMethod === 'CASH'
                      ? 'Paid in cash, so Azaman holds nothing for it.'
                      : 'No escrow is attached to this order.'}
                </p>
              )}
              {mayRefund && canRefund(order) && (
                <Button variant="danger" icon={CornerUpLeft} onClick={() => setRefundOpen(true)}>Refund</Button>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHead><span>Record</span></CardHead>
            <CardBody>
              <Facts rows={[
                ['Order id', <span className="i-num" style={{ fontSize: 12 }}>{order.id}</span>],
                ['Placed', formatDateTime(order.createdAt)],
                ['Last changed', formatDateTime(order.updatedAt)],
              ]} />
            </CardBody>
          </Card>
        </div>
      </div>

      <Dialog open={refundOpen} onClose={() => setRefundOpen(false)} title="Refund this order" width={480}>
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={body}>
            A refund starts as a dispute on this order's escrow. The {escrow ? `${fmtDollar(escrow.amountUsdc)} USDC` : 'payment'} stays
            held while Azaman reviews it, and goes back to the customer only if Azaman rules for them.
          </p>
          <Textarea
            label="Why are you refunding it?"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="For example: out of stock, the customer asked, it arrived damaged"
            hint="It is recorded with the dispute."
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" size="sm" onClick={() => setRefundOpen(false)}>Keep the order</Button>
            <Button variant="danger" size="sm" disabled={refund.isPending || !reason.trim()} onClick={() => refund.mutate(reason.trim())}>
              {refund.isPending ? 'Raising the dispute…' : 'Raise the dispute'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
