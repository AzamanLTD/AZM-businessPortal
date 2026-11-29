/**
 * The order panel: the tab picked from the order line.
 *
 * It keeps two things apart, because they are different facts:
 *   - "On the tab": what the server holds. This is what the guest owes.
 *   - "This round": what the person at the counter has tapped and not yet
 *     added. Nothing here is owed, or cooked, until it is added.
 *
 * How it is paid follows the tab's currency: a cedi tab is closed with cash
 * here; a USDC tab's bill is sent to the guest's app.
 */
import { Banknote, ChefHat, Minus, Plus, Send, Smartphone, Trash2 } from 'lucide-react';

import { Button, Tag, Skel } from '@/components/instrument';
import {
  estimateTax, money, roundSubtotal, tabCurrency, tabState, tabSubtotal, tableName, toMinor,
} from '@/lib/counterModel';

const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 13 };
const eyebrow = { fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-3)', fontWeight: 600 };
const shell = {
  borderRadius: 'var(--r5)', background: 'var(--surface)', border: '1px solid var(--line)',
  display: 'flex', flexDirection: 'column', minHeight: 320, overflow: 'hidden',
};

function Lines({ children }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{children}</div>;
}

export default function TabPanel({
  tab, loading, failed, round, note, onNote, onQuantity, onClearRound,
  taxPreset, can, busy, onAdd, onCash, onSendBill, onNew, tableLabels,
}) {
  if (!tab && !loading && !failed) {
    return (
      <aside data-testid="tab-panel-empty" aria-label="Order" style={{ ...shell, alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', gap: 10 }}>
        <div style={{ fontSize: 15, fontWeight: 650, color: 'var(--text)' }}>No tab picked</div>
        <div style={{ fontSize: 13, color: 'var(--text-3)', maxWidth: 260 }}>Pick a tab from the line above to add to it, or open one for a new guest.</div>
        {can.manage && <Button variant="primary" size="sm" icon={Plus} onClick={onNew}>Open a tab</Button>}
      </aside>
    );
  }
  if (loading) return <aside aria-label="Order" style={{ ...shell, padding: 16, gap: 12 }}><Skel h={28} /><Skel h={120} /><Skel h={80} /></aside>;
  if (failed || !tab) {
    return (
      <aside data-testid="tab-panel-failed" aria-label="Order" role="status" style={{ ...shell, padding: 20, fontSize: 13, color: 'var(--text-2)' }}>
        <strong style={{ color: 'var(--text)' }}>This tab could not be loaded.</strong>
        <span style={{ marginTop: 6 }}>Nothing was changed. Pick it again from the line above.</span>
      </aside>
    );
  }

  const currency = tabCurrency(tab);
  const state = tabState(tab);
  const open = tab.status === 'OPEN';
  const items = tab.items || [];
  const onTab = tabSubtotal(tab);
  const thisRound = roundSubtotal(round, currency);
  const tax = currency === 'GHS' ? estimateTax(onTab, taxPreset) : null;
  const due = tax == null ? onTab : onTab + tax;
  const roundCount = round.reduce((n, l) => n + l.quantity, 0);

  return (
    <aside data-testid="tab-panel" aria-label="Order" style={shell}>
      <header style={{ padding: '16px 16px 12px', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text)' }}>{tableName(tab, tableLabels)}</h2>
          <span style={{ fontSize: 12.5, color: 'var(--text-3)' }}>{tab.customer?.username ? `@${tab.customer.username}` : 'Guest'}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          <Tag tone={currency === 'GHS' ? 'go' : 'neutral'}>{currency === 'GHS' ? 'Cash, in cedis' : 'Pays in the Azaman app'}</Tag>
          {state === 'ASKED' && <Tag tone="hold">Asked for the bill</Tag>}
          {state === 'BILL_SENT' && <Tag tone="neutral">Bill sent</Tag>}
        </div>
      </header>

      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16, flex: 1, overflowY: 'auto' }}>
        <section aria-label="On the tab">
          <div style={{ ...eyebrow, marginBottom: 8 }}>On the tab</div>
          {items.length === 0 ? (
            <div data-testid="tab-no-items" style={{ fontSize: 13, color: 'var(--text-3)' }}>Nothing yet.</div>
          ) : (
            <Lines>
              {items.map((item) => (
                <div key={item.id} style={row} data-testid={`tab-line-${item.id}`}>
                  <span style={{ color: 'var(--text)', minWidth: 0 }}><span className="i-num" style={{ color: 'var(--text-3)' }}>{item.quantity}×</span> {item.name}</span>
                  <span className="i-num" style={{ color: 'var(--text)', flex: 'none' }}>
                    {money(currency === 'GHS' ? toMinor(item.lineTotalGhs, 'GHS') : toMinor(item.lineTotalUsdc, 'USDC'), currency)}
                  </span>
                </div>
              ))}
            </Lines>
          )}
        </section>

        {open && round.length > 0 && (
          <section aria-label="This round" data-testid="tab-round"
            style={{ padding: 12, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={eyebrow}>This round · not added yet</span>
              <button type="button" onClick={onClearRound} aria-label="Clear this round"
                style={{ background: 'none', border: 0, cursor: 'pointer', color: 'var(--text-3)', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                <Trash2 size={12} /> Clear
              </button>
            </div>
            <Lines>
              {round.map((line) => (
                <div key={line.productId} style={{ ...row, alignItems: 'center' }} data-testid={`round-line-${line.productId}`}>
                  <span style={{ color: 'var(--text)', minWidth: 0, flex: 1 }}>{line.name}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none' }}>
                    <button type="button" aria-label={`One fewer ${line.name}`} onClick={() => onQuantity(line.productId, line.quantity - 1)}
                      style={{ width: 24, height: 24, borderRadius: 999, border: '1px solid var(--line-firm)', background: 'var(--surface)', display: 'grid', placeItems: 'center', cursor: 'pointer', color: 'var(--text)' }}><Minus size={12} /></button>
                    <span className="i-num" style={{ minWidth: 16, textAlign: 'center', fontWeight: 650 }}>{line.quantity}</span>
                    <button type="button" aria-label={`One more ${line.name}`} onClick={() => onQuantity(line.productId, line.quantity + 1)} disabled={line.quantity >= 50}
                      style={{ width: 24, height: 24, borderRadius: 999, border: '1px solid var(--line-firm)', background: 'var(--surface)', display: 'grid', placeItems: 'center', cursor: 'pointer', color: 'var(--text)' }}><Plus size={12} /></button>
                  </span>
                  <span className="i-num" style={{ color: 'var(--text)', flex: 'none', minWidth: 76, textAlign: 'right' }}>{money(line.unit * BigInt(line.quantity), currency)}</span>
                </div>
              ))}
            </Lines>
            {can.kitchen && (
              <input className="i-input" value={note} onChange={(e) => onNote(e.target.value)} maxLength={500}
                placeholder="Note for the kitchen (no onions, allergy…)" aria-label="Note for the kitchen"
                style={{ marginTop: 10, height: 'var(--h-lg)' }} />
            )}
          </section>
        )}
      </div>

      <footer style={{ padding: 16, borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={row}><span style={{ color: 'var(--text-2)' }}>On the tab</span><span className="i-num" data-testid="tab-subtotal">{money(onTab, currency)}</span></div>
        {open && round.length > 0 && (
          <div style={row}><span style={{ color: 'var(--text-2)' }}>This round</span><span className="i-num" data-testid="round-subtotal">{money(thisRound, currency)}</span></div>
        )}
        {/* What is due is worked out on what is ON the tab, so it is shown once
            the round has been added: beside an unadded round it would look
            like a total that leaves the round out. */}
        {currency === 'GHS' && open && items.length > 0 && round.length === 0 && (
          <>
            <div style={row}>
              <span style={{ color: 'var(--text-2)' }}>{tax == null ? 'Tax' : `Tax${taxPreset?.name ? ` (${taxPreset.name})` : ''}, estimated`}</span>
              <span className="i-num" data-testid="tab-tax">{tax == null ? 'added when closed' : money(tax, currency)}</span>
            </div>
            <div style={{ ...row, fontSize: 15, fontWeight: 700, color: 'var(--text)', paddingTop: 8, borderTop: '1px solid var(--line)' }}>
              <span>{tax == null ? 'Due before tax' : 'Due'}</span><span className="i-num" data-testid="tab-due">{money(due, currency)}</span>
            </div>
          </>
        )}
        {state === 'BILL_SENT' && (
          <>
            <div style={row}><span style={{ color: 'var(--text-2)' }}>Tax</span><span className="i-num">{money(toMinor(tab.taxTotalUsdc, 'USDC'), 'USDC')}</span></div>
            <div style={{ ...row, fontSize: 15, fontWeight: 700, color: 'var(--text)', paddingTop: 8, borderTop: '1px solid var(--line)' }}>
              <span>Bill</span><span className="i-num" data-testid="tab-bill">{money(toMinor(tab.grandTotalUsdc, 'USDC'), 'USDC')}</span>
            </div>
            <div data-testid="tab-awaiting-app" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
              The bill is in the guest's Azaman app. This tab closes when they pay it there.
            </div>
          </>
        )}

        {state === 'DONE' && (
          <div data-testid="tab-done" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
            {tab.status === 'PAID' || tab.status === 'CLOSED' ? 'This tab is paid and closed.' : 'This tab is closed.'}
          </div>
        )}

        {open && can.manage && round.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {can.kitchen && (
              <Button variant="primary" icon={ChefHat} busy={busy.adding} onClick={() => onAdd({ kitchen: true })} style={{ flex: '1 1 160px' }} data-testid="add-and-send">
                Add {roundCount} and send to kitchen
              </Button>
            )}
            <Button variant={can.kitchen ? 'outline' : 'primary'} icon={Send} busy={busy.adding} onClick={() => onAdd({ kitchen: false })} style={{ flex: '1 1 120px' }} data-testid="add-only">
              {can.kitchen ? 'Add only' : `Add ${roundCount} to the tab`}
            </Button>
          </div>
        )}

        {open && round.length === 0 && items.length > 0 && currency === 'GHS' && (
          can.cash ? (
            <Button variant="primary" size="lg" icon={Banknote} onClick={onCash} data-testid="close-with-cash">Take cash and close</Button>
          ) : (
            <div data-testid="cash-not-allowed" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
              Taking payment needs the right to manage orders. Ask whoever runs the till.
            </div>
          )
        )}
        {open && round.length === 0 && items.length > 0 && currency === 'USDC' && can.manage && (
          <Button variant="primary" size="lg" icon={Smartphone} busy={busy.billing} onClick={onSendBill} data-testid="send-bill">Send the bill to their app</Button>
        )}
      </footer>
    </aside>
  );
}
