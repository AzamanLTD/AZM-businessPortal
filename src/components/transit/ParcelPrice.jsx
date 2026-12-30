/**
 * What a parcel costs to send, in cedis. A parcel written down before prices
 * were kept in cedis has none: it shows a dash, and whoever may manage cargo
 * can give it one (PATCH /api/business-os/transit/cargo/:id { priceGhs }).
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Dialog, Input } from '@/components/instrument';
import { FormProblem } from '@/components/transit/TransitBits';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { canPriceParcel, saveParcelPrice } from '@/lib/parcelStep';
import { cediAmount, ghs } from '@/lib/transitView';
import { toast } from '@/lib/toast';

export const PRICE_PROBLEM = 'The price is an amount in cedis, such as 25 or 25.50. Write 0 if it travels free.';

export default function ParcelPrice({ parcel, businessId, mayManage, onSaved }) {
  const { user, bizProfile, isAdminView } = useAuth();
  const eligible = mayManage && !isAdminView && user?.id && businessId === bizProfile?.id && canPriceParcel(parcel, businessId);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span className="i-num" style={{ color: 'var(--text)', fontWeight: 500 }}>{ghs(parcel.priceGhs)}</span>
      {eligible && <GrantedEditor
        key={JSON.stringify([user.id, businessId, parcel.id, parcel.transitTripId, parcel.waybillNumber, parcel.status, parcel.updatedAt])}
        parcel={parcel} onSaved={onSaved}
      />}
    </span>
  );
}

function GrantedEditor(props) {
  const { status, hasPermission } = usePermission();
  if (status !== 'resolved' || !hasPermission('transit.cargo.manage')) return null;
  return <PriceEditor {...props} />;
}

function PriceEditor({ parcel, onSaved }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkOnly, setCheckOnly] = useState(false);
  const [locked, setLocked] = useState(false);
  const pending = useRef(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);

  const show = () => {
    if (!checkOnly) {
      setText('');
      setProblem('');
    }
    setOpen(true);
  };

  const save = async (event) => {
    event.preventDefault();
    if (locked || pending.current || !open) return;
    const priceGhs = cediAmount(text, { allowZero: true });
    if (priceGhs === null) { setProblem(PRICE_PROBLEM); return; }
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setProblem('');
    const result = await saveParcelPrice(parcel, parcel.businessProfileId, priceGhs, checkOnly, request.signal);
    if (request.signal.aborted) return;
    pending.current = null;
    setBusy(false);
    if (!result.saved) {
      setProblem(result.problem);
      setCheckOnly(!result.retry);
      if (result.denied) {
        setLocked(true);
        setText('');
      }
      return;
    }
    setLocked(true);
    setOpen(false);
    toast.go(checkOnly ? 'The station record confirms this price.' : 'Price saved');
    onSaved?.();
  };

  return (
    <>
      {!locked && <Button size="xs" variant="ghost" aria-label={`Set the price of ${parcel.description}`} onClick={show}>Set price</Button>}
      <Dialog open={open} onClose={busy ? undefined : () => setOpen(false)} title="Parcel price" width={400}>
        <form onSubmit={save} style={{ display: 'grid', gap: 14 }}>
          <p className="i-text" style={{ margin: 0, overflowWrap: 'anywhere' }}>{parcel.description}, from {parcel.senderName} to {parcel.receiverName}.</p>
          {problem && <FormProblem>{problem}</FormProblem>}
          {!locked && <Input label="Price (GHS)" inputMode="decimal" autoComplete="off" disabled={busy || checkOnly} value={text} onChange={(e) => setText(e.target.value)} />}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
            {!locked && <Button type="submit" variant="primary" busy={busy}>{checkOnly ? 'Check parcel' : 'Save price'}</Button>}
          </div>
        </form>
      </Dialog>
    </>
  );
}
