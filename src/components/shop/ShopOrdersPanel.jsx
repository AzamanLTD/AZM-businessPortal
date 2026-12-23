// Store orders after checkout: the board staff work from on a busy Saturday.
//
//   • New orders buzz in live: the panel joins the store's orders room
//     (join_business_orders) and plays a short tone, which the person can
//     turn off. It still asks every 30 s in case the socket is down.
//   • Each order moves forward one step at a time (accept, packed, ready for
//     pickup or out for delivery). The steps are what the customer sees.
//   • Handing over needs the customer's code: typed, typed by a USB scanner
//     reading the customer's QR, or read by this computer's camera where the
//     browser can. A pay-at-the-store order also needs "I took the payment".
//   • The store's own pickup/delivery switches sit in the header.
//
// Rights: reading needs orders.view or orders.manage; moving and handing
// over need orders.manage; the switches need retail.manage or
// storefront.manage. The server checks all of them again.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, Camera, MapPin, PackageCheck, QrCode, ScanLine, Store, Truck } from '@/components/icons';

import { shopOrders as api } from '@/lib/api';
import { getSocket, joinBusinessOrders, leaveBusinessOrders } from '@/lib/socket';
import {
  LANES, SHOP_RIGHTS_WORK, SHOP_SETTINGS_WORK, actionWord, addressLine, handoverRefusal, laneOf, moneyWord, nextStep,
  paymentWord, readCode, stageWord,
} from '@/lib/shopOrdersModel';
import { relativeTime } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { Button, Card, CardHead, Dialog, Empty, Input, Switch, Tag } from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';

const SOUND_KEY = 'az.shopOrders.sound';
const readSound = () => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } };
const writeSound = (on) => { try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* private window */ } };

/** Two short tones; nothing when the browser has no audio. */
function buzz() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.18].forEach((at) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.14);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.15);
    });
    setTimeout(() => ctx.close?.(), 600);
  } catch { /* no sound is fine */ }
}

const refOf = (o) => o.orderRef || `#${String(o.id).slice(0, 8)}`;
const itemsLine = (o) => (o.items || []).map((i) => `${i.quantity} × ${i.name}`).join(', ') || o.title || '—';

/** Reads a QR with the camera where the browser has BarcodeDetector. */
function CameraScan({ onRead, onClose }) {
  const videoRef = useRef(null);
  const [problem, setProblem] = useState(null);
  useEffect(() => {
    let stream;
    let timer;
    let stopped = false;
    (async () => {
      try {
        const Detector = window.BarcodeDetector;
        if (!Detector || !navigator.mediaDevices?.getUserMedia) { setProblem('This browser cannot read QR codes with the camera. Type the code, or use a scanner.'); return; }
        const detector = new Detector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const look = async () => {
          if (stopped) return;
          try {
            const found = await detector.detect(videoRef.current);
            const text = found?.[0]?.rawValue;
            if (text) { onRead(text); return; }
          } catch { /* keep looking */ }
          timer = setTimeout(look, 250);
        };
        look();
      } catch {
        setProblem('The camera could not be opened. Type the code instead.');
      }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onRead]);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {problem
        ? <p className="i-text" role="status" style={{ margin: 0 }}>{problem}</p>
        : <video ref={videoRef} muted playsInline aria-label="Camera view for the customer's QR" style={{ width: '100%', borderRadius: 12, background: 'var(--sunken, var(--surface))' }} />}
      <div><Button size="sm" variant="ghost" onClick={onClose}>Close the camera</Button></div>
    </div>
  );
}

function HandoverDialog({ order, initialCode, onClose, onDone }) {
  const [code, setCode] = useState(initialCode || '');
  const [collected, setCollected] = useState(false);
  const [camera, setCamera] = useState(false);
  const [problem, setProblem] = useState(null);
  const atStore = order?.payment === 'AT_STORE';
  const parsed = readCode(code);
  const give = useMutation({
    mutationFn: () => api.handOver(order.id, parsed.text, collected),
    onSuccess: (res) => { toast.success(`${refOf(order)} handed over.`); onDone(res?.order); },
    onError: (err) => setProblem(handoverRefusal(err)),
  });
  const onRead = useCallback((text) => { setCamera(false); setCode(text); setProblem(null); }, []);
  if (!order) return null;
  const ready = Boolean(parsed) && (!atStore || collected) && !give.isPending;
  return (
    <Dialog open onClose={onClose} title={`Hand over ${refOf(order)}`} width={460}>
      <form
        style={{ display: 'grid', gap: 14 }}
        onSubmit={(e) => { e.preventDefault(); if (ready) { setProblem(null); give.mutate(); } }}
      >
        <p className="i-text" style={{ margin: 0 }}>
          {order.fulfilment === 'DELIVERY' ? 'Ask the customer at the door' : 'Ask the customer'} for the six-digit code in their app, or scan their QR.
        </p>
        <Input
          autoFocus
          label="Pickup code or QR"
          value={code}
          inputMode="numeric"
          autoComplete="off"
          placeholder="123 456"
          onChange={(e) => { setCode(e.target.value); setProblem(null); }}
          data-testid="handover-code"
        />
        {camera
          ? <CameraScan onRead={onRead} onClose={() => setCamera(false)} />
          : <div><Button type="button" size="sm" variant="ghost" icon={Camera} onClick={() => setCamera(true)}>Scan with the camera</Button></div>}
        {atStore && (
          <label style={{ display: 'flex', gap: 10, alignItems: 'center' }} className="i-text">
            <input type="checkbox" checked={collected} onChange={(e) => setCollected(e.target.checked)} data-testid="handover-collected" />
            {order.externalReceiptRequired ? 'I checked that a reviewer confirmed receipt.' : 'I took the payment.'}
          </label>
        )}
        {problem && <p role="alert" className="i-text" style={{ margin: 0, color: 'var(--stop)' }}>{problem}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
          <Button type="submit" variant="primary" icon={PackageCheck} disabled={!ready}>Hand over</Button>
        </div>
      </form>
    </Dialog>
  );
}

function OrderTile({ order, mayWork, onStep, stepping, onHandOver, isNew }) {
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
        <Tag tone={order.payment === 'PAID' ? 'go' : order.payment === 'AT_STORE' ? 'hold' : 'stop'}>{order.externalReceiptRequired ? 'External payment' : paymentWord(order)}</Tag>
        {order.stage && <Tag tone="flux">{stageWord(order.stage)}</Tag>}
      </div>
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
      {mayWork && (next || order.canHandOver) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {next && (
            <Button size="sm" variant={order.canHandOver && laneOf(order) === 'WAITING' ? 'ghost' : 'primary'} disabled={stepping} onClick={() => onStep(order, next)}>
              {actionWord(next)}
            </Button>
          )}
          {order.canHandOver && (
            <Button size="sm" variant={laneOf(order) === 'WAITING' ? 'primary' : 'ghost'} icon={QrCode} onClick={() => onHandOver(order)}>Hand over</Button>
          )}
        </div>
      )}
    </li>
  );
}

function DeliveryPlan({ plan, busy, save }) {
  const [inHouse, setInHouse] = useState(plan?.inHouse ?? true);
  const [primary, setPrimary] = useState(plan?.couriers[0] ?? '');
  const [backup, setBackup] = useState(plan?.couriers[1] ?? '');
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
        <label><input type="checkbox" checked={inHouse} onChange={event => setInHouse(event.target.checked)} /> Our own riders</label>
        <Input label="Primary courier" value={primary} maxLength={60} onChange={event => setPrimary(event.target.value)} />
        <Input label="Backup courier" value={backup} maxLength={60} onChange={event => setBackup(event.target.value)} />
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

export default function ShopOrdersPanel({ can }) {
  const qc = useQueryClient();
  const mayWork = can(SHOP_RIGHTS_WORK);
  const maySet = can(SHOP_SETTINGS_WORK);
  const [sound, setSound] = useState(readSound);
  const [handover, setHandover] = useState(null);
  const [scan, setScan] = useState('');
  const [fresh, setFresh] = useState(() => new Set());
  const soundRef = useRef(sound);
  soundRef.current = sound;

  const listQ = useQuery({ queryKey: ['shop-orders', 'open'], queryFn: () => api.list('open'), refetchInterval: 30_000 });
  const settingsQ = useQuery({ queryKey: ['shop-fulfilment-settings'], queryFn: () => api.settings(), enabled: maySet });
  const orders = useMemo(() => listQ.data?.orders || [], [listQ.data]);

  // Live: the store's orders room.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const onNew = (payload) => {
      qc.invalidateQueries({ queryKey: ['shop-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      if (payload?.orderId) setFresh((prev) => new Set(prev).add(payload.orderId));
      if (soundRef.current) buzz();
      toast.success(`New order${payload?.orderRef ? ` ${payload.orderRef}` : ''}${payload?.fulfilment === 'DELIVERY' ? ' for delivery' : ''}.`);
    };
    const onUpdated = () => qc.invalidateQueries({ queryKey: ['shop-orders'] });
    const join = () => joinBusinessOrders();
    socket.on('shop_order_new', onNew);
    socket.on('shop_order_updated', onUpdated);
    socket.on('connect', join);
    join();
    return () => {
      socket.off('shop_order_new', onNew);
      socket.off('shop_order_updated', onUpdated);
      socket.off('connect', join);
      leaveBusinessOrders();
    };
  }, [qc]);

  const step = useMutation({
    mutationFn: ({ order, stage }) => api.moveStage(order.id, stage),
    onSuccess: (res, { order }) => {
      setFresh((prev) => { const n = new Set(prev); n.delete(order.id); return n; });
      toast.success(`${refOf(order)}: ${stageWord(res?.order?.stage)}.`);
      qc.invalidateQueries({ queryKey: ['shop-orders'] });
    },
    onError: (err) => { toast.error(err?.message || 'The order could not be moved.'); qc.invalidateQueries({ queryKey: ['shop-orders'] }); },
  });

  const saveSettings = useMutation({
    mutationFn: (options) => api.saveSettings(options),
    onSuccess: (res) => qc.setQueryData(['shop-fulfilment-settings'], res),
    onError: (err) => toast.error(err?.code === 'FULFILMENT_NEEDS_ONE' ? 'Keep pickup or delivery on.' : (err?.message || 'Not saved.')),
  });

  // A USB scanner types the QR and presses Enter: find the order it names.
  const onScan = (e) => {
    e.preventDefault();
    const parsed = readCode(scan);
    if (!parsed || parsed.kind !== 'qr') { toast.error('That is not a customer’s pickup QR.'); return; }
    const order = orders.find((o) => o.id === parsed.orderId);
    if (!order) { toast.error('That order is not open in this store.'); return; }
    setScan('');
    setHandover({ order, code: parsed.text });
  };

  const options = settingsQ.data?.options;
  const toggle = (key, value) => saveSettings.mutate({ [key]: value });

  return (
    <Card style={{ marginTop: 32 }} data-testid="shop-orders-panel">
      <CardHead>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', width: '100%' }}>
          <div>
            <h2 className="i-h2" style={{ margin: 0 }}>Pickup and delivery</h2>
            <p className="i-section__lede" style={{ margin: '4px 0 0' }}>Store orders from accepted to handed over. Customers see each step.</p>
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
              </>
            )}
            <Button
              size="sm" variant="ghost" icon={sound ? Bell : BellOff}
              aria-pressed={sound}
              onClick={() => { const next = !sound; setSound(next); writeSound(next); }}
            >
              {sound ? 'Sound on' : 'Sound off'}
            </Button>
          </div>
        </div>
      </CardHead>

      {maySet && options?.delivery && (
        <DeliveryPlan key={JSON.stringify(options.deliveryPlan)} plan={options.deliveryPlan}
          busy={saveSettings.isPending}
          save={deliveryPlan => saveSettings.mutate({ deliveryPlan }, {
            onSuccess: result => {
              if (result?.options?.deliveryPlan) toast.success('Delivery services saved.');
              else toast.error('The store did not confirm these delivery services. Refresh before trying again.');
            },
          })} />
      )}

      {mayWork && (
        <form onSubmit={onScan} style={{ padding: '0 16px 12px', maxWidth: 420 }}>
          <Input
            icon={ScanLine} label="Scan a customer's QR to hand over"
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
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 16, padding: 16 }}>
          {LANES.map((lane) => {
            const inLane = orders.filter((o) => laneOf(o) === lane.key);
            return (
              <section key={lane.key} aria-label={lane.title}>
                <h3 className="i-h3" style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center' }}>
                  {lane.title} <span style={{ color: 'var(--text-3)', fontWeight: 500 }}>{inLane.length}</span>
                </h3>
                <ul style={{ margin: 0, padding: 0, display: 'grid', gap: 10 }}>
                  {inLane.map((order) => (
                    <OrderTile
                      key={order.id}
                      order={order} mayWork={mayWork} isNew={fresh.has(order.id)}
                      stepping={step.isPending}
                      onStep={(o, stage) => step.mutate({ order: o, stage })}
                      onHandOver={(o) => setHandover({ order: o, code: '' })}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {handover && (
        <HandoverDialog
          order={handover.order}
          initialCode={handover.code}
          onClose={() => setHandover(null)}
          onDone={() => { setHandover(null); qc.invalidateQueries({ queryKey: ['shop-orders'] }); qc.invalidateQueries({ queryKey: ['orders'] }); }}
        />
      )}
    </Card>
  );
}
