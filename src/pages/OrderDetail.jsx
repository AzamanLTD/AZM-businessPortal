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
 *
 * While the page is open the order is asked for again every 30 s until it is final (completed,
 * refunded or cancelled). The asking pauses while the tab is hidden and catches up when it comes
 * back. When an ask fails the last answer stays on screen, marked as out of date with its time.
 */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronLeft, CornerUpLeft, Edit3, RefreshCw, SearchX, Truck } from '@/components/icons';

import { orders as ordersApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { formatDateTime, relativeTime } from '@/lib/utils';
import { fmtCedi, fmtUsdcAsCedi, moneyIn, orderMoney, showMoney, toNumber } from '@/lib/commerceMoney';
import { useCediRate } from '@/lib/CediRate';
import { useMoneyActions } from '@/lib/moneyActions';
import { RATE_UNAVAILABLE } from '@/lib/cedi';
import {
  ORDER_READ, ORDER_REFUND, ORDER_WORK, buyerOf, canHandOver, canRefund, canUndoSale, escrowOf, freshnessOf, orderRefreshInterval,
  paidOutAt, paymentMethodOf, statusOf, timelineOf, useOrderRights,
} from '@/lib/ordersModel';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, PageHead, Skel, Tag, Textarea,
} from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';
import { UndoSaleDialog } from '@/components/shop/OrderTrouble';
import { PaymentLine } from '@/components/payments/PaymentLink';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';

const NOTES_PLACEHOLDER = 'Enter courier, tracking link, dispatch timestamps, etc.';
const when = (at) => (at ? `${formatDateTime(at)} (${relativeTime(at)})` : null);
const yesNo = (v) => (v === true ? 'Yes' : v === false ? 'Not yet' : '—');
// Codes and ids: the monospace face, in the second ink.
const CODE = { color: 'var(--text-2)' };

/** A list of facts: what it is, and what the server says. */
function Facts({ rows }) {
  const shown = rows.filter(Boolean);
  return (
    <dl className="i-kv">
      {shown.map(([term, value]) => (
        <div key={term} style={{ display: 'contents' }}>
          <dt>{term}</dt>
          <dd>{value}</dd>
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
        <li key={s.key} style={{ position: 'relative', display: 'grid', gridTemplateColumns: '24px 1fr', gap: 12, paddingBottom: i < steps.length - 1 ? 18 : 0 }}>
          {i < steps.length - 1 && (
            <span aria-hidden style={{ position: 'absolute', left: 11, top: 26, bottom: 0, width: 2, borderRadius: 1, background: steps[i + 1].reached ? 'var(--accent)' : 'var(--line)' }} />
          )}
          <span
            aria-hidden
            style={{
              width: 24, height: 24, borderRadius: 8, boxSizing: 'border-box', display: 'grid', placeItems: 'center',
              font: '600 12px/1 var(--font)',
              border: `1.5px solid ${s.reached ? 'var(--accent)' : 'var(--line-firm)'}`,
              color: s.reached ? 'var(--accent-text)' : 'var(--text-3)',
              background: s.reached ? 'var(--accent)' : 'var(--surface)',
            }}
          >
            {s.reached ? <Check size={14} strokeWidth={2.5} /> : i + 1}
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ font: '500 14px/1.4 var(--font)', color: s.reached ? 'var(--text)' : 'var(--text-3)' }}>{s.label}</div>
            <div className="i-small">{s.reached ? (when(s.at) || 'Time not recorded') : 'Not yet'}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * How current the order on screen is. Out of date is said plainly, with the time
 * of the answer shown; a live order says when it was last checked.
 */
function Freshness({ fresh, checking, onRetry }) {
  const at = fresh.at ? formatDateTime(fresh.at) : null;
  if (fresh.state === 'stale') {
    return (
      <div className="i-banner i-banner--hold" role="alert" data-testid="order-stale" style={{ marginBottom: 16 }}>
        <AlertTriangle size={16} strokeWidth={1.75} aria-hidden />
        <div className="i-banner__body">
          {`This order could not be refreshed, so it may be out of date. What is shown is Azaman's answer from ${at || 'an earlier check'}.`}
        </div>
        <Button variant="ghost" size="sm" icon={RefreshCw} disabled={checking} onClick={onRetry}>
          {checking ? 'Checking…' : 'Try again'}
        </Button>
      </div>
    );
  }
  return (
    <p className="i-small" data-testid="order-freshness" style={{ margin: '0 0 16px' }}>
      {fresh.state === 'final'
        ? `This order is final, so it is no longer refreshed.${at ? ` Last checked ${at}.` : ''}`
        : `Refreshed every 30 seconds while this page is open.${at ? ` Last checked ${at}.` : ''}`}
    </p>
  );
}

const backToOrders = (
  <Link to="/orders" className="i-btn i-btn--ghost i-btn--sm" style={{ textDecoration: 'none' }}>
    <ChevronLeft size={16} strokeWidth={1.75} />
    All orders
  </Link>
);

export default function OrderDetail() {
  const { id } = useParams();
  const { isAdminView, user, bizProfile } = useAuth();
  // Navigating between two orders reuses the route. Keep drafts, dialogs and
  // late mutation results with the one member, business and order they describe.
  const scope = JSON.stringify([user?.id, bizProfile?.id, isAdminView, id]);
  return <OrderVisit key={scope} scope={scope} id={id} isAdminView={isAdminView} />;
}

function OrderVisit({ scope, id, isAdminView }) {
  const { rate } = useCediRate();
  const qc = useQueryClient();
  const { ready, can } = useOrderRights();
  const mayRead = can(ORDER_READ);
  const mayManage = can(ORDER_WORK);
  // The right, and a server that takes refunds now.
  const { orderRefund } = useMoneyActions();
  const mayRefund = can(ORDER_REFUND) && orderRefund === true;
  const [undoing, setUndoing] = useState(false);

  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [reason, setReason] = useState('');

  const orderQ = useQuery({
    queryKey: ['order', id, scope],
    queryFn: async () => {
      const answer = await ordersApi.get(id);
      if (answer?.success !== true || String(answer.order?.id ?? '') !== id || !answer.order?.status) {
        throw new Error('Azaman answered with something this page does not know as an order.');
      }
      return answer.order;
    },
    enabled: !isAdminView && ready && mayRead && Boolean(id),
    // Every 30 s until the order is final; not while the tab is hidden (it
    // catches up on return through refetchOnWindowFocus).
    refetchInterval: (query) => orderRefreshInterval(query.state.data),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const order = orderQ.data || null;

  // The notes on the record; they can only be written by marking the order delivered.
  useEffect(() => { setNotes(order?.deliveryNotes || ''); }, [order?.deliveryNotes]);

  const refresh = () => {
    const checked = qc.invalidateQueries({ queryKey: ['order', id, scope] });
    qc.invalidateQueries({ queryKey: ['orders'] });
    qc.invalidateQueries({ queryKey: ['orders-stats'] });
    return checked;
  };

  const markDelivered = useMutation({
    mutationFn: async (deliveryNotes) => {
      const answer = await ordersApi.markDelivered(id, deliveryNotes);
      if (answer?.success !== true || String(answer.order?.id) !== id ||
          !['DELIVERED', 'COMPLETED'].includes(answer.order?.status)) {
        throw new Error('Handover was not confirmed. Check the order before trying again.');
      }
      return answer.order;
    },
    onSuccess: () => {
      toast.go('Marked delivered', { description: 'The customer has been told it was handed over.' });
      setEditing(false);
    },
    onError: (err) => toast.stop(err.message || 'Check the order before trying again.'),
    onSettled: refresh,
  });

  const refund = useMutation({
    mutationFn: async (why) => {
      const answer = await bookingOpsApi.refundOrder(id, why);
      if (answer?.success !== true || !order.orderRef || answer.orderRef !== order.orderRef ||
          !order.escrow?.id || answer.escrow?.id !== order.escrow.id || answer.escrow.status !== 'DISPUTED') {
        throw new Error('Dispute was not confirmed. Check this payment before trying again.');
      }
    },
    onSuccess: () => {
      toast.go('Dispute raised', { description: 'The payment stays held while Azaman reviews it. Nothing goes back to the customer until it is ruled on.' });
      setRefundOpen(false);
      setReason('');
    },
    onError: (err) => toast.stop(err.message || 'Check this payment before trying again.'),
    onSettled: refresh,
  });

  // ── Everything but the order ───────────────────────────────────────────────
  const shell = (content, title = 'Order') => (
    <div>
      <PageHead title={title} lede="One order: what was bought, how it was paid, and what has happened to it." actions={backToOrders} />
      {content}
    </div>
  );
  const waiting = <Skel h={320} style={{ borderRadius: 'var(--r5)' }} />;

  // Admin view: the order route finds the business from the person asking, and refuses an admin.
  if (isAdminView) return shell(<OwnerOnlyRefusal label="This order record" testId="order-detail-owner-only" />);
  if (!ready) return shell(waiting);
  if (!mayRead) return shell(<Card><QueryFailed error={{ statusCode: 403 }} what="this order" right={ORDER_READ} testId="order-no-right" /></Card>);
  if (orderQ.isLoading) return shell(waiting);
  const errorCode = orderQ.isError ? orderQ.error?.statusCode : null;
  // A failed refresh keeps the last answer on screen (marked out of date below),
  // unless the server now says the order is gone or no longer this person's to see.
  if (orderQ.isError && (!order || [401, 403, 404, 410].includes(errorCode))) {
    const code = errorCode;
    if (code === 404) {
      return shell(
        <Card>
          <Empty
            icon={SearchX}
            title="Order not found"
            body="There is no order at this address. It may have been typed wrongly."
            action={backToOrders}
          />
        </Card>,
      );
    }
    if (code === 403) {
      return shell(
        <Card>
          <Failed
            testId="order-refused"
            title="You are not allowed to see this order."
            body={`Azaman said: "${orderQ.error.message}" It belongs to another business, or your account no longer holds orders.view or orders.manage.`}
          />
        </Card>,
      );
    }
    return shell(<Card><QueryFailed query={orderQ} what="this order" right={ORDER_READ} testId="order-failed" /></Card>);
  }
  if (!order) return shell(waiting);

  // ── The order ─────────────────────────────────────────────────────────────
  const status = statusOf(order.status);
  const money = orderMoney(order);
  const escrow = order.escrow || null;
  const held = escrow ? escrowOf(escrow.status) : null;
  const method = paymentMethodOf(order);
  const product = order.product?.name || null;
  const handOver = mayManage && canHandOver(order);
  const notesEditable = handOver;
  const releaseAt = paidOutAt(order);
  const checking = orderQ.isError || orderQ.fetchStatus !== 'idle';
  const pending = markDelivered.isPending || refund.isPending || checking;
  const cash = (field) => (toNumber(order[field]) === null ? null : showMoney(moneyIn(money?.currency || 'USDC', order[field]), rate));
  // The order's lines (services/businessOrderService.js ORDER_INCLUDE `items`), in the
  // order's own currency. A single-product order has none and is shown by its product.
  const lines = Array.isArray(order.items) ? order.items : [];
  const lineCurrency = money?.currency || (order.currency === 'GHS' ? 'GHS' : 'USDC');
  const lineMoney = (value) => showMoney(moneyIn(lineCurrency, value), rate);
  // What escrow holds, in cedis: a cedi order's own amount, else the escrow's
  // dollar figure converted at the server rate (≈). The fee is converted too.
  const heldText = escrow
    ? (money?.currency === 'GHS' ? fmtCedi(money.amount) : fmtUsdcAsCedi(escrow.amountUsdc, rate))
    : null;
  const feeText = escrow && toNumber(escrow.feeUsdc) !== null ? fmtUsdcAsCedi(escrow.feeUsdc, rate) : null;
  const totalText = showMoney(money, rate);
  const needsRate = rate === null && money && money.currency !== 'GHS';
  const fresh = freshnessOf(orderQ);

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
                {markDelivered.isPending ? 'Marking delivered…' : 'Mark as delivered'}
              </Button>
            )}
          </>
        )}
      />

      <Freshness fresh={fresh} checking={orderQ.isFetching} onRetry={() => orderQ.refetch()} />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        {/* The order, what happened, the hand-over */}
        <div style={{ flex: '2 1 420px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Card data-testid="order-summary">
            <CardHead>
              <span>The order</span>
              <Tag tone={status.tone} mark={status.mark}>{status.label}</Tag>
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 20 }}>
              <div style={{ display: 'grid', gap: 4 }}>
                <div className="i-caption">Total</div>
                <div className="i-num" data-testid="order-total" style={{ font: '600 30px/1.15 var(--font)', color: 'var(--text)', letterSpacing: '-0.02em' }}>
                  {totalText}
                </div>
                <div className="i-small">
                  {!money ? 'The order carries no amount'
                    : money.currency === 'GHS' ? 'Charged in cedis'
                      : needsRate ? `${RATE_UNAVAILABLE}: the value in cedis is shown once the rate is back.`
                        : 'Approximate value in cedis, at the current rate.'}
                </div>
              </div>
              <Facts rows={[
                ['Customer', (
                  <span>
                    {buyerOf(order) || '—'}
                    {order.customer?.azamanId && <span className="i-code" style={{ ...CODE, marginLeft: 8, fontWeight: 400 }}>{order.customer.azamanId}</span>}
                  </span>
                )],
                ['Product', product || 'No product linked'],
                order.title && order.title !== product && ['Ordered as', order.title],
                order.description && ['Description', order.description],
                ['Paid with', method || 'Not recorded'],
                cash('cashReceived') && ['Cash received', <span className="i-num">{cash('cashReceived')}</span>],
                cash('cashChange') && ['Change given', <span className="i-num">{cash('cashChange')}</span>],
                order.ticket && ['Ticket', order.ticket.name || order.ticket.id],
                order.customerNotes && ['Customer\'s note', order.customerNotes],
                order.cancelNote && ['Why it was cancelled', order.cancelNote],
              ]} />
            </CardBody>
          </Card>

          {lines.length > 0 && (
            <Card data-testid="order-lines">
              <CardHead>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>What was ordered <span className="i-count">{lines.length}</span></span>
              </CardHead>
              <div className="i-table-wrap">
                <table className="i-table" aria-label="The order's lines">
                  <thead>
                    <tr><th>Item</th><th data-numeric>Each</th><th data-numeric>Line</th></tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr key={line.id || `${line.productId}-${line.name}`} data-testid="order-line">
                        <td style={{ paddingTop: 10, paddingBottom: 10 }}>
                          <div style={{ color: 'var(--text)' }}>{toNumber(line.quantity) ?? '—'}× {line.name || 'An item'}</div>
                          {line.notes && <div className="i-small">{line.notes}</div>}
                        </td>
                        <td data-numeric className="i-num" style={{ whiteSpace: 'nowrap' }}>{lineMoney(line.unitPrice)}</td>
                        <td data-numeric className="i-num" style={{ whiteSpace: 'nowrap' }}>{lineMoney(line.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
                <span className="i-small" style={{ fontWeight: 400, textAlign: 'right' }}>
                  {order.fulfilment && order.status === 'PAID'
                    ? 'Use the customer code in Orders to confirm handover.'
                    : order.status === 'PAID' && !mayManage
                      ? 'Marking it delivered needs orders.manage.'
                      : 'Notes are recorded when the order is marked delivered'}
                </span>
              ) : !editing ? (
                <Button variant="ghost" size="sm" icon={Edit3} onClick={() => setEditing(true)}>Edit</Button>
              ) : (
                <span style={{ display: 'inline-flex', gap: 6 }}>
                  <Button variant="ghost" size="sm" onClick={() => { setEditing(false); setNotes(order.deliveryNotes || ''); }}>Cancel</Button>
                  <Button size="sm" disabled={pending} onClick={() => markDelivered.mutate(notes)}>Save and mark delivered</Button>
                </span>
              )}
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 12 }}>
              <Textarea
                aria-label="Hand-over notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={NOTES_PLACEHOLDER}
                disabled={!notesEditable || !editing || markDelivered.isPending}
                maxLength={500}
              />
              {notesEditable && (
                <p className="i-small" style={{ margin: 0 }}>Notes cannot be saved on their own: saving them marks the order delivered and tells the customer.</p>
              )}
              {releaseAt && (
                <p className="i-text" style={{ margin: 0 }} data-testid="order-release">
                  Waiting for the customer to confirm. Unless they confirm or report a problem first, the payment is released to the store on {formatDateTime(releaseAt)}.
                </p>
              )}
            </CardBody>
          </Card>
        </div>

        {/* The payment, and the record */}
        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Card data-testid="order-payment">
            <CardHead>
              <span>Payment</span>
              {held && <Tag tone={held.tone} mark={held.mark}>{held.label}</Tag>}
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 16 }}>
              {escrow ? (
                <>
                  <p className="i-text" style={{ margin: 0 }}>{held.says}</p>
                  <Facts rows={[
                    ['Held in escrow', <span className="i-num">{heldText}</span>],
                    feeText && ['Azaman fee', <span className="i-num">{feeText}</span>],
                    ['Paid', when(escrow.fundedAt) || 'Not yet'],
                    escrow.settledAt && ['Paid out', when(escrow.settledAt)],
                    ['Store handed over', yesNo(escrow.payeeSatisfied)],
                    ['Customer confirmed', yesNo(escrow.payerSatisfied)],
                  ]} />
                </>
              ) : (
                <p className="i-text" style={{ margin: 0 }}>
                  {order.status === 'AWAITING_PAYMENT'
                    ? 'Not paid yet.'
                    : order.paymentMethod === 'CASH'
                      ? 'Paid in cash, so Azaman holds nothing for it.'
                      : 'Azaman holds no money for this order.'}
                </p>
              )}
              <PaymentLine kind="ORDER" id={order.id} />
              {can(ORDER_REFUND) && canUndoSale(order) && (
                <div>
                  <Button icon={CornerUpLeft} disabled={pending} onClick={() => setUndoing(true)}>Take the sale back</Button>
                </div>
              )}
              {mayRefund && canRefund(order) && (
                <div>
                  <Button variant="danger" icon={CornerUpLeft} disabled={pending} onClick={() => setRefundOpen(true)}>Refund</Button>
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHead><span>Record</span></CardHead>
            <CardBody>
              <Facts rows={[
                ['Order id', <span className="i-code" style={{ ...CODE, fontWeight: 400 }}>{order.id}</span>],
                ['Placed', formatDateTime(order.createdAt)],
                ['Last changed', formatDateTime(order.updatedAt)],
              ]} />
            </CardBody>
          </Card>
        </div>
      </div>

      {undoing && !orderQ.isError && can(ORDER_REFUND) && canUndoSale(order) && <UndoSaleDialog sale={order} businessId={bizProfile?.id} onClose={() => setUndoing(false)} onDone={refresh} />}

      <Dialog open={refundOpen && mayRefund && canRefund(order)} onClose={() => setRefundOpen(false)} title="Refund this order" width={480}>
        <div style={{ display: 'grid', gap: 16 }}>
          <p className="i-text" style={{ margin: 0 }}>
            A refund starts as a dispute on this order's escrow. The {escrow && heldText !== '—' ? `payment of ${heldText}` : 'payment'} stays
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
            <Button variant="ghost" onClick={() => setRefundOpen(false)}>Keep the order</Button>
            <Button variant="danger" disabled={pending || !reason.trim()} onClick={() => refund.mutate(reason.trim())}>
              {refund.isPending ? 'Raising the dispute…' : 'Raise the dispute'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
