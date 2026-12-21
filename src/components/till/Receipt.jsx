/**
 * The receipt for a till sale: the server's own figures, nothing worked out
 * here. It is drawn only for an answer that names an order.
 */
import { CheckCircle2, Printer } from 'lucide-react';

import { Button, Dialog } from '@/components/instrument';
import { money } from '@/lib/counterModel';

const row = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5 };

export default function Receipt({ sale, businessName, onClose }) {
  if (!sale) return null;
  const m = (v) => money(v, sale.currency);
  return (
    <Dialog open onClose={onClose} title="Sale recorded" width={400}>
      <div data-testid="till-receipt" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 650, color: 'var(--text)' }}>
          <CheckCircle2 size={18} color="var(--go)" /> {businessName || 'Receipt'}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
          {sale.orderRef ? `${sale.orderRef} · ` : ''}{new Date().toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })} · Cash
        </div>
        {sale.replayed && (
          <div data-testid="till-receipt-replayed" style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
            This sale was already recorded. This is its receipt; it was not recorded again.
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
          {sale.lines.map((line, i) => (
            <div key={`${line.productId}-${i}`} style={row}>
              <span style={{ color: 'var(--text)' }}><span className="i-num" style={{ color: 'var(--text-3)' }}>{line.quantity}×</span> {line.name}</span>
              <span className="i-num">{m(line.total)}</span>
            </div>
          ))}
        </div>
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {sale.subtotal != null && <div style={row}><span style={{ color: 'var(--text-2)' }}>Subtotal</span><span className="i-num">{m(sale.subtotal)}</span></div>}
          {sale.tax != null && <div style={row}><span style={{ color: 'var(--text-2)' }}>Tax</span><span className="i-num">{m(sale.tax)}</span></div>}
          <div style={{ ...row, fontSize: 16, fontWeight: 700, color: 'var(--text)' }}><span>Total</span><span className="i-num" data-testid="till-receipt-total">{m(sale.total)}</span></div>
          {sale.cash != null && <div style={row}><span style={{ color: 'var(--text-2)' }}>Cash</span><span className="i-num">{m(sale.cash)}</span></div>}
        </div>
        <div style={{ ...row, padding: 12, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)', fontWeight: 700, fontSize: 16 }}>
          <span>Change to give</span><span className="i-num" data-testid="till-receipt-change">{m(sale.change)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" icon={Printer} onClick={() => window.print()}>Print</Button>
          <Button variant="primary" onClick={onClose} data-testid="till-receipt-done">Done</Button>
        </div>
      </div>
    </Dialog>
  );
}
