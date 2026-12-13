/**
 * The order line: every tab being served, as a row of cards across the top
 * of the counter. A table that asked for the bill comes first.
 */
import { Tag, Skel } from '@/components/instrument';
import { Ban, Clock, CloudOff, Receipt } from '@/components/icons';
import { Link } from 'react-router-dom';
import { refusalWords } from '@/lib/refusal';

import { useCediRate } from '@/lib/CediRate';
import { money, minutesOpen, tabCurrency, tabState, tabSubtotal, tabTitle, toMinor } from '@/lib/counterModel';

const STATE = {
  ASKED: { tone: 'hold', label: 'Asked for the bill' },
  BILL_SENT: { tone: 'neutral', label: 'Bill sent' },
  OPEN: { tone: 'go', label: 'Being served' },
  DONE: { tone: 'neutral', label: 'Closed' },
};

/** What the card shows as the tab's amount: the server's total once it has one, else the lines so far. */
function amountOf(tab, rate) {
  const currency = tabCurrency(tab);
  const total = currency === 'GHS' ? toMinor(tab.grandTotalGhs, 'GHS') : toMinor(tab.grandTotalUsdc, 'USDC');
  return money(total && total > 0n ? total : tabSubtotal(tab), currency, rate);
}

export default function OrderLine({ tabs, selectedId, onSelect, loading, failed, error, now, tableLabels }) {
  const { rate } = useCediRate();
  if (loading) {
    return <div className="pos-line">{[0, 1, 2].map((i) => <Skel key={i} h={92} style={{ flex: '0 0 216px', borderRadius: 'var(--r5)' }} />)}</div>;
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
      <div data-testid="order-line-empty" role="status" className="i-banner">
        <Receipt size={18} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
        <div className="i-banner__body">
          <span className="i-banner__title">No tabs are open.</span> Open one for a guest to start taking their order.
        </div>
      </div>
    );
  }
  return (
    <div data-testid="order-line" role="list" aria-label="Open tabs" className="pos-line">
      {tabs.map((tab) => {
        const state = STATE[tabState(tab)];
        const selected = tab.id === selectedId;
        const mins = minutesOpen(tab, now);
        const count = (tab.items || []).reduce((n, i) => n + (i.quantity || 0), 0);
        const named = tabTitle(tab, tableLabels);
        return (
          <button key={tab.id} type="button" role="listitem" data-testid={`tab-card-${tab.id}`}
            aria-pressed={selected} onClick={() => onSelect(tab.id)} className="pos-tab">
            <span className="pos-tab__top">
              <span className="pos-tab__name">{named.title}</span>
              <span className="pos-tab__amount i-num">{amountOf(tab, rate)}</span>
            </span>
            <span className="pos-tab__meta">
              <span>{named.who} · <span className="i-num">{count}</span> item{count === 1 ? '' : 's'}</span>
              {mins != null && <span className="pos-tab__time i-num"><Clock size={12} strokeWidth={1.75} />{mins} min</span>}
            </span>
            <span className="pos-tab__tags">
              <Tag tone={state.tone}>{state.label}</Tag>
              <span className="pos-tab__pay">{tabCurrency(tab) === 'GHS' ? 'Cash' : 'Pays in app'}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
