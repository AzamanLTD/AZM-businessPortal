/**
 * The order line: every tab being served, as a row of cards across the top
 * of the counter. A table that asked for the bill comes first.
 */
import { Tag, Skel, Empty } from '@/components/instrument';
import { Ban, Clock, CloudOff, Receipt } from 'lucide-react';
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
    return <div style={{ display: 'flex', gap: 12 }}>{[0, 1, 2].map((i) => <Skel key={i} h={124} style={{ flex: '0 0 240px', borderRadius: 'var(--r4)' }} />)}</div>;
  }
  // A refusal says why (src/lib/refusal.js): the tabs are refused to a
  // business that is not verified yet (dineInRoutes: kybGate), or to someone
  // without the dine-in right.
  const refusal = failed ? refusalWords(error, { right: 'restaurant.dinein.manage' }) : null;
  if (refusal) {
    return (
      <div data-testid={`order-line-${refusal.kind === 'right' ? 'refused' : refusal.kind}`} role="status" className="i-banner">
        <Ban size={18} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
        <div className="i-banner__body">
          <span className="i-banner__title">{refusal.kind === 'right' ? 'The open tabs are not open to you.' : refusal.title}</span> {refusal.body}
          {refusal.to && <> <Link to={refusal.to} className="i-link">Open verification</Link></>}
        </div>
      </div>
    );
  }
  if (failed) {
    return (
      <div data-testid="order-line-failed" role="status" className="i-banner">
        <CloudOff size={18} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
        <div className="i-banner__body">
          <span className="i-banner__title">The open tabs could not be loaded.</span> Nothing here means "not known", not "no tabs". Refresh to try again.
        </div>
      </div>
    );
  }
  if (!tabs.length) {
    return (
      <div data-testid="order-line-empty" className="i-card">
        <Empty icon={Receipt} title="No tabs are open" body="Open one for a guest to start taking their order." />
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
            className="i-card i-counter-tab"
            style={{
              flex: '0 0 240px', scrollSnapAlign: 'start', textAlign: 'left', font: 'inherit', color: 'var(--text)',
              padding: 16, borderRadius: 'var(--r4)', display: 'flex', flexDirection: 'column', gap: 10,
              ...(selected ? { borderColor: 'var(--accent-ink)', outline: '1px solid var(--accent-ink)', outlineOffset: -2, background: 'var(--accent-soft)' } : null),
            }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
              <span style={{ font: '600 15px/1.3 var(--font)', color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tableName(tab, tableLabels)}</span>
              <span className="i-num" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)', flex: 'none' }}>{amountOf(tab)}</span>
            </div>
            <div className="i-small" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {tab.customer?.username ? `@${tab.customer.username}` : 'Guest'} · <span className="i-num">{count}</span> item{count === 1 ? '' : 's'}
              </span>
              {mins != null && <span className="i-num" style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={14} strokeWidth={1.75} />{mins} min</span>}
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
