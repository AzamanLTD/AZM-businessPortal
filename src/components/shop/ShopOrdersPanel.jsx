// Store orders after checkout: the board staff work from on a busy Saturday.
//
//   • New orders come in live: the panel joins the store's orders room
//     (join_business_orders) and tells the page, which rings and shows them
//     (hooks/useNewOrderAlert.js). It still asks every 30 s in case the socket
//     is down, and at once when the connection comes back.
//   • Each order moves forward one step at a time (accept, packed, ready for
//     pickup or out for delivery). The steps are what the customer sees.
//   • Handing over needs the customer's code: typed, typed by a USB scanner
//     reading the customer's QR, or read by this computer's camera where the
//     browser can. A pay-at-the-store order also needs "I took the payment".
//   • A wrong tap goes one step back, an order can be cancelled with a reason, and
//     one that names no branch asks which (OrderTrouble.jsx). What a customer says
//     is wrong with an order is answered in the card under this one.
//   • The store's own pickup/delivery switches sit in the header.
//
// Rights: reading needs orders.view or orders.manage; moving and handing
// over need orders.manage; the switches need retail.manage or
// storefront.manage. The server checks all of them again.
import CameraScan from '@/components/CameraScan';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, MapPin, PackageCheck, QrCode, ScanLine, Store, Truck, Undo2 } from '@/components/icons';

import { shopOrders as api } from '@/lib/api';
import { getSocket, joinBusinessOrders, leaveBusinessOrders } from '@/lib/socket';
import {
  LANES, SHOP_RIGHTS_GIVE_BACK, SHOP_RIGHTS_WORK, SHOP_SETTINGS_WORK, actionWord, addressLine, handoverRefusal, laneOf, mayCancel, moneyWord, nextStep,
  paymentWord, readCode, stageWord, waitingWords,
} from '@/lib/shopOrdersModel';
import { OPEN_SHOP_ORDERS } from '@/lib/shopOrdersQuery';
import { relativeTime } from '@/lib/utils';
import { money as formatMoney, toMinor } from '@/lib/counterModel';
import { toast } from '@/lib/toast';
import { Button, Card, CardHead, Dialog, Empty, Input, Switch, Tag } from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';
import { isRefusal, SEND_NOW } from '@/lib/liveRead';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { BranchDialog, CancelDialog, CourierDialog, DispatchDialog, OrderProblems } from '@/components/shop/OrderTrouble';
import { courierName, DeliveryFeeDialog, dispatchAllowed, FeeSummary, handoverAllowed } from './DeliveryFee';

const refOf = (o) => o.orderRef || `#${String(o.id).slice(0, 8)}`;
const itemsLine = (o) => (o.items || []).map((i) => `${i.quantity} × ${i.name}`).join(', ') || o.title || '—';

const lockedCode = handoverRefusal({ code: 'PICKUP_LOCKED' });
const uncertain = 'Handover was not confirmed. Check the order before releasing goods or taking another payment.';
const alreadyGiven = 'This order is marked as handed over. Do not release the goods or take payment again.';

// The checkout amount is already net. The API does not distinguish an
// accepted cart offer from an automatic deal in this figure.
function CartSaving({ order }) {
  if (order.currency !== 'GHS' || toMinor(order.amount, 'GHS') === null) return null;
  const saved = toMinor(order.discountGhs, 'GHS');
  if (saved === null || saved <= 0n) return null;
  return <small className="i-small">Cart discount of {formatMoney(saved, 'GHS')} already applied</small>;
}

// Compare the two separate amounts and the included saving as returned.
// Reconstructing a grand total would lose which party collects each part.
function priceTerms(order) {
  const fee = order.deliveryFee;
  return JSON.stringify([
    order.currency, order.amount, order.discountGhs,
    fee?.version, fee?.amountGhs, fee?.status, fee?.courier?.kind, fee?.courier?.name,
  ]);
}

// Scope each code and confirmation to the terms visible at the counter.
function handoverReview(o) {
  return JSON.stringify([
    o.id, o.customer?.id, o.branch?.id, o.fulfilment, o.stage, o.stageAt,
    priceTerms(o), o.payment, o.paymentState, o.externalReceiptRequired,
    o.courier?.kind, o.courier?.name,
  ]);
}

function HandoverDialog({ businessId, order, initialCode, onClose, onDone, warning, onWarning, onRefresh }) {
  const [code, setCode] = useState(warning ? '' : initialCode || '');
  const [collected, setCollected] = useState(false);
  const [camera, setCamera] = useState(false);
  const [problem, setProblem] = useState(null);
  const atStore = order?.payment === 'AT_STORE';
  const parsed = readCode(code);
  const give = useMutation({
    ...SEND_NOW, retry: false, gcTime: 0,
    mutationFn: async () => {
      const reply = await api.handOver(order.id, parsed.text, collected, businessId);
      if (reply?.success !== true || reply.order?.id !== order.id || reply.order.stage !== 'HANDED_OVER' ||
        reply.order.canHandOver !== false || reply.order.fulfilment !== order.fulfilment ||
        priceTerms(reply.order) !== priceTerms(order) ||
        reply.order.status !== (atStore ? 'COMPLETED' : 'DELIVERED')) {
        throw new Error(uncertain);
      }
      return reply;
    },
    onSuccess: onDone,
    onError: (err) => {
      setCode('');
      const reason = err?.data?.code || err?.code;
      if (['PICKUP_CODE_MISMATCH', 'PICKUP_CODE_WRONG_ORDER', 'PICKUP_CODE_REQUIRED'].includes(reason)) {
        setProblem(handoverRefusal(err));
        return;
      }
      setCollected(false);
      if (reason === 'ALREADY_HANDED_OVER') onWarning(alreadyGiven);
      else if (['PICKUP_LOCKED', 'ORDER_CHANGED', 'RECEIPT_REQUIRED', 'PAYMENT_NOT_COLLECTED', 'ORDER_NOT_PAID'].includes(reason)) {
        onWarning(handoverRefusal(err));
      } else onWarning(uncertain);
      if (isRefusal(err)) onRefresh();
    },
  });
  // A missing reply can mean the write committed. Reconcile using a read,
  // never a replay of the customer's code, even after closing this dialog.
  const check = useMutation({
    ...SEND_NOW, retry: false, gcTime: 0,
    mutationFn: () => api.one(order.id, businessId),
    onSuccess: (reply) => {
      const fresh = reply?.order;
      if (reply?.success !== true || fresh?.id !== order.id) {
        onWarning(uncertain);
      } else if (fresh.stage === 'HANDED_OVER') {
        onWarning(alreadyGiven);
        toast.error(alreadyGiven);
        onRefresh();
      } else if (fresh.pickupLocked === true) {
        onWarning(lockedCode);
      } else if (fresh.pickupLocked !== false || !handoverAllowed(fresh) ||
        handoverReview(fresh) !== handoverReview(order)) {
        onWarning('The order has changed. Close this window and review the latest details.');
        onRefresh();
      } else {
        onWarning(null);
      }
    },
    onError: (err) => {
      onWarning('Could not check this order. Keep the goods until you can confirm its status.');
      if (isRefusal(err)) onRefresh();
    },
  });
  const onRead = useCallback((text) => { setCamera(false); setCode(text); setProblem(null); }, []);
  if (!order) return null;
  const wrongOrder = parsed?.kind === 'qr' && parsed.orderId !== order.id;
  const busy = give.isPending || check.isPending;
  const ready = Boolean(parsed) && !wrongOrder && (!atStore || collected) && !busy && !warning && !camera;
  const close = () => { if (!busy) onClose(); };
  return (
    <Dialog open onClose={close} title={`Hand over ${refOf(order)}`} width={460}>
      {warning ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <p role="alert" className="i-text">{warning}</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={close} disabled={busy}>Close</Button>
            <Button variant="primary" onClick={() => check.mutate()} disabled={busy}>{busy ? 'Checking…' : 'Check order'}</Button>
          </div>
        </div>
      ) : <form
        style={{ display: 'grid', gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          setProblem(null);
          give.mutate(undefined, { onSuccess: () => toast.success(`${refOf(order)} handed over.`) });
        }}
      >
        <p className="i-text" style={{ margin: 0 }}>
          {order.fulfilment === 'DELIVERY' ? 'Ask the customer at the door' : 'Ask the customer'} for the six-digit code in their app, or scan their QR.
        </p>
        <strong className="i-text">{moneyWord(order) || '—'} · {paymentWord(order)}</strong>
        <CartSaving order={order} />
        {order.deliveryFee && (
          <div>
            <FeeSummary fee={order.deliveryFee} />
            {order.deliveryFee.amountGhs !== '0.00' &&
              <small>The rider collects this fee separately from the order payment.</small>}
          </div>
        )}
        <Input
          autoFocus
          label="Pickup code or QR"
          disabled={busy}
          value={code}
          inputMode="numeric"
          autoComplete="off"
          placeholder="123 456"
          onChange={(e) => { setCode(e.target.value); setProblem(null); }}
          data-testid="handover-code"
        />
        {wrongOrder && <p role="alert">That QR is for a different order.</p>}
        {camera
          ? <CameraScan onRead={onRead} onClose={() => setCamera(false)} />
          : <div><Button type="button" size="sm" variant="ghost" icon={Camera} disabled={busy} onClick={() => setCamera(true)}>Scan with the camera</Button></div>}
        {atStore && (
          <label style={{ display: 'flex', gap: 10, alignItems: 'center' }} className="i-text">
            <input type="checkbox" disabled={busy} checked={collected} onChange={(e) => setCollected(e.target.checked)} data-testid="handover-collected" />
            {order.externalReceiptRequired ? 'I checked that a reviewer confirmed receipt.' : 'I took the payment.'}
          </label>
        )}
        {problem && <p role="alert" className="i-text" style={{ margin: 0, color: 'var(--stop)' }}>{problem}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close} disabled={busy}>Not now</Button>
          <Button type="submit" variant="primary" icon={PackageCheck} disabled={!ready}>Hand over</Button>
        </div>
      </form>}
    </Dialog>
  );
}

function OrderTile({ order, mayWork, onStep, onStepBack, stepping, onHandOver, onCancel, onBranch, onCourier, onFee, isNew }) {
  const next = nextStep(order);
  const money = moneyWord(order);
  const where = addressLine(order.deliveryAddress);
  return (
    <li
      className="i-card"
      style={{ listStyle: 'none', padding: 14, display: 'grid', gap: 8, ...(isNew ? { outline: '2px solid var(--accent)', outlineOffset: 0 } : {}) }}
      data-testid={`shop-order-${order.id}`}
      data-new={isNew ? 'true' : undefined}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
        <span style={{ font: '500 13px/1.2 var(--mono)', color: 'var(--text-2)' }}>{refOf(order)}</span>
        <span className="i-text" style={{ color: 'var(--text-3)', fontSize: 12 }}>{relativeTime(order.createdAt) || ''}</span>
      </div>
      <div style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)' }}>{itemsLine(order)}</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <Tag tone={order.fulfilment === 'DELIVERY' ? 'cool' : 'neutral'}>{order.fulfilment === 'DELIVERY' ? 'Delivery' : 'Pickup'}</Tag>
        <Tag tone={order.payment === 'PAID' || order.paymentState === 'CONFIRMED' ? 'go' : order.payment === 'AT_STORE' ? 'hold' : 'stop'}>{order.externalReceiptRequired && !order.paymentState ? 'External payment' : paymentWord(order)}</Tag>
        {order.stage && <Tag tone="flux">{stageWord(order.stage)}</Tag>}
        {order.branch && <Tag tone="neutral">{order.branch.label || order.branch.address || 'Branch'}</Tag>}
      </div>
      {order.customerNotes && <div className="i-text" style={{ fontSize: 13 }}>“{order.customerNotes}”</div>}
      {order.branchNeeded && (
        <div className="i-text" style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>Nobody said which branch packs this.</span>
          {mayWork && <Button size="sm" onClick={() => onBranch(order)}>Choose</Button>}
        </div>
      )}
      {order.fulfilment === 'DELIVERY' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {courierName(order.courier) && <Tag tone="neutral">{courierName(order.courier)}</Tag>}
          {order.deliveryFee && <div>
            <small>Delivery fee · separate from order</small>
            <FeeSummary fee={order.deliveryFee} />
          </div>}
          {onFee && order.canHandOver && order.stage !== 'OUT_FOR_DELIVERY' && courierName(order.courier) &&
            order.payment === 'AT_STORE' && order.currency === 'GHS' && order.customer?.id != null &&
            order.deliveryFee?.status !== 'ACCEPTED' && (
              <Button size="sm" style={{ minHeight: 48 }} onClick={() => onFee(order)}>
                {order.deliveryFee ? 'Review delivery fee' : 'Propose delivery fee'}
              </Button>
            )}
          {mayWork && order.canHandOver && order.stage !== 'OUT_FOR_DELIVERY' && (
            <Button size="sm" style={{ minHeight: 48 }} onClick={() => onCourier(order)}>
              {order.courier ? 'Change delivery service' : 'Choose delivery service'}
            </Button>
          )}
        </div>
      )}
      {where && (
        <div className="i-text" style={{ display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: 13 }}>
          <MapPin size={14} aria-hidden style={{ marginTop: 2, flex: 'none' }} />
          <span>{where}{order.deliveryAddress?.landmark ? ` · ${order.deliveryAddress.landmark}` : ''}{order.deliveryAddress?.phone ? ` · ${order.deliveryAddress.phone}` : ''}</span>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ font: '600 14px/1 var(--font)' }}>{money || ''}</span>
        <span className="i-text" style={{ fontSize: 12 }}>{order.customer?.displayName || ''}</span>
      </div>
      <CartSaving order={order} />
      {mayWork && order.pickupLocked && <p role="status" className="i-text">{lockedCode}</p>}
      {mayWork && (next || order.canHandOver) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {next && (
            <Button size="sm" variant={order.canHandOver && laneOf(order) === 'WAITING' ? 'ghost' : 'primary'}
              disabled={stepping || (next === 'OUT_FOR_DELIVERY' && !dispatchAllowed(order))} onClick={() => onStep(order, next)}>
              {actionWord(next)}
            </Button>
          )}
          {handoverAllowed(order) && (
            <Button size="sm" variant={laneOf(order) === 'WAITING' ? 'primary' : 'ghost'} icon={QrCode} onClick={() => onHandOver(order)}>Hand over</Button>
          )}
        </div>
      )}
      {mayWork && (order.canStepBack || mayCancel(order)) && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'space-between' }}>
          {order.canStepBack ? (
            <Button size="sm" variant="ghost" icon={Undo2} disabled={stepping} onClick={() => onStepBack(order)}>
              Back to {stageWord(order.stageBefore).toLowerCase()}
            </Button>
          ) : <span />}
          {mayCancel(order) && <Button size="sm" variant="ghost" onClick={() => onCancel(order)}>Cancel order</Button>}
        </div>
      )}
    </li>
  );
}

const dineOnly = (options) => options?.pickup === false && options?.delivery === false;
const confirmedSwitches = (result) => result?.success === true && typeof result.options?.pickup === 'boolean'
  && typeof result.options?.delivery === 'boolean';

async function saveFulfilment(change, restaurantId, canDineOnly) {
  if (dineOnly(change) && !canDineOnly) throw new Error('Keep pickup or delivery on.');
  const result = restaurantId ? await api.saveSettings(change, restaurantId) : await api.saveSettings(change);
  const options = result?.options;
  if (!confirmedSwitches(result) || (dineOnly(options) && !dineOnly(change))) {
    throw new Error('The store did not confirm these settings. Check them before trying again.');
  }
  const requested = change.deliveryPlan;
  const saved = options.deliveryPlan;
  // The same couriers in the opposite order would send staff to the backup first.
  const confirmed = requested
    ? saved?.inHouse === requested.inHouse && Array.isArray(saved?.couriers) &&
      saved.couriers.length === requested.couriers.length &&
      requested.couriers.every((name, i) => name === saved.couriers[i])
    : Object.entries(change).every(([key, value]) => options[key] === value);
  if (!confirmed) throw new Error('The store did not confirm these settings. Check them before trying again.');
  return result;
}

function DeliveryPlan({ plan, busy, save }) {
  const [inHouse, setInHouse] = useState(plan?.inHouse ?? true);
  const [primary, setPrimary] = useState(plan?.couriers?.[0] ?? '');
  const [backup, setBackup] = useState(plan?.couriers?.[1] ?? '');
  const couriers = [primary.trim(), backup.trim()].filter(Boolean);
  const duplicate = couriers.length === 2 && couriers[0].toLowerCase() === couriers[1].toLowerCase();
  const invalid = duplicate || (!primary.trim() && (!!backup.trim() || !inHouse));
  return (
    <details style={{ margin: '0 16px 16px' }}>
      <summary className="i-text" style={{ cursor: 'pointer' }}>Delivery services</summary>
      <form onSubmit={event => {
        event.preventDefault();
        if (!invalid && !busy) save({ inHouse, couriers });
      }} style={{ display: 'grid', gap: 12, maxWidth: 460, marginTop: 12 }}>
        <label><input type="checkbox" disabled={busy} checked={inHouse} onChange={event => setInHouse(event.target.checked)} /> Our own riders</label>
        <Input label="Primary courier" value={primary} maxLength={60} disabled={busy} onChange={event => setPrimary(event.target.value)} />
        <Input label="Backup courier" value={backup} maxLength={60} disabled={busy} onChange={event => setBackup(event.target.value)} />
        <p className="i-section__lede">
          Enter company names only. Arrange pickup manually and agree the fee with the customer first.
          Contact the backup only after the first courier declines or confirms cancellation.
        </p>
        {invalid && <span role="alert">{duplicate ? 'Choose different couriers.' : 'Choose your own riders or enter a primary courier.'}</span>}
        <Button type="submit" disabled={invalid || busy}>Save delivery services</Button>
      </form>
    </details>
  );
}

/** `newIds` are the orders nobody here has looked at; `onNewOrder(id)` hears of one before the list does. */
export default function ShopOrdersPanel(props) {
  const auth = useAuth();
  // A delivery review belongs to the worker and workplace that opened it.
  const scope = JSON.stringify([auth?.bizProfile?.id, auth?.user?.id, auth?.isAdminView, auth?.actsAsOwner, props.can(SHOP_RIGHTS_WORK)]);
  return <OrderBoard key={scope} {...props} />;
}

function OrderBoard({ can, newIds, onNewOrder }) {
  const qc = useQueryClient();
  const auth = useAuth();
  const mayWork = can(SHOP_RIGHTS_WORK);
  const mayQuote = mayWork && Boolean(auth?.bizProfile?.id && auth?.user?.id) && !auth?.isAdminView && !auth?.actsAsOwner;
  // The board can ask for orders while grants are unknown. Editing how the
  // outlet accepts new orders requires a current, confirmed management grant.
  const { status, checking, hasPermission } = usePermission();
  const business = auth?.bizProfile;
  const maySet = Boolean(business?.id && auth?.user?.id) && !auth.isAdminView && !auth.actsAsOwner &&
    status === 'resolved' && !checking && can(SHOP_SETTINGS_WORK) && hasPermission(SHOP_SETTINGS_WORK);
  const restaurantId = business?.category === 'FOOD_BEVERAGE' ? business.id : null;
  const canDineOnly = Boolean(maySet && restaurantId && business.selfServiceDineIn === true);
  const settingsKey = ['shop-fulfilment-settings', business?.id, auth?.user?.id, canDineOnly];
  const [cancelling, setCancelling] = useState(null);
  const [dispatchFor, setDispatchFor] = useState(null);
  const [courierFor, setCourierFor] = useState(null);
  const [feeFor, setFeeFor] = useState(null);
  const [branchFor, setBranchFor] = useState(null);
  const [handover, setHandover] = useState(null);
  const [warnings, setWarnings] = useState(new Map());
  const [scan, setScan] = useState('');
  const tellPage = useRef(onNewOrder);
  tellPage.current = onNewOrder;

  const listQ = useQuery(OPEN_SHOP_ORDERS);
  const settingsQ = useQuery({
    queryKey: settingsKey, queryFn: () => api.settings(business.id), enabled: maySet,
    placeholderData: () => undefined,
  });
  const orders = useMemo(() => listQ.data?.orders || [], [listQ.data]);
  const handoverOrder = handover && !listQ.isError && orders.find(o => o.id === handover.order.id);
  const reviewCurrent = handoverAllowed(handoverOrder) &&
    handoverReview(handoverOrder) === handoverReview(handover.order);
  useEffect(() => {
    if (handover && !reviewCurrent) setHandover(null);
    // The input has its own copy. Do not retain a QR for another visit.
    else if (handover?.code) setHandover({ order: handover.order, code: '' });
    if (listQ.isError) setScan('');
  }, [handover, reviewCurrent, listQ.isError]);
  const warn = (id, reason) => setWarnings(previous => {
    const next = new Map(previous);
    if (reason) next.set(id, reason);
    else next.delete(id);
    return next;
  });

  // Live: the store's orders room.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const onNew = (payload) => {
      qc.invalidateQueries({ queryKey: ['shop-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      if (payload?.orderId) tellPage.current?.(payload.orderId);
      toast.success(`New order${payload?.orderRef ? ` ${payload.orderRef}` : ''}${payload?.fulfilment === 'DELIVERY' ? ' for delivery' : ''}.`);
    };
    const onUpdated = () => {
      qc.invalidateQueries({ queryKey: ['shop-orders'] });
      qc.invalidateQueries({ queryKey: ['shop-problems'] });
    };
    const join = () => joinBusinessOrders();
    // What came while the connection was down was never announced: read it.
    const rejoin = () => {
      join();
      qc.invalidateQueries({ queryKey: ['shop-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    };
    socket.on('shop_order_new', onNew);
    socket.on('shop_order_updated', onUpdated);
    socket.on('connect', rejoin);
    join();
    return () => {
      socket.off('shop_order_new', onNew);
      socket.off('shop_order_updated', onUpdated);
      socket.off('connect', rejoin);
      leaveBusinessOrders();
    };
  }, [qc]);

  const step = useMutation({
    mutationFn: ({ order, stage, back }) => (back ? api.stepBack(order.id, order.stage) : api.moveStage(order.id, stage)),
    onSuccess: (res, { order }) => {
      toast.success(`${refOf(order)}: ${stageWord(res?.order?.stage)}.`);
      qc.invalidateQueries({ queryKey: ['shop-orders'] });
    },
    onError: (err) => { toast.error(err?.message || 'The order could not be moved.'); qc.invalidateQueries({ queryKey: ['shop-orders'] }); },
  });

  const saveSettings = useMutation({
    mutationFn: change => saveFulfilment(change, restaurantId, canDineOnly),
    onSuccess: (res, change) => {
      qc.cancelQueries({ queryKey: settingsKey, exact: true });
      qc.setQueryData(settingsKey, res);
      if (change.deliveryPlan) toast.success('Delivery services saved.');
    },
  });

  // A USB scanner types the QR and presses Enter: find the order it names.
  const onScan = (e) => {
    e.preventDefault();
    if (listQ.isError || !mayWork || handover) return;
    const parsed = readCode(scan);
    if (!parsed || parsed.kind !== 'qr') { toast.error('That is not a customer’s pickup QR.'); return; }
    setScan('');
    const order = orders.find((o) => o.id === parsed.orderId);
    if (!order) { toast.error('That order is not open in this store.'); return; }
    if (order.pickupLocked) { toast.error(lockedCode); return; }
    if (!handoverAllowed(order)) { toast.error('Check that the order is ready and any delivery fee is approved before handover.'); return; }
    setHandover({ order, code: warnings.has(order.id) ? '' : parsed.text });
  };

  const reread = () => { qc.invalidateQueries({ queryKey: ['shop-orders'] }); qc.invalidateQueries({ queryKey: ['orders'] }); };
  const options = !settingsQ.isError && confirmedSwitches(settingsQ.data) ? settingsQ.data.options : null;
  const setDineOnly = () => {
    if (canDineOnly && !saveSettings.isPending) saveSettings.mutate({ pickup: false, delivery: false });
  };
  const toggle = (key, value) => {
    if (!maySet || !options || saveSettings.isPending) return;
    if (canDineOnly && dineOnly({ ...options, [key]: value })) setDineOnly();
    else saveSettings.mutate({ [key]: value });
  };

  return (
    <>
    <Card style={{ marginTop: 32 }} data-testid="shop-orders-panel" data-part-count={orders.length || undefined} data-part-note={waitingWords(orders) || undefined}>
      <CardHead>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', width: '100%' }}>
          <div>
            <h2 className="i-h2" style={{ margin: 0 }}>Pickup and delivery</h2>
            <p className="i-section__lede" style={{ margin: '4px 0 0' }}>{waitingWords(orders) || 'Store orders from accepted to handed over. Customers see each step.'}</p>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            {maySet && options && (
              <>
                <label className="i-text" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Store size={15} aria-hidden /> Pickup
                  <Switch checked={options.pickup} disabled={saveSettings.isPending} onChange={(v) => toggle('pickup', v)} />
                </label>
                <label className="i-text" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Truck size={15} aria-hidden /> Delivery
                  <Switch checked={options.delivery} disabled={saveSettings.isPending} onChange={(v) => toggle('delivery', v)} />
                </label>
                {canDineOnly && !dineOnly(options) && (
                  <Button type="button" variant="outline" style={{ minHeight: 48 }} disabled={saveSettings.isPending} onClick={setDineOnly}>
                    Switch to dine-in only
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </CardHead>

      {maySet && restaurantId && dineOnly(options) && (
        <p className="i-text" role="status" style={{ margin: '0 16px 16px' }}>
          {canDineOnly ? 'Dine-in only.' : 'Pickup and delivery are off.'} Turn on pickup or delivery to accept orders ahead again.
        </p>
      )}
      {maySet && !options && !settingsQ.isPending && (
        <p className="i-text" style={{ margin: '0 16px 16px' }}>
          Pickup and delivery settings could not be confirmed.{' '}
          <Button type="button" variant="outline" disabled={settingsQ.isFetching} onClick={() => settingsQ.refetch()}>Retry settings</Button>
        </p>
      )}
      {maySet && saveSettings.isError && (
        <p role="alert" style={{ margin: '0 16px 16px' }}>
          {saveSettings.error?.code === 'FULFILMENT_NEEDS_ONE'
            ? 'Keep pickup or delivery on.'
            : (saveSettings.error?.message || 'Settings could not be saved.')}
        </p>
      )}

      {maySet && options?.delivery && (
        <DeliveryPlan key={JSON.stringify(options.deliveryPlan)} plan={options.deliveryPlan}
          busy={saveSettings.isPending}
          save={deliveryPlan => saveSettings.mutate({ deliveryPlan })} />
      )}

      {mayWork && (
        <form onSubmit={onScan} style={{ padding: '0 16px 12px', maxWidth: 420 }}>
          <Input
            icon={ScanLine} label="Scan a customer's QR to hand over"
            disabled={listQ.isError || Boolean(handover)}
            value={scan} onChange={(e) => setScan(e.target.value)} autoComplete="off"
            placeholder="Point the scanner at their phone" data-testid="shop-scan"
          />
        </form>
      )}

      {listQ.isError ? (
        <QueryFailed query={listQ} what="the store orders" inline />
      ) : listQ.isLoading ? (
        <p className="i-text" style={{ padding: 16 }}>Loading the store orders…</p>
      ) : orders.length === 0 ? (
        <Empty title="No store orders waiting" body="New pickup and delivery orders appear here the moment they are placed." icon={PackageCheck} />
      ) : (
        <div className="so-lanes">
          {LANES.map((lane) => {
            const inLane = orders.filter((o) => laneOf(o) === lane.key);
            return (
              <section key={lane.key} aria-label={lane.title} data-empty={inLane.length ? undefined : ''}>
                <h3 className="i-h3" style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center' }}>
                  {lane.title} <span style={{ color: 'var(--text-3)', fontWeight: 500 }}>{inLane.length}</span>
                </h3>
                <ul style={{ margin: 0, padding: 0, display: 'grid', gap: 10 }}>
                  {inLane.map((order) => (
                    <OrderTile
                      key={order.id}
                      order={order} mayWork={mayWork} isNew={newIds?.has(order.id)}
                      stepping={step.isPending}
                      onStep={(o, stage) => stage === 'OUT_FOR_DELIVERY' ? setDispatchFor(o) : step.mutate({ order: o, stage })}
                      onStepBack={(o) => step.mutate({ order: o, back: true })}
                      onCancel={setCancelling} onBranch={setBranchFor} onCourier={setCourierFor}
                      onFee={mayQuote ? item => setFeeFor({ item, businessId: auth.bizProfile.id, userId: auth.user.id }) : null}
                      onHandOver={(o) => setHandover({ order: o, code: '' })}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {reviewCurrent && mayWork && (
        <HandoverDialog
          key={handoverReview(handoverOrder)}
          businessId={auth?.bizProfile?.id}
          order={handoverOrder}
          initialCode={handover.code}
          warning={warnings.get(handoverOrder.id)}
          onWarning={reason => warn(handoverOrder.id, reason)}
          onRefresh={reread}
          onClose={() => setHandover(null)}
          onDone={() => {
            warn(handoverOrder.id, null);
            setHandover(current => current?.order.id === handoverOrder.id ? null : current);
            reread();
          }}
        />
      )}
      {cancelling && <CancelDialog order={cancelling} onClose={() => setCancelling(null)} onDone={reread} />}
      {dispatchFor && mayWork && (
        <DispatchDialog businessId={auth?.bizProfile?.id} userId={auth?.user?.id} order={dispatchFor} onClose={() => setDispatchFor(null)} onDone={reread}
          onChoose={order => { setDispatchFor(null); setCourierFor(order); }} />
      )}
      {courierFor && mayWork && <CourierDialog businessId={auth?.bizProfile?.id} userId={auth?.user?.id} order={courierFor} onClose={() => setCourierFor(null)} onDone={reread} />}
      {feeFor && mayQuote && feeFor.businessId === auth.bizProfile.id && feeFor.userId === auth.user.id &&
        <DeliveryFeeDialog order={feeFor.item} businessId={feeFor.businessId} userId={feeFor.userId} onClose={() => setFeeFor(null)} onDone={reread} />}
      {branchFor && <BranchDialog order={branchFor} onClose={() => setBranchFor(null)} onDone={reread} />}
    </Card>
    <OrderProblems mayWork={mayWork} mayGiveBack={can(SHOP_RIGHTS_GIVE_BACK)} />
    </>
  );
}
