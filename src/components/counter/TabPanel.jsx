/**
 * The ticket: the tab picked from the order line.
 *
 * It keeps two things apart, because they are different facts:
 *   - "On the tab": what the server holds. This is what the guest owes.
 *   - "This round": what the person at the counter has tapped and not yet
 *     added. Nothing here is owed, or cooked, until it is added.
 *
 * How it is paid follows the tab's currency: a cedi tab is closed with cash
 * here; an older in-app tab's bill is sent to the guest's app. Every figure
 * is in cedis (an in-app tab's at the server rate, marked ≈).
 *
 * Beside the menu it fills the height: its lines scroll and what is due and
 * what to do next stay at its foot. On a phone it is held at the bottom of
 * the screen, and its lines fold away until asked for.
 */
import { useState } from 'react';
import { Banknote, ChefHat, ChevronDown, ChevronUp, CloudOff, Minus, Plus, Receipt, Send, Smartphone, Trash2 } from '@/components/icons';

import { Button, Tag, Skel, Empty } from '@/components/instrument';
import {
  estimateTax, isWalkIn, money, roundSubtotal, tabCurrency, tabState, tabSubtotal, tabTitle, toMinor,
} from '@/lib/counterModel';
import { useCediRate } from '@/lib/CediRate';

const step = { width: 'var(--h-md)', height: 'var(--h-md)', padding: 0 };

/** What is due, said large: the figure the person at the counter reads out. */
function DueRow({ label, children, testId }) {
  return (
    <div className="pos-ticket__due">
      <span className="i-h3">{label}</span>
      <span className="pos-ticket__due-fig i-num" data-testid={testId}>{children}</span>
    </div>
  );
}

function Row({ label, children, testId }) {
  return (
    <div className="pos-ticket__row">
      <span className="i-text">{label}</span>
      <span className="pos-ticket__fig i-num" data-testid={testId}>{children}</span>
    </div>
  );
}

export default function TabPanel({
  tab, loading, failed, round, note, onNote, onQuantity, onClearRound,
  taxPreset, can, busy, onAdd, onCash, onSendBill, onNew, tableLabels, room = 'mid',
}) {
  const { rate } = useCediRate();
  // On a phone the lines fold away under the ticket's head until asked for.
  const [open, setOpen] = useState(false);
  const folded = room === 'narrow' && !open;

  if (!tab && !loading && !failed) {
    return (
      <aside data-testid="tab-panel-empty" aria-label="Order" className="i-card pos-ticket" style={{ justifyContent: 'center', minHeight: 240 }}>
        <Empty icon={Receipt} title="No tab picked"
          body="Pick a tab from the line above to add to it, or open one for a new guest."
          action={can.manage ? <Button variant="primary" icon={Plus} onClick={onNew}>Open a tab</Button> : undefined} />
      </aside>
    );
  }
  if (loading) {
    return <aside aria-label="Order" className="i-card pos-ticket" style={{ padding: 18, gap: 12 }}><Skel h={28} /><Skel h={120} /><Skel h={80} /></aside>;
  }
  if (failed || !tab) {
    return (
      <aside data-testid="tab-panel-failed" aria-label="Order" role="status" className="i-card pos-ticket" style={{ justifyContent: 'center', minHeight: 240 }}>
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
  const isOpen = tab.status === 'OPEN';
  const items = tab.items || [];
  const onTab = tabSubtotal(tab);
  const thisRound = roundSubtotal(round, currency);
  const tax = currency === 'GHS' ? estimateTax(onTab, taxPreset) : null;
  const due = tax == null ? onTab : onTab + tax;
  const roundCount = round.reduce((n, l) => n + l.quantity, 0);
  const lineCount = items.reduce((n, i) => n + (i.quantity || 0), 0);
  const named = tabTitle(tab, tableLabels);

  return (
    <aside data-testid="tab-panel" aria-label="Order" className="i-card pos-ticket" data-held={room === 'narrow' ? '' : undefined}>
      <header className="pos-ticket__head">
        <div className="pos-ticket__title">
          <h2 className="i-h2" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{named.title}</h2>
          <span className="i-small" style={{ flex: 'none', maxWidth: '50%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{named.who}</span>
        </div>
        <div className="pos-ticket__tags">
          <Tag tone="neutral">{currency === 'GHS' ? (isWalkIn(tab) ? 'Walk-in, cash in cedis' : 'Cash, in cedis') : 'Pays in the Azaman app'}</Tag>
          {state === 'ASKED' && <Tag tone="hold">Asked for the bill</Tag>}
          {state === 'BILL_SENT' && <Tag tone="neutral">Bill sent</Tag>}
          <Button variant="ghost" size="sm" className="pos-ticket__toggle" icon={folded ? ChevronUp : ChevronDown}
            aria-expanded={!folded} onClick={() => setOpen((v) => !v)} style={{ marginLeft: 'auto' }}>
            {folded ? `Show ${lineCount + roundCount} line${lineCount + roundCount === 1 ? '' : 's'}` : 'Fold'}
          </Button>
        </div>
      </header>

      <div className="pos-ticket__scroll" hidden={folded}>
        <section aria-label="On the tab">
          <p className="i-caption" style={{ marginBottom: 10 }}>On the tab</p>
          {items.length === 0 ? (
            <div data-testid="tab-no-items" className="i-muted">Nothing yet.</div>
          ) : (
            <div className="pos-ticket__lines">
              {items.map((item) => (
                <div key={item.id} className="pos-ticket__row" data-testid={`tab-line-${item.id}`}>
                  <span style={{ color: 'var(--text)', minWidth: 0 }}><span className="i-num" style={{ color: 'var(--text-3)' }}>{item.quantity}×</span> {item.name}</span>
                  <span className="pos-ticket__fig i-num">
                    {money(currency === 'GHS' ? toMinor(item.lineTotalGhs, 'GHS') : toMinor(item.lineTotalUsdc, 'USDC'), currency, rate)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {isOpen && round.length > 0 && (
          <section aria-label="This round" data-testid="tab-round" className="pos-round">
            <div className="pos-round__head">
              <span className="i-caption">This round · not added yet</span>
              <Button variant="ghost" size="sm" icon={Trash2} onClick={onClearRound} aria-label="Clear this round">Clear</Button>
            </div>
            {round.map((line) => (
              <div key={line.productId} className="pos-round__line" data-testid={`round-line-${line.productId}`}>
                <span className="pos-round__name">{line.name}</span>
                <span className="pos-round__step">
                  <Button iconOnly icon={Minus} aria-label={`One fewer ${line.name}`} onClick={() => onQuantity(line.productId, line.quantity - 1)} style={step} />
                  <span className="i-num" style={{ minWidth: 24, textAlign: 'center', fontWeight: 600, color: 'var(--text)' }}>{line.quantity}</span>
                  <Button iconOnly icon={Plus} aria-label={`One more ${line.name}`} onClick={() => onQuantity(line.productId, line.quantity + 1)} disabled={line.quantity >= 50} style={step} />
                </span>
                <span className="pos-ticket__fig i-num" style={{ minWidth: 72, textAlign: 'right' }}>{money(line.unit * BigInt(line.quantity), currency, rate)}</span>
              </div>
            ))}
            {can.kitchen && (
              <input className="i-input" value={note} onChange={(e) => onNote(e.target.value)} maxLength={500}
                placeholder="Note for the kitchen (no onions, allergy…)" aria-label="Note for the kitchen"
                style={{ height: 'var(--h-lg)', background: 'var(--surface)' }} />
            )}
          </section>
        )}
      </div>

      <footer className="pos-ticket__foot">
        <Row label="On the tab" testId="tab-subtotal">{money(onTab, currency, rate)}</Row>
        {isOpen && round.length > 0 && <Row label="This round" testId="round-subtotal">{money(thisRound, currency, rate)}</Row>}
        {/* What is due is worked out on what is ON the tab, so it is shown once
            the round has been added: beside an unadded round it would look
            like a total that leaves the round out. */}
        {currency === 'GHS' && isOpen && items.length > 0 && round.length === 0 && (
          <>
            <Row label={tax == null ? 'Tax' : `Tax${taxPreset?.name ? ` (${taxPreset.name})` : ''}, estimated`} testId="tab-tax">
              {tax == null ? 'added when closed' : money(tax, currency, rate)}
            </Row>
            <DueRow label={tax == null ? 'Due before tax' : 'Due'} testId="tab-due">{money(due, currency, rate)}</DueRow>
          </>
        )}
        {state === 'BILL_SENT' && (
          <>
            <Row label="Tax">{money(toMinor(tab.taxTotalUsdc, 'USDC'), 'USDC', rate)}</Row>
            <DueRow label="Bill" testId="tab-bill">{money(toMinor(tab.grandTotalUsdc, 'USDC'), 'USDC', rate)}</DueRow>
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

        {isOpen && can.manage && round.length > 0 && (
          <div className="pos-ticket__actions">
            {can.kitchen && (
              <Button variant="primary" size="lg" icon={ChefHat} busy={busy.adding} onClick={() => onAdd({ kitchen: true })} style={{ flex: '1 1 180px' }} data-testid="add-and-send">
                Add {roundCount} and send to kitchen
              </Button>
            )}
            <Button variant={can.kitchen ? 'default' : 'primary'} size="lg" icon={Send} busy={busy.adding} onClick={() => onAdd({ kitchen: false })} style={{ flex: can.kitchen ? '0 1 auto' : '1 1 120px' }} data-testid="add-only">
              {can.kitchen ? 'Add only' : `Add ${roundCount} to the tab`}
            </Button>
          </div>
        )}

        {isOpen && round.length === 0 && items.length > 0 && currency === 'GHS' && (
          can.cash ? (
            <Button variant="primary" size="lg" icon={Banknote} onClick={onCash} data-testid="close-with-cash" style={{ marginTop: 4 }}>Take cash and close</Button>
          ) : (
            <div data-testid="cash-not-allowed" className="i-small">
              Taking payment needs the right to manage orders. Ask whoever runs the till.
            </div>
          )
        )}
        {isOpen && round.length === 0 && items.length > 0 && currency === 'USDC' && can.manage && (
          <Button variant="primary" size="lg" icon={Smartphone} busy={busy.billing} onClick={onSendBill} data-testid="send-bill" style={{ marginTop: 4 }}>Send the bill to their app</Button>
        )}
        {isOpen && round.length === 0 && items.length === 0 && (
          <div className="i-small">Tap items on the menu to start this tab's first round.</div>
        )}
      </footer>
    </aside>
  );
}
