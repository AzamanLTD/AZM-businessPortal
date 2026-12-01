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
import { Banknote, ChefHat, CloudOff, Minus, Plus, Receipt, Send, Smartphone, Trash2 } from 'lucide-react';

import { Button, Tag, Skel, Empty } from '@/components/instrument';
import {
  estimateTax, money, roundSubtotal, tabCurrency, tabState, tabSubtotal, tableName, toMinor,
} from '@/lib/counterModel';

const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, font: '400 14px/1.45 var(--font)' };
const figure = { color: 'var(--text)', flex: 'none', whiteSpace: 'nowrap' };
const shell = { display: 'flex', flexDirection: 'column', minHeight: 320, overflow: 'hidden' };
const step = { width: 'var(--h-md)', height: 'var(--h-md)', padding: 0 };

function Lines({ children }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>;
}

/** What is due, said large: the figure the person at the counter reads out. */
function DueRow({ label, children, testId }) {
  return (
    <div style={{ ...row, alignItems: 'center', paddingTop: 10, borderTop: '1px solid var(--line)' }}>
      <span className="i-h3">{label}</span>
      <span className="i-num" data-testid={testId} style={{ ...figure, fontSize: 24, fontWeight: 600, letterSpacing: '-0.015em' }}>{children}</span>
    </div>
  );
}

export default function TabPanel({
  tab, loading, failed, round, note, onNote, onQuantity, onClearRound,
  taxPreset, can, busy, onAdd, onCash, onSendBill, onNew, tableLabels,
}) {
  if (!tab && !loading && !failed) {
    return (
      <aside data-testid="tab-panel-empty" aria-label="Order" className="i-card" style={{ ...shell, justifyContent: 'center' }}>
        <Empty icon={Receipt} title="No tab picked"
          body="Pick a tab from the line above to add to it, or open one for a new guest."
          action={can.manage ? <Button variant="primary" icon={Plus} onClick={onNew}>Open a tab</Button> : undefined} />
      </aside>
    );
  }
  if (loading) return <aside aria-label="Order" className="i-card" style={{ ...shell, padding: 20, gap: 12 }}><Skel h={28} /><Skel h={120} /><Skel h={80} /></aside>;
  if (failed || !tab) {
    return (
      <aside data-testid="tab-panel-failed" aria-label="Order" role="status" className="i-card" style={{ ...shell, justifyContent: 'center' }}>
        <div className="i-failed">
          <span className="i-failed__icon"><CloudOff size={22} strokeWidth={1.75} /></span>
          <div className="i-failed__title">This tab could not be loaded.</div>
          <div className="i-failed__body">Nothing was changed. Pick it again from the line above.</div>
        </div>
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
    <aside data-testid="tab-panel" aria-label="Order" className="i-card" style={shell}>
      <header style={{ padding: '16px 20px 14px', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
          <h2 className="i-h2" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{tableName(tab, tableLabels)}</h2>
          <span className="i-small" style={{ flex: 'none' }}>{tab.customer?.username ? `@${tab.customer.username}` : 'Guest'}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
          <Tag tone="neutral">{currency === 'GHS' ? 'Cash, in cedis' : 'Pays in the Azaman app'}</Tag>
          {state === 'ASKED' && <Tag tone="hold">Asked for the bill</Tag>}
          {state === 'BILL_SENT' && <Tag tone="neutral">Bill sent</Tag>}
        </div>
      </header>

      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 18, flex: 1, overflowY: 'auto' }}>
        <section aria-label="On the tab">
          <p className="i-caption" style={{ marginBottom: 10 }}>On the tab</p>
          {items.length === 0 ? (
            <div data-testid="tab-no-items" className="i-muted">Nothing yet.</div>
          ) : (
            <Lines>
              {items.map((item) => (
                <div key={item.id} style={row} data-testid={`tab-line-${item.id}`}>
                  <span style={{ color: 'var(--text)', minWidth: 0 }}><span className="i-num" style={{ color: 'var(--text-3)' }}>{item.quantity}×</span> {item.name}</span>
                  <span className="i-num" style={figure}>
                    {money(currency === 'GHS' ? toMinor(item.lineTotalGhs, 'GHS') : toMinor(item.lineTotalUsdc, 'USDC'), currency)}
                  </span>
                </div>
              ))}
            </Lines>
          )}
        </section>

        {open && round.length > 0 && (
          <section aria-label="This round" data-testid="tab-round"
            style={{ padding: 14, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span className="i-caption">This round · not added yet</span>
              <Button variant="ghost" size="sm" icon={Trash2} onClick={onClearRound} aria-label="Clear this round">Clear</Button>
            </div>
            <Lines>
              {round.map((line) => (
                <div key={line.productId} style={{ ...row, alignItems: 'center' }} data-testid={`round-line-${line.productId}`}>
                  <span style={{ color: 'var(--text)', minWidth: 0, flex: 1 }}>{line.name}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flex: 'none' }}>
                    <Button iconOnly icon={Minus} aria-label={`One fewer ${line.name}`} onClick={() => onQuantity(line.productId, line.quantity - 1)} style={step} />
                    <span className="i-num" style={{ minWidth: 24, textAlign: 'center', fontWeight: 600, color: 'var(--text)' }}>{line.quantity}</span>
                    <Button iconOnly icon={Plus} aria-label={`One more ${line.name}`} onClick={() => onQuantity(line.productId, line.quantity + 1)} disabled={line.quantity >= 50} style={step} />
                  </span>
                  <span className="i-num" style={{ ...figure, minWidth: 80, textAlign: 'right' }}>{money(line.unit * BigInt(line.quantity), currency)}</span>
                </div>
              ))}
            </Lines>
            {can.kitchen && (
              <input className="i-input" value={note} onChange={(e) => onNote(e.target.value)} maxLength={500}
                placeholder="Note for the kitchen (no onions, allergy…)" aria-label="Note for the kitchen"
                style={{ marginTop: 12, height: 'var(--h-lg)' }} />
            )}
          </section>
        )}
      </div>

      <footer style={{ padding: 20, borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={row}><span className="i-text">On the tab</span><span className="i-num" style={figure} data-testid="tab-subtotal">{money(onTab, currency)}</span></div>
        {open && round.length > 0 && (
          <div style={row}><span className="i-text">This round</span><span className="i-num" style={figure} data-testid="round-subtotal">{money(thisRound, currency)}</span></div>
        )}
        {/* What is due is worked out on what is ON the tab, so it is shown once
            the round has been added: beside an unadded round it would look
            like a total that leaves the round out. */}
        {currency === 'GHS' && open && items.length > 0 && round.length === 0 && (
          <>
            <div style={row}>
              <span className="i-text">{tax == null ? 'Tax' : `Tax${taxPreset?.name ? ` (${taxPreset.name})` : ''}, estimated`}</span>
              <span className="i-num" style={figure} data-testid="tab-tax">{tax == null ? 'added when closed' : money(tax, currency)}</span>
            </div>
            <DueRow label={tax == null ? 'Due before tax' : 'Due'} testId="tab-due">{money(due, currency)}</DueRow>
          </>
        )}
        {state === 'BILL_SENT' && (
          <>
            <div style={row}><span className="i-text">Tax</span><span className="i-num" style={figure}>{money(toMinor(tab.taxTotalUsdc, 'USDC'), 'USDC')}</span></div>
            <DueRow label="Bill" testId="tab-bill">{money(toMinor(tab.grandTotalUsdc, 'USDC'), 'USDC')}</DueRow>
            <div data-testid="tab-awaiting-app" className="i-small">
              The bill is in the guest's Azaman app. This tab closes when they pay it there.
            </div>
          </>
        )}

        {state === 'DONE' && (
          <div data-testid="tab-done" className="i-small">
            {tab.status === 'PAID' || tab.status === 'CLOSED' ? 'This tab is paid and closed.' : 'This tab is closed.'}
          </div>
        )}

        {open && can.manage && round.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            {can.kitchen && (
              <Button variant="primary" size="lg" icon={ChefHat} busy={busy.adding} onClick={() => onAdd({ kitchen: true })} style={{ flex: '1 1 200px' }} data-testid="add-and-send">
                Add {roundCount} and send to kitchen
              </Button>
            )}
            <Button variant={can.kitchen ? 'default' : 'primary'} size="lg" icon={Send} busy={busy.adding} onClick={() => onAdd({ kitchen: false })} style={{ flex: '1 1 120px' }} data-testid="add-only">
              {can.kitchen ? 'Add only' : `Add ${roundCount} to the tab`}
            </Button>
          </div>
        )}

        {open && round.length === 0 && items.length > 0 && currency === 'GHS' && (
          can.cash ? (
            <Button variant="primary" size="lg" icon={Banknote} onClick={onCash} data-testid="close-with-cash" style={{ marginTop: 4 }}>Take cash and close</Button>
          ) : (
            <div data-testid="cash-not-allowed" className="i-small">
              Taking payment needs the right to manage orders. Ask whoever runs the till.
            </div>
          )
        )}
        {open && round.length === 0 && items.length > 0 && currency === 'USDC' && can.manage && (
          <Button variant="primary" size="lg" icon={Smartphone} busy={busy.billing} onClick={onSendBill} data-testid="send-bill" style={{ marginTop: 4 }}>Send the bill to their app</Button>
        )}
      </footer>
    </aside>
  );
}
