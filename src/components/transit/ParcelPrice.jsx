/**
 * What a parcel costs to send, in cedis. A parcel written down before prices
 * were kept in cedis has none: it shows a dash, and whoever may manage cargo
 * can give it one (PATCH /api/business-os/transit/cargo/:id { priceGhs }).
 */
import { useState } from 'react';
import { Button, Dialog, Input } from '@/components/instrument';
import { FormProblem } from '@/components/transit/TransitBits';
import { cargoApi } from '@/lib/marketplaceApi';
import { cediAmount, ghs, serverSaid } from '@/lib/transitView';
import { toast } from '@/lib/toast';

export const PRICE_PROBLEM = 'The price is an amount in cedis, such as 25 or 25.50. Write 0 if it travels free.';

const hasPrice = (parcel) => parcel.priceGhs !== null && parcel.priceGhs !== undefined && parcel.priceGhs !== '';

export default function ParcelPrice({ parcel, mayManage, onSaved }) {
  const [text, setText] = useState(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const known = hasPrice(parcel);

  const save = async (event) => {
    event.preventDefault();
    const priceGhs = cediAmount(text, { allowZero: true });
    if (priceGhs === null) { setProblem(PRICE_PROBLEM); return; }
    setBusy(true);
    setProblem('');
    try {
      await cargoApi.setPrice(parcel.id, priceGhs);
      toast.go('Price saved');
      setText(null);
      onSaved?.();
    } catch (err) {
      setProblem(serverSaid(err, 'The price could not be saved.'));
    }
    setBusy(false);
  };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span className="i-num" style={{ color: 'var(--text)', fontWeight: 500 }}>{ghs(parcel.priceGhs)}</span>
      {!known && mayManage && (
        <Button size="xs" variant="ghost" aria-label={`Set the price of ${parcel.description}`} onClick={() => { setText(''); setProblem(''); }}>Set price</Button>
      )}
      <Dialog open={text !== null} onClose={busy ? undefined : () => setText(null)} title="Parcel price" width={400}>
        <form onSubmit={save} style={{ display: 'grid', gap: 14 }}>
          <p className="i-text" style={{ margin: 0, overflowWrap: 'anywhere' }}>{parcel.description}, from {parcel.senderName} to {parcel.receiverName}.</p>
          {problem && <FormProblem>{problem}</FormProblem>}
          <Input label="Price (GHS)" inputMode="decimal" autoComplete="off" value={text ?? ''} onChange={(e) => setText(e.target.value)} />
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setText(null)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={busy}>Save price</Button>
          </div>
        </form>
      </Dialog>
    </span>
  );
}
