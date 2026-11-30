/**
 * The order line: every tab being served, as a row of cards across the top
 * of the counter. A table that asked for the bill comes first.
 */
import { Tag, Skel } from '@/components/instrument';
import { Clock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { refusalWords } from '@/lib/refusal';

import { money, minutesOpen, tabCurrency, tabState, tabSubtotal, tableName, toMinor } from '@/lib/counterModel';

const STATE = {
  ASKED: { tone: 'hold', label: 'Asked for the bill' },
  BILL_SENT: { tone: 'neutral', label: 'Bill sent to their app' },
  OPEN: { tone: 'go', label: 'Being served' },
  DONE: { tone: 'neutral', label: 'Closed' },
};

/** What the card shows as the tab's amount: the server's total once it has one, else the lines so far. */
function amountOf(tab) {
  const currency = tabCurrency(tab);
  const total = currency === 'GHS' ? toMinor(tab.grandTotalGhs, 'GHS') : toMinor(tab.grandTotalUsdc, 'USDC');
  return money(total && total > 0n ? total : tabSubtotal(tab), currency);
}

export default function OrderLine({ tabs, selectedId, onSelect, loading, failed, error, now, tableLabels }) {
  if (loading) {
    return <div style={{ display: 'flex', gap: 12 }}>{[0, 1, 2].map((i) => <Skel key={i} h={104} style={{ flex: '0 0 220px' }} />)}</div>;
  }
  // A refusal says why (src/lib/refusal.js): the tabs are refused to a
  // business that is not verified yet (dineInRoutes: kybGate), or to someone
  // without the dine-in right.
  const refusal = failed ? refusalWords(error, { right: 'restaurant.dinein.manage' }) : null;
  if (refusal) {
    return (
      <div data-testid={`order-line-${refusal.kind === 'right' ? 'refused' : refusal.kind}`} role="status"
        style={{ padding: '14px 16px', borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 13, color: 'var(--text-2)' }}>
        <strong style={{ color: 'var(--text)' }}>{refusal.kind === 'right' ? 'The open tabs are not open to you.' : refusal.title}</strong> {refusal.body}
        {refusal.to && <> <Link to={refusal.to} style={{ color: 'var(--accent-ink)' }}>Open verification</Link></>}
      </div>
    );
  }
  if (failed) {
    return (
      <div data-testid="order-line-failed" role="status"
        style={{ padding: '14px 16px', borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 13, color: 'var(--text-2)' }}>
        <strong style={{ color: 'var(--text)' }}>The open tabs could not be loaded.</strong> Nothing here means "not known", not "no tabs". Refresh to try again.
      </div>
    );
  }
  if (!tabs.length) {
    return (
      <div data-testid="order-line-empty"
        style={{ padding: '18px 16px', borderRadius: 'var(--r4)', border: '1px dashed var(--line-firm)', fontSize: 13, color: 'var(--text-3)' }}>
        No tabs are open. Open one for a guest to start taking their order.
      </div>
    );
  }
  return (
    <div data-testid="order-line" role="list" aria-label="Open tabs"
      style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 4, scrollSnapType: 'x proximity' }}>
      {tabs.map((tab) => {
        const state = STATE[tabState(tab)];
        const selected = tab.id === selectedId;
        const mins = minutesOpen(tab, now);
        const count = (tab.items || []).reduce((n, i) => n + (i.quantity || 0), 0);
        return (
          <button key={tab.id} type="button" role="listitem" data-testid={`tab-card-${tab.id}`}
            aria-pressed={selected} onClick={() => onSelect(tab.id)}
            className="i-counter-tab"
            style={{
              flex: '0 0 228px', scrollSnapAlign: 'start', textAlign: 'left', cursor: 'pointer',
              padding: 14, borderRadius: 'var(--r4)', background: 'var(--surface)',
              border: selected ? '1.5px solid var(--text)' : '1px solid var(--line)',
              boxShadow: selected ? 'var(--d2)' : 'none', display: 'flex', flexDirection: 'column', gap: 10,
            }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 650, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tableName(tab, tableLabels)}</span>
              <span className="i-num" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', flex: 'none' }}>{amountOf(tab)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: 'var(--text-3)' }}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {tab.customer?.username ? `@${tab.customer.username}` : 'Guest'} · {count} item{count === 1 ? '' : 's'}
              </span>
              {mins != null && <span style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={11} />{mins} min</span>}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Tag tone={state.tone}>{state.label}</Tag>
              <Tag tone="neutral">{tabCurrency(tab) === 'GHS' ? 'Cash' : 'Pays in app'}</Tag>
            </div>
          </button>
        );
      })}
    </div>
  );
}
