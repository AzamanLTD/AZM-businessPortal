/**
 * Paying by Azaman at the till: the sale is started on the server, its QR is
 * shown large with the amount, and the till asks every 2 seconds whether the
 * customer has paid from their Azaman cedi wallet. Paid shows who paid and
 * leads to the receipt; the cashier can cancel; a sale not paid in time
 * expires (the server sets `expiresAt`, 10 minutes).
 *
 * Stock is taken when the customer pays, not when the QR is shown.
 */
import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, Clock, X, AlertTriangle, RotateCcw } from 'lucide-react';
import { Button, Dialog, Spinner } from '@/components/instrument';
import { fmtCedi, toNumber } from '@/lib/commerceMoney';
import { POLL_MS, tillApi, tillRefusal, timeLeft } from '@/lib/tillPay';

const cedis = (n) => { const v = toNumber(n); return v === null ? '—' : fmtCedi(v); };

/**
 * @param {{ items: Array<{productId:string, quantity:number}>, idempotencyKey: string,
 *   onPaid: (sale:object) => void, onClose: (state:'cancelled'|'expired'|'closed') => void }} props
 */
export default function QrSaleDialog({ items, idempotencyKey, locationId = null, onPaid, onClose }) {
  const [sale, setSale] = useState(null);
  const [problem, setProblem] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [now, setNow] = useState(Date.now());
  const started = useRef(false);

  // Start the sale once (the key makes a repeat answer the same sale).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    tillApi.createQrSale({ items, idempotencyKey, ...(locationId ? { locationId } : {}) })
      .then((answer) => setSale(answer?.sale || null))
      .catch((err) => setProblem(tillRefusal(err)));
  }, [items, idempotencyKey, locationId]);

  // Ask every 2 seconds while the customer has not paid.
  const status = sale?.status;
  useEffect(() => {
    if (!sale?.id || status !== 'WAITING') return undefined;
    let stop = false;
    const timer = setInterval(async () => {
      try {
        const answer = await tillApi.qrSale(sale.id);
        if (!stop && answer?.sale) setSale((was) => ({ ...was, ...answer.sale }));
      } catch { /* the next ask tries again */ }
    }, POLL_MS);
    return () => { stop = true; clearInterval(timer); };
  }, [sale?.id, status]);

  // The clock on the screen.
  useEffect(() => {
    if (status !== 'WAITING') return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [status]);

  const cancel = async () => {
    if (!sale?.id) { onClose('closed'); return; }
    setCancelling(true);
    try {
      const answer = await tillApi.cancelQrSale(sale.id);
      setSale((was) => ({ ...was, ...(answer?.sale || { status: 'CANCELLED' }) }));
    } catch (err) {
      // Paid while the cashier pressed cancel: the next ask shows it.
      setProblem(err?.message || 'The sale could not be cancelled.');
    } finally { setCancelling(false); }
  };

  const amount = sale ? cedis(sale.amountGhs) : null;
  let body;
  if (problem && !sale) {
    body = (
      <div data-testid="qr-sale-refused" style={{ display: 'grid', gap: 14 }}>
        <div className="i-banner i-banner--stop" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} />
          <div className="i-banner__body">{problem}</div>
        </div>
        <Button size="lg" onClick={() => onClose('closed')}>Back to the cart</Button>
      </div>
    );
  } else if (!sale) {
    body = <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><Spinner /><p className="i-small">Starting the sale…</p></div>;
  } else if (status === 'PAID') {
    body = (
      <div data-testid="qr-sale-paid" style={{ display: 'grid', gap: 16, textAlign: 'center' }}>
        <CheckCircle2 size={56} strokeWidth={1.5} style={{ color: 'var(--go)', margin: '0 auto' }} />
        <div className="i-h2">Paid{sale.customerName ? ` by ${sale.customerName}` : ''}</div>
        <div className="i-num" style={{ fontSize: 30, fontWeight: 600, color: 'var(--text)' }}>{amount}</div>
        <p className="i-small" style={{ margin: 0 }}>{sale.orderRef} · paid from their Azaman wallet</p>
        <Button variant="primary" size="lg" icon={CheckCircle2} onClick={() => onPaid(sale)}>Show the receipt</Button>
      </div>
    );
  } else if (status === 'EXPIRED' || status === 'CANCELLED') {
    const expired = status === 'EXPIRED';
    body = (
      <div data-testid={expired ? 'qr-sale-expired' : 'qr-sale-cancelled'} style={{ display: 'grid', gap: 14, textAlign: 'center' }}>
        {expired ? <Clock size={44} strokeWidth={1.5} style={{ margin: '0 auto', color: 'var(--hold)' }} /> : <X size={44} strokeWidth={1.5} style={{ margin: '0 auto', color: 'var(--text-2)' }} />}
        <div className="i-h2">{expired ? 'The QR ran out of time' : 'Sale cancelled'}</div>
        <p className="i-text" style={{ margin: 0 }}>
          {expired
            ? 'The customer did not pay in time. Nothing was paid and no stock was taken. The cart is kept: start again when they are ready.'
            : 'Nothing was paid and no stock was taken. The cart is kept.'}
        </p>
        <Button size="lg" icon={RotateCcw} onClick={() => onClose(expired ? 'expired' : 'cancelled')}>Back to the cart</Button>
      </div>
    );
  } else {
    body = (
      <div data-testid="qr-sale-waiting" style={{ display: 'grid', gap: 16, textAlign: 'center' }}>
        <div>
          <div className="i-small">Ask the customer to scan with the Azaman app</div>
          <div className="i-num" data-testid="qr-sale-amount" style={{ fontSize: 34, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--text)', marginTop: 4 }}>{amount}</div>
        </div>
        <div style={{ background: '#fff', padding: 16, borderRadius: 16, justifySelf: 'center', lineHeight: 0 }}>
          <QRCodeSVG value={sale.qrText} size={280} level="M" marginSize={0} data-testid="qr-sale-code" aria-label={`QR code to pay ${amount}`} role="img" style={{ width: 'min(280px, 64vw)', height: 'auto' }} />
        </div>
        <div className="i-small" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <Spinner size={14} /> Waiting for the customer to pay · <span className="i-num" data-testid="qr-sale-clock">{timeLeft(sale.expiresAt, now)}</span> left
        </div>
        <p className="i-small" style={{ margin: 0 }}>{sale.orderRef}</p>
        {problem && <p role="alert" className="i-small" style={{ margin: 0, color: 'var(--stop)' }}>{problem}</p>}
        <Button variant="ghost" size="lg" busy={cancelling} onClick={cancel}>Cancel the sale</Button>
      </div>
    );
  }
  return (
    // The cashier closes it on purpose: a tap beside it does nothing.
    <Dialog open onClose={() => {}} label="Pay with Azaman" width={440}>{body}</Dialog>
  );
}
