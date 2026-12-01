/**
 * Money: what came in, what went out, and where payouts go.
 *
 * One page with five addresses (its tabs): /finance (overview), /finance/pnl,
 * /finance/expenses, /finance/payouts, /finance/disputes. The tab is the
 * sheet's own address, so the menu, the tab bar and Back all agree.
 *
 * What it relies on, all of it the server's real answer:
 *   - dollars (USDC) and cedis are kept apart. The ledger, P&L, cash flow and
 *     dashboard are USDC; cedi takings (currency 'GHS') are reported by the
 *     P&L as `raw.current.nativeGhs`, in strings, and are shown in their own
 *     tiles and rows. The two are never added together.
 *   - the dashboard and the P&L answer `{ data: {...} }`.
 *   - the ledger's entries come from GET /ledger, not from /finance/expenses
 *     (which is a breakdown by category).
 *   - payout destinations belong to a person, not to the business.
 *
 * Two feeds the server on main cannot answer (escrow held and payroll owed:
 * businessOSRoutes.js:3828-3842 and :3904-3926 read a model and fields the
 * schema does not have; fixed on fix/portal-server-faults). The page asks
 * them correctly and says "Not available yet" rather than drawing a 0 until
 * the fix is live. Payroll owed is prepared payroll not yet paid; early
 * wages already drawn are paid, so they are shown beside it, not added in.
 */
import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banknote, Download, Plus, Receipt, RotateCcw, Scale, Shield, Trash2, Wallet,
} from 'lucide-react';

import { financeApi } from '@/lib/marketplaceApi';
import { orders as ordersApi } from '@/lib/api';
import { request } from '@/lib/apiCore';
import { useAuth } from '@/lib/AuthContext';
import {
  Button, Card, CardBody, Dialog, Empty, Failed, Input, PageHead, Progress, Select, Skel, StatCard, Switch, Tabs, Tag, Textarea,
} from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { toast } from '@/lib/toast';
import { dateOnly, dateTime, failure, ghs, money, num, read, said, usdc, useRights } from '@/lib/peopleKit';

// The parts of Money, each at its own address. The frame's top bar moves
// between them (src/lib/nav.js); the page names the one it is showing.
const TABS = [
  { value: 'overview', label: 'Money', to: '/finance', lede: 'What came in, what went out, and where payouts go.' },
  { value: 'pnl', label: 'Profit and loss', to: '/finance/pnl', lede: 'Income against costs for the period, in USDC, with cedis kept apart.' },
  { value: 'expenses', label: 'Expenses', to: '/finance/expenses', lede: 'Every entry in the books, and what you record by hand.' },
  { value: 'payouts', label: 'Payouts', to: '/finance/payouts', lede: 'Where the business is paid out, and when.' },
  { value: 'disputes', label: 'Disputes', to: '/finance/disputes', lede: 'Orders a customer has disputed, and where each stands.' },
];
const headOf = (tab) => TABS.find((t) => t.value === tab) || TABS[0];

/** The tab an address names. */
export function tabOf(pathname) {
  const last = String(pathname || '').replace(/\/+$/, '').split('/finance/')[1] || '';
  return TABS.find((t) => t.value === last)?.value || 'overview';
}

const RANGES = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }];

/** The ledger's types a person may record by hand, as the server's LedgerEntryType. */
const ENTRY_TYPES = [
  { value: 'EXPENSE', label: 'Expense' }, { value: 'INCOME', label: 'Income' }, { value: 'SUPPLIES', label: 'Supplies' },
  { value: 'UTILITIES', label: 'Utilities' }, { value: 'RENT', label: 'Rent' }, { value: 'AD_SPEND', label: 'Advertising' },
  { value: 'MAINTENANCE', label: 'Maintenance' }, { value: 'TAX', label: 'Tax' }, { value: 'REFUND', label: 'Refund' },
  { value: 'PENALTY', label: 'Penalty' }, { value: 'PAYROLL', label: 'Payroll' }, { value: 'OTHER', label: 'Other' },
];

/** A server code (DINE_IN_CASH) as words, in sentence case ("Dine in cash"). */
const codeWords = (s) => {
  const t = String(s || '').replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** What the ledger calls where an entry came from (sourceType), in words. */
const SOURCE_LABEL = {
  MANUAL: 'Entered by hand', POS_SALE: 'Till sale', DINE_IN_CASH: 'Table paid in cash', INVENTORY_RESTOCK: 'Stock bought',
  PAYROLL: 'Payroll', EWA: 'Early wage',
};
const sourceLabel = (s) => SOURCE_LABEL[s] || (s ? codeWords(s) : 'Entered by hand');

/**
 * A ledger category as words. The server writes some as codes (the till's
 * SALES, a restock's SUPPLIES, a cash-closed table's DINE_IN); a category a
 * person typed is shown as they typed it.
 */
const CATEGORY_WORDS = {
  ...Object.fromEntries(ENTRY_TYPES.map((t) => [t.value, t.label])),
  SALES: 'Sales', SUPPLIES: 'Supplies', DINE_IN: 'Dine-in',
};
const categoryWords = (c) => {
  const s = String(c || '');
  if (CATEGORY_WORDS[s]) return CATEGORY_WORDS[s];
  return /^[A-Z0-9]+(_[A-Z0-9]+)+$/.test(s) ? codeWords(s) : s;
};

/** Payout destination types the server accepts (payoutDestinationClassification.js). */
const PAYOUT_TYPES = [
  { value: 'MOMO', label: 'Mobile money (phone number)', crypto: false },
  { value: 'BINANCE_PAY_ID', label: 'Binance Pay ID', crypto: true },
  { value: 'TRC20', label: 'USDT on TRON (TRC20)', crypto: true },
  { value: 'ERC20', label: 'USDT on Ethereum (ERC20)', crypto: true },
  { value: 'BEP20', label: 'USDT on BNB Chain (BEP20)', crypto: true },
];
/** A destination's type, in words (a type from before the list, like BANK, as its own word). */
const payoutTypeWords = (t) => (t === 'MOMO' ? 'Mobile money' : PAYOUT_TYPES.find((p) => p.value === t)?.label || codeWords(t));

const WEEKDAYS = [
  { value: 1, label: 'Monday' }, { value: 2, label: 'Tuesday' }, { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' }, { value: 5, label: 'Friday' }, { value: 6, label: 'Saturday' },
];

// An amount below zero is drawn in --stop (its minus sign is already in the
// figure); an amount at or above zero is drawn plain.
const lossTone = (n) => (n < 0 ? 'stop' : undefined);
const negative = (n) => (num(n) < 0 ? { color: 'var(--stop)' } : undefined);
const daysBack = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

function downloadCsv(name, rows) {
  const text = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

/** A failed read, said as one: the right it needs when it was refused, else "could not be loaded". */
function ReadFailed({ error, what, right, onRetry, inline }) {
  const f = failure(error, { what, right });
  return <Failed title={f.title} body={inline ? undefined : f.body} onRetry={onRetry} inline={inline} />;
}

/** The server's own fault (a 400 from a feed that takes no input): not a zero, not a network failure. */
const serverFault = (error) => error?.statusCode === 400;

// ── The page ────────────────────────────────────────────────────────────────
export default function Finance() {
  const { pathname } = useLocation();
  const { can, unresolved } = useRights();
  const tab = tabOf(pathname);
  const head = headOf(tab);

  if (unresolved) {
    return (
      <div data-testid="finance">
        <PageHead title="Money" lede="What came in, what went out, and where payouts go." />
        <Skel style={{ height: 140 }} />
      </div>
    );
  }
  if (!can('finance.view')) {
    // Disputed orders are read with an order right, not the books: staff who
    // may read orders still get that tab (the server answers them).
    const disputesOnly = can(['orders.view', 'orders.manage']);
    return (
      <div data-testid="finance">
        <PageHead title={disputesOnly && tab === 'disputes' ? head.label : 'Money'} lede={disputesOnly && tab === 'disputes' ? head.lede : TABS[0].lede} />
        {disputesOnly && tab === 'disputes'
          ? <DisputesTab />
          : (
            <Card>
              <Empty icon={Shield} title="Money is not open to you"
                body={disputesOnly
                  ? 'Seeing the books needs the “finance.view” right. Disputed orders are open to you under Disputes.'
                  : 'Seeing the books needs the “finance.view” right. Ask the owner to add it in Settings, under Team Access.'} />
            </Card>
          )}
      </div>
    );
  }

  return (
    <div data-testid="finance">
      <PageHead title={head.label} lede={head.lede} />
      {tab === 'overview' && <OverviewTab />}
      {tab === 'pnl' && <PnlTab />}
      {tab === 'expenses' && <ExpensesTab />}
      {tab === 'payouts' && <PayoutsTab />}
      {tab === 'disputes' && <DisputesTab />}
    </div>
  );
}

// ── Overview ────────────────────────────────────────────────────────────────
/** Daily money in (green, up) and out (red, down), from GET /finance/cashflow. USDC only. */
function FlowChart({ days }) {
  const W = 640; const H = 150; const mid = 78;
  const biggest = Math.max(1, ...days.flatMap((d) => [d.inflow, d.outflow]));
  const slot = W / days.length; const bar = Math.max(2, slot * 0.6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Money in and out, by day" style={{ width: '100%', height: 150, display: 'block' }}>
      <line x1="0" x2={W} y1={mid} y2={mid} stroke="var(--line-firm)" strokeWidth="1" />
      {days.map((d, i) => {
        const x = i * slot + (slot - bar) / 2;
        const up = (d.inflow / biggest) * (mid - 8); const down = (d.outflow / biggest) * (H - mid - 8);
        return (
          <g key={d.date}>
            <title>{`${d.date}: in ${usdc(d.inflow)}, out ${usdc(d.outflow)}`}</title>
            <rect x={x} y={mid - up} width={bar} height={up} rx="1.5" fill="var(--go)" opacity="0.85" />
            <rect x={x} y={mid} width={bar} height={down} rx="1.5" fill="var(--stop)" opacity="0.8" />
          </g>
        );
      })}
    </svg>
  );
}

function OverviewTab() {
  const dash = useQuery({ queryKey: ['money', 'dashboard'], queryFn: async () => read(await financeApi.getDashboard(), 'data', 'object'), retry: false });
  const pl = useQuery({ queryKey: ['money', 'pl', 30], queryFn: async () => read(await financeApi.getPnL({ days: 30 }), 'data', 'object'), retry: false });
  const flow = useQuery({
    queryKey: ['money', 'cashflow', 30],
    queryFn: async () => read(await financeApi.getCashflow({ startDate: daysBack(30), endDate: new Date().toISOString() }), 'data', 'object'),
    retry: false,
  });
  const escrow = useQuery({ queryKey: ['money', 'escrow'], queryFn: async () => read(await financeApi.getEscrowHeld(), 'data', 'object'), retry: false });
  const owed = useQuery({ queryKey: ['money', 'payroll-position'], queryFn: async () => read(await financeApi.getPayrollPosition(), 'data', 'object'), retry: false });

  const d = dash.data;
  const cedis = pl.data?.raw?.current?.nativeGhs;
  const notYet = <span className="i-muted">Not available yet</span>;
  // A feed the server cannot answer today is "not available yet"; any other failure is a failure.
  const feed = (q, show) => (q.isError && serverFault(q.error)
    ? { value: notYet }
    : { loading: q.isLoading, failed: q.isError, value: q.data ? show(q.data) : null });
  const earlier = (now, before) => (num(before) > 0 ? { delta: ((num(now) - num(before)) / num(before)) * 100 } : {});
  const incomeLines = useMemo(() => Object.entries(pl.data?.raw?.current?.incomeByCategory || {}).sort((a, b) => b[1] - a[1]), [pl.data]);
  const incomeTotal = incomeLines.reduce((s, [, v]) => s + v, 0);

  return (
    <div>
      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">The last 30 days</h2>
            <p className="i-section__lede">Dollars (USDC) and cedis are kept apart. Each is measured against the 30 days before it.</p>
          </div>
        </div>
        <div className="i-stat-row">
          <StatCard label="Revenue (USDC)" icon={Wallet} loading={dash.isLoading} failed={dash.isError}
            value={d ? usdc(d.revenue) : null} hint={d ? `Before: ${usdc(d.revenuePrevious)}` : null} {...(d ? earlier(d.revenue, d.revenuePrevious) : {})} deltaLabel=" vs before" />
          <StatCard label="Expenses (USDC)" icon={Receipt} loading={dash.isLoading} failed={dash.isError}
            value={d ? usdc(d.expenses) : null} hint={d ? `Before: ${usdc(d.expensesPrevious)}` : null} />
          <StatCard label="Profit (USDC)" icon={Scale} loading={dash.isLoading} failed={dash.isError}
            value={d ? usdc(d.netProfit) : null} tone={d ? lossTone(num(d.netProfit)) : undefined} hint={d ? `Before: ${usdc(d.previousNetProfit)}` : null} />
          <StatCard label="Cedi takings" icon={Banknote} loading={pl.isLoading} failed={pl.isError}
            value={cedis ? ghs(cedis.totalIncome) : null} hint="Cash and local sales, in cedis" />
          <StatCard label="Cedi spending" icon={Banknote} loading={pl.isLoading} failed={pl.isError}
            value={cedis ? ghs(cedis.totalExpenses) : null} hint="Spent in cedis" />
        </div>
      </section>

      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Owed and held</h2>
            <p className="i-section__lede">Payroll still to pay out, and customer money held until orders are fulfilled. Both are USDC.</p>
          </div>
        </div>
        <div className="i-stat-row">
          <StatCard label="Held in escrow" icon={Shield} hint="Not yet yours: released when orders are fulfilled" {...feed(escrow, (e) => usdc(e.totalHeld))} />
          <StatCard label="Payroll owed" icon={Banknote}
            hint={owed.data && owed.data.ewaFloat != null
              ? `Prepared payroll not yet paid. Early wages drawn since the last payroll: ${usdc(owed.data.ewaFloat)}, already paid.`
              : 'Prepared payroll not yet paid'}
            {...feed(owed, (o) => usdc(o.totalLiability))} />
        </div>
      </section>

      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Money in and out</h2>
            <p className="i-section__lede">Each day of the last 30, in USDC. Cedi takings are in their own tile above.</p>
          </div>
        </div>
        <Card>
          <CardBody>
            {flow.isLoading ? <Skel style={{ height: 150 }} />
              : flow.isError ? <ReadFailed error={flow.error} what="the cash flow" right="finance.view" onRetry={() => flow.refetch()} inline />
                : flow.data.dailyFlow.length === 0 ? <Empty icon={Wallet} title="No money has moved yet" body="Sales, expenses and payroll appear here as they are recorded." />
                  : (
                    <div style={{ display: 'grid', gap: 14 }}>
                      <FlowChart days={flow.data.dailyFlow} />
                      <div className="i-small" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 24px' }}>
                        <span style={legendItem}><span style={swatch('var(--go)')} />In <strong className="i-num i-strong">{usdc(flow.data.totalInflow)}</strong></span>
                        <span style={legendItem}><span style={swatch('var(--stop)')} />Out <strong className="i-num i-strong">{usdc(flow.data.totalOutflow)}</strong></span>
                        <span style={legendItem}>Net <strong className="i-num i-strong" style={negative(flow.data.netFlow)}>{usdc(flow.data.netFlow)}</strong></span>
                      </div>
                    </div>
                  )}
          </CardBody>
        </Card>
      </section>

      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Where the revenue comes from</h2>
            <p className="i-section__lede">By category, in USDC, over the last 30 days.</p>
          </div>
        </div>
        <Card>
          <CardBody>
            {pl.isLoading ? <Skel style={{ height: 80 }} />
              : pl.isError ? <ReadFailed error={pl.error} what="the revenue breakdown" right="finance.view" onRetry={() => pl.refetch()} inline />
                : incomeLines.length === 0 ? <Empty icon={Receipt} title="No revenue recorded" body="Till and order sales in dollars show up here." />
                  : <div style={{ display: 'grid', gap: 16 }}>
                    {incomeLines.map(([category, amount]) => (
                      <CategoryBar key={category} name={categoryWords(category)} amount={usdc(amount)} value={amount} max={incomeTotal || 1} />
                    ))}
                  </div>}
          </CardBody>
        </Card>
      </section>
    </div>
  );
}

const legendItem = { display: 'inline-flex', alignItems: 'center', gap: 6 };
const swatch = (color) => ({ width: 8, height: 8, borderRadius: 2, background: color, flex: 'none' });

/** One category's share: its name and amount, and a bar in the business colour. */
function CategoryBar({ name, count, amount, value, max }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="i-text" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, color: 'var(--text)' }}>
        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          {name}
          {count != null && <span className="i-small"> ({count})</span>}
        </span>
        <span className="i-num" style={{ fontWeight: 500, whiteSpace: 'nowrap' }}>{amount}</span>
      </div>
      <Progress value={value} max={max} height={6} />
    </div>
  );
}

// ── P&L ─────────────────────────────────────────────────────────────────────
function PnlTab() {
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ['money', 'pl', days], queryFn: async () => read(await financeApi.getPnL({ days }), 'data', 'object'), retry: false });
  const data = q.data;
  const current = data?.raw?.current;
  const prior = data?.raw?.prior || null; // null: the server had no span to compare against
  const earlier = (v) => (prior ? usdc(v) : '—');

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['Profit and loss', `Last ${days} days`, 'Amounts in USDC unless the section says cedis'],
      [],
      ['Line', 'This period (USDC)', 'Period before (USDC)'],
      ...data.revenueLines.map((l) => [l.label || l.category, l.amount, prior ? prior.incomeByCategory?.[l.category] ?? 0 : '']),
      ['Total revenue', data.totalRevenue, prior ? data.priorRevenue : ''],
      ...data.operatingExpenses.map((l) => [l.label || l.category, -l.amount, prior ? -(prior.expenseByCategory?.[l.category] ?? 0) : '']),
      ['Total operating expenses', -data.totalOpex, prior ? -data.priorOpex : ''],
      ['Profit', data.netProfit, prior ? data.priorNetProfit : ''],
    ];
    if (current?.nativeGhs) {
      rows.push([], ['In cedis (kept apart)', 'This period (GHS)', 'Period before (GHS)'],
        ['Income', current.nativeGhs.totalIncome, prior?.nativeGhs?.totalIncome ?? ''],
        ['Spending', current.nativeGhs.totalExpenses, prior?.nativeGhs?.totalExpenses ?? ''],
        ['Net', current.nativeGhs.netProfit, prior?.nativeGhs?.netProfit ?? '']);
    }
    downloadCsv(`profit-and-loss-${days}d-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  // A line's figure for the period before: a dash when there was no such period.
  const before = (v) => <td data-numeric style={prior ? negative(v) : undefined}>{earlier(v)}</td>;

  return (
    <section className="i-section">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">The last {days} days</h2>
          <p className="i-section__lede">Revenue less what was spent, against the same stretch just before.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Tabs options={RANGES} value={days} onValueChange={setDays} label="Period" />
          <Button icon={Download} onClick={exportCsv} disabled={!data}>Export CSV</Button>
        </div>
      </div>

      {q.isLoading ? <Skel style={{ height: 280 }} />
        : q.isError ? <Card><ReadFailed error={q.error} what="the profit and loss" right="finance.view" onRetry={() => q.refetch()} /></Card>
          : (
            <>
              <div className="i-stat-row">
                <StatCard label="Revenue (USDC)" value={usdc(data.totalRevenue)} hint={prior ? `Before: ${usdc(data.priorRevenue)}` : null} />
                <StatCard label="Spent (USDC)" value={usdc(data.totalOpex)} hint={prior ? `Before: ${usdc(data.priorOpex)}` : null} />
                <StatCard label="Profit (USDC)" value={usdc(data.netProfit)} tone={lossTone(num(data.netProfit))} hint={prior ? `Before: ${usdc(data.priorNetProfit)}` : null} />
              </div>
              <Card>
                <div className="i-table-wrap">
                  <table className="i-table" data-testid="pnl-table">
                    <thead><tr><th>In USDC</th><th data-numeric style={figureColumn}>This period</th><th data-numeric style={figureColumn}>Before</th></tr></thead>
                    <tbody>
                      <tr><td colSpan={3} style={groupCell}>Revenue</td></tr>
                      {data.revenueLines.length === 0 && <tr><td colSpan={3} style={{ ...lineCell, color: 'var(--text-3)' }}>No revenue was recorded in this period.</td></tr>}
                      {data.revenueLines.map((l) => (
                        <tr key={`r-${l.category}`}>
                          <td style={lineCell}>{categoryWords(l.label || l.category)}</td>
                          <td data-numeric style={negative(l.amount)}>{usdc(l.amount)}</td>
                          {before(prior?.incomeByCategory?.[l.category] ?? 0)}
                        </tr>
                      ))}
                      <tr><td style={totalCell}>Total revenue</td><td data-numeric style={{ fontWeight: 600, ...negative(data.totalRevenue) }}>{usdc(data.totalRevenue)}</td>{before(data.priorRevenue)}</tr>
                      <tr><td colSpan={3} style={groupCell}>Operating expenses</td></tr>
                      {data.operatingExpenses.length === 0 && <tr><td colSpan={3} style={{ ...lineCell, color: 'var(--text-3)' }}>Nothing was spent in this period.</td></tr>}
                      {data.operatingExpenses.map((l) => (
                        <tr key={`e-${l.category}`}>
                          <td style={lineCell}>{categoryWords(l.label || l.category)}</td>
                          <td data-numeric style={negative(-l.amount)}>{usdc(-l.amount)}</td>
                          {before(-(prior?.expenseByCategory?.[l.category] ?? 0))}
                        </tr>
                      ))}
                      <tr><td style={totalCell}>Total operating expenses</td><td data-numeric style={{ fontWeight: 600, ...negative(-data.totalOpex) }}>{usdc(-data.totalOpex)}</td>{before(-data.priorOpex)}</tr>
                      <tr>
                        <td style={totalCell}>Profit</td>
                        <td data-numeric style={{ fontWeight: 600, ...negative(data.netProfit) }}>{usdc(data.netProfit)}</td>
                        {before(data.priorNetProfit)}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Card>
              {current?.nativeGhs && (
                <Card>
                  <div className="i-table-wrap">
                    <table className="i-table" data-testid="pnl-cedis">
                      <thead><tr><th>In cedis, kept apart</th><th data-numeric style={figureColumn}>This period</th><th data-numeric style={figureColumn}>Before</th></tr></thead>
                      <tbody>
                        <tr><td>Income</td><td data-numeric>{ghs(current.nativeGhs.totalIncome)}</td><td data-numeric>{prior?.nativeGhs ? ghs(prior.nativeGhs.totalIncome) : '—'}</td></tr>
                        <tr><td>Spending</td><td data-numeric>{ghs(current.nativeGhs.totalExpenses)}</td><td data-numeric>{prior?.nativeGhs ? ghs(prior.nativeGhs.totalExpenses) : '—'}</td></tr>
                        <tr>
                          <td style={totalCell}>Net</td>
                          <td data-numeric style={{ fontWeight: 600, ...negative(current.nativeGhs.netProfit) }}>{ghs(current.nativeGhs.netProfit)}</td>
                          <td data-numeric style={prior?.nativeGhs ? negative(prior.nativeGhs.netProfit) : undefined}>{prior?.nativeGhs ? ghs(prior.nativeGhs.netProfit) : '—'}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
              <p className="i-small" style={{ margin: 0 }}>Cedi figures are never added to the dollar figures above. The server reports each in its own currency.</p>
            </>
          )}
    </section>
  );
}

// The P&L's rows: a group's name, a line under it (indented), and a total.
// Both tables give their figure columns the same width, so they line up.
const figureColumn = { width: 180 };
const groupCell = { fontWeight: 600, color: 'var(--text)' };
const lineCell = { paddingLeft: 36 };
const totalCell = { fontWeight: 600, color: 'var(--text)' };

// ── Expenses and the ledger ─────────────────────────────────────────────────
const blankEntry = () => ({ type: 'EXPENSE', category: '', description: '', amount: '', date: new Date().toISOString().slice(0, 10) });
const blankTemplate = () => ({ name: '', category: '', amount: '', description: '', frequency: 'MONTHLY', dayOfMonth: '1', dayOfWeek: '1' });

/** The amount of a ledger entry, in the currency it is held in. */
function entryAmount(e) {
  const n = e.currency === 'GHS' ? num(e.amountGhs) : num(e.amount);
  return { n, text: e.currency === 'GHS' ? ghs(n) : usdc(n), currency: e.currency === 'GHS' ? 'GHS' : 'USDC' };
}

function ExpensesTab() {
  const queryClient = useQueryClient();
  const { can } = useRights();
  const canManage = can('finance.ledger.manage');
  const [source, setSource] = useState('ALL');
  const [entryOpen, setEntryOpen] = useState(false);
  const [entry, setEntry] = useState(blankEntry);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [template, setTemplate] = useState(blankTemplate);
  const [reversing, setReversing] = useState(null);

  const ledger = useQuery({ queryKey: ['money', 'ledger'], queryFn: async () => read(await financeApi.getLedger(), 'result', 'object'), retry: false });
  const breakdown = useQuery({
    queryKey: ['money', 'expenses', 90],
    queryFn: async () => read(await financeApi.getExpenses({ startDate: daysBack(90), endDate: new Date().toISOString() }), 'data', 'object'),
    retry: false,
  });
  const recurring = useQuery({ queryKey: ['money', 'recurring'], queryFn: async () => read(await financeApi.getRecurring(), 'data', 'array'), retry: false });

  const entries = ledger.data?.entries || [];
  const reversed = useMemo(() => new Set(entries.map((e) => e.reversalOfId).filter(Boolean)), [entries]);
  const sources = useMemo(() => [...new Set(entries.map((e) => e.sourceType || 'MANUAL'))], [entries]);
  const shown = entries.filter((e) => source === 'ALL' || (e.sourceType || 'MANUAL') === source);

  const refreshLedger = () => {
    queryClient.invalidateQueries({ queryKey: ['money', 'ledger'] });
    queryClient.invalidateQueries({ queryKey: ['money', 'expenses'] });
    queryClient.invalidateQueries({ queryKey: ['money', 'pl'] });
    queryClient.invalidateQueries({ queryKey: ['money', 'dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['money', 'cashflow'] });
  };

  const add = useMutation({
    mutationFn: (form) => financeApi.createLedgerEntry({
      type: form.type, category: form.category.trim(), description: form.description.trim(), amount: form.amount.trim(),
      sourceType: 'MANUAL', entryDate: new Date(`${form.date}T12:00:00`).toISOString(),
    }),
    onSuccess: () => { toast.go('Entry added'); setEntryOpen(false); setEntry(blankEntry()); refreshLedger(); },
    onError: (e) => toast.stop(said(e, 'The entry was not added.')),
  });
  const reverse = useMutation({
    mutationFn: (id) => financeApi.deleteLedgerEntry(id),
    onSuccess: () => { toast.go('Reversed: a matching entry cancels it out'); setReversing(null); refreshLedger(); },
    onError: (e) => { setReversing(null); toast.stop(said(e, 'The entry was not reversed.')); },
  });

  const refreshRecurring = () => queryClient.invalidateQueries({ queryKey: ['money', 'recurring'] });
  const createTemplate = useMutation({
    mutationFn: (form) => financeApi.createRecurring({
      name: form.name.trim(), category: form.category.trim(), amount: Number(form.amount), description: form.description.trim() || undefined,
      frequency: form.frequency,
      ...(form.frequency === 'MONTHLY' ? { dayOfMonth: Number(form.dayOfMonth) } : {}),
      ...(form.frequency === 'WEEKLY' ? { dayOfWeek: Number(form.dayOfWeek) } : {}),
    }),
    onSuccess: () => { toast.go('Recurring expense added'); setTemplateOpen(false); setTemplate(blankTemplate()); refreshRecurring(); },
    onError: (e) => toast.stop(said(e, 'The recurring expense was not added.')),
  });
  const toggleTemplate = useMutation({
    mutationFn: (t) => financeApi.updateRecurring(t.id, { isActive: !t.isActive }),
    onSuccess: (_, t) => { toast.go(t.isActive ? 'Paused' : 'Active again'); refreshRecurring(); },
    onError: (e) => toast.stop(said(e, 'It was not changed.')),
  });
  const removeTemplate = useMutation({
    mutationFn: (t) => financeApi.deleteRecurring(t.id),
    onSuccess: () => { toast.go('Recurring expense removed'); refreshRecurring(); },
    onError: (e) => toast.stop(said(e, 'It was not removed.')),
  });

  const submitEntry = (e) => {
    e.preventDefault();
    if (!entry.category.trim() || !entry.description.trim() || !entry.amount.trim()) { toast.stop('Give it a category, a description and an amount.'); return; }
    add.mutate(entry);
  };
  const submitTemplate = (e) => {
    e.preventDefault();
    if (!template.name.trim() || !template.category.trim() || !(Number(template.amount) > 0)) { toast.stop('Give it a name, a category and an amount.'); return; }
    createTemplate.mutate(template);
  };

  return (
    <div>
      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Where the money went</h2>
            <p className="i-section__lede">Spending by category over the last 90 days, in USDC.</p>
          </div>
        </div>
        <Card>
          <CardBody>
            {breakdown.isLoading ? <Skel style={{ height: 80 }} />
              : breakdown.isError ? <ReadFailed error={breakdown.error} what="the spending breakdown" right="finance.view" onRetry={() => breakdown.refetch()} inline />
                : breakdown.data.categories.length === 0 ? <Empty icon={Receipt} title="Nothing spent in this period" body="Expenses you record, stock you buy and payroll you pay show up here." />
                  : <div style={{ display: 'grid', gap: 16 }}>
                    {breakdown.data.categories.map((c) => (
                      <CategoryBar key={c.category} name={categoryWords(c.category)} count={c.count} amount={usdc(c.amount)}
                        value={Math.max(0, c.amount)} max={Math.max(1, breakdown.data.totalExpenses)} />
                    ))}
                  </div>}
          </CardBody>
        </Card>
      </section>

      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Ledger</h2>
            <p className="i-section__lede">Every entry, newest first. Dollars and cedis are shown as they were recorded.</p>
          </div>
          {canManage && <Button variant="primary" icon={Plus} onClick={() => setEntryOpen(true)}>Add an entry</Button>}
        </div>
        {sources.length > 1 && (
          <Tabs options={[{ value: 'ALL', label: 'All' }, ...sources.map((s) => ({ value: s, label: sourceLabel(s) }))]} value={source} onValueChange={setSource} label="Where entries came from" />
        )}
        {ledger.isLoading ? <Skel style={{ height: 220 }} />
          : ledger.isError ? <Card><ReadFailed error={ledger.error} what="the ledger" right="finance.view" onRetry={() => ledger.refetch()} /></Card>
            : shown.length === 0 ? <Card><Empty icon={Wallet} title="No ledger entries" body={source === 'ALL' ? 'Sales, purchases and payroll appear here. You can also add an entry by hand.' : 'Nothing from this source yet.'} /></Card>
              : (
                <Card>
                  <div className="i-table-wrap">
                    <table className="i-table" data-testid="ledger-table">
                      <thead><tr><th>Date</th><th>Category</th><th>From</th><th>Description</th><th data-numeric>Amount</th>{canManage && <th />}</tr></thead>
                      <tbody>
                        {shown.map((e) => {
                          const a = entryAmount(e);
                          const isReversal = Boolean(e.reversalOfId) || e.metadata?.reversal === true;
                          const canReverse = canManage && (e.sourceType || 'MANUAL') === 'MANUAL' && !isReversal && !reversed.has(e.id);
                          return (
                            <tr key={e.id}>
                              <td style={{ whiteSpace: 'nowrap' }}>{dateOnly(e.createdAt)}</td>
                              <td style={{ color: 'var(--text)' }}>{e.category ? categoryWords(e.category) : '—'}</td>
                              <td><Tag tone={isReversal ? 'hold' : 'neutral'}>{isReversal ? 'Reversal' : sourceLabel(e.sourceType)}</Tag></td>
                              <td style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={e.description}>{e.description || '—'}</td>
                              <td data-numeric style={{ whiteSpace: 'nowrap', ...(a.n < 0 ? { color: 'var(--stop)' } : null) }}>{a.text}</td>
                              {canManage && <td style={{ textAlign: 'right' }}>{canReverse && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setReversing(e)}>Reverse</Button>}</td>}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {ledger.data.hasMore && <p className="i-small" style={{ margin: 0, padding: '12px 20px', borderTop: '1px solid var(--line)' }}>Showing the latest {entries.length} of {ledger.data.total}. Older entries are not listed here yet.</p>}
                </Card>
              )}
      </section>

      <section className="i-section">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Recurring expenses</h2>
            <p className="i-section__lede">Rent, subscriptions and other costs that come round on their own.</p>
          </div>
          {canManage && <Button icon={Plus} onClick={() => setTemplateOpen(true)}>Add a recurring expense</Button>}
        </div>
        {recurring.isLoading ? <Skel style={{ height: 100 }} />
          : recurring.isError ? <Card><ReadFailed error={recurring.error} what="the recurring expenses" right="finance.view" onRetry={() => recurring.refetch()} /></Card>
            : recurring.data.length === 0 ? <Card><Empty icon={Receipt} title="No recurring expenses" body="Add the costs that repeat so you remember them." /></Card>
              : (
                <div className="i-grid-3" style={{ alignItems: 'stretch' }}>
                  {recurring.data.map((r) => (
                    <Card key={r.id} data-testid="recurring-card" style={{ display: 'flex', flexDirection: 'column' }}>
                      <CardBody style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                          <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                            <h3 className="i-h3" style={{ overflowWrap: 'anywhere' }}>{r.name}</h3>
                            <div className="i-small"><span className="i-num" style={{ color: 'var(--text-2)' }}>{usdc(r.amount)}</span> · {codeWords(r.frequency)} · {categoryWords(r.category)}</div>
                          </div>
                          <Tag tone={r.isActive ? 'go' : 'neutral'}>{r.isActive ? 'Active' : 'Paused'}</Tag>
                        </div>
                        {r.description && <p className="i-small" style={{ margin: 0 }}>{r.description}</p>}
                        {r.nextDueAt && <p className="i-small" style={{ margin: 0 }}>Next due {dateOnly(r.nextDueAt)}</p>}
                        {canManage && (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 4 }}>
                            <Switch checked={Boolean(r.isActive)} onChange={() => toggleTemplate.mutate(r)} disabled={toggleTemplate.isPending} />
                            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => removeTemplate.mutate(r)} disabled={removeTemplate.isPending}>Remove</Button>
                          </div>
                        )}
                      </CardBody>
                    </Card>
                  ))}
                </div>
              )}
      </section>

      <Dialog open={entryOpen} onClose={() => setEntryOpen(false)} title="Add a ledger entry">
        <form onSubmit={submitEntry} style={{ display: 'grid', gap: 12 }}>
          <Select label="Type" value={entry.type} onChange={(e) => setEntry({ ...entry, type: e.target.value })} options={ENTRY_TYPES} />
          <Input label="Category" placeholder="e.g. Rent, Packaging" value={entry.category} onChange={(e) => setEntry({ ...entry, category: e.target.value })} />
          <Input label="Description" placeholder="What it was for" value={entry.description} onChange={(e) => setEntry({ ...entry, description: e.target.value })} />
          <Input label="Amount (USDC)" hint="Entries by hand are in USDC. The server sets the sign from the type." inputMode="decimal" placeholder="0.00" value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} />
          <Input label="Date" type="date" value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setEntryOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={add.isPending}>Add the entry</Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={templateOpen} onClose={() => setTemplateOpen(false)} title="Add a recurring expense">
        <form onSubmit={submitTemplate} style={{ display: 'grid', gap: 12 }}>
          <Input label="Name" placeholder="e.g. Monthly rent" value={template.name} onChange={(e) => setTemplate({ ...template, name: e.target.value })} />
          <Input label="Category" placeholder="e.g. Rent, Utilities" value={template.category} onChange={(e) => setTemplate({ ...template, category: e.target.value })} />
          <Input label="Amount (USDC)" inputMode="decimal" placeholder="0.00" value={template.amount} onChange={(e) => setTemplate({ ...template, amount: e.target.value })} />
          <Select label="How often" value={template.frequency} onChange={(e) => setTemplate({ ...template, frequency: e.target.value })}
            options={[{ value: 'MONTHLY', label: 'Every month' }, { value: 'WEEKLY', label: 'Every week' }, { value: 'QUARTERLY', label: 'Every three months' }]} />
          {template.frequency === 'MONTHLY' && <Input label="Day of the month (1 to 28)" type="number" min="1" max="28" value={template.dayOfMonth} onChange={(e) => setTemplate({ ...template, dayOfMonth: e.target.value })} />}
          {template.frequency === 'WEEKLY' && <Select label="Day of the week" value={template.dayOfWeek} onChange={(e) => setTemplate({ ...template, dayOfWeek: e.target.value })} options={WEEKDAYS} />}
          <Textarea label="Notes" value={template.description} onChange={(e) => setTemplate({ ...template, description: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setTemplateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={createTemplate.isPending}>Add the expense</Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={Boolean(reversing)} onClose={() => setReversing(null)} title="Reverse this entry?">
        <div style={{ display: 'grid', gap: 12 }}>
          <p className="i-text" style={{ margin: 0 }}>The ledger is never edited. A matching entry is added that cancels this one out ({reversing ? `${categoryWords(reversing.category)}, ${entryAmount(reversing).text}` : ''}), and both stay on record.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setReversing(null)}>Keep it</Button>
            <Button variant="danger" busy={reverse.isPending} onClick={() => reverse.mutate(reversing.id)}>Reverse entry</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// ── Payouts ─────────────────────────────────────────────────────────────────
const blankDestination = () => ({ nickname: '', destinationType: 'MOMO', destinationAddress: '' });

function PayoutsTab() {
  const { isAdminView } = useAuth();
  const queryClient = useQueryClient();
  const { can, isOwner } = useRights();
  // Destinations belong to the signed-in person's own account, so who may add one is that person's own business.
  const mayChange = isOwner || can('finance.payouts.manage');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(blankDestination);

  const list = useQuery({
    queryKey: ['money', 'payout-destinations'],
    // Resolved from the owner's own identity: a scoped admin is refused, so it is never asked there.
    queryFn: async () => read(await request('/api/payout-destinations'), 'destinations', 'array'),
    enabled: !isAdminView, retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['money', 'payout-destinations'] });

  const add = useMutation({
    mutationFn: (f) => request('/api/payout-destinations', {
      method: 'POST',
      body: JSON.stringify({
        nickname: f.nickname.trim(), destinationType: f.destinationType, destinationAddress: f.destinationAddress.trim(),
        isExternalCrypto: PAYOUT_TYPES.find((t) => t.value === f.destinationType)?.crypto || false,
      }),
    }),
    onSuccess: () => { toast.go('Payout destination saved'); setAdding(false); setForm(blankDestination()); refresh(); },
    onError: (e) => toast.stop(said(e, 'The destination was not saved.')),
  });
  const remove = useMutation({
    mutationFn: (id) => request(`/api/payout-destinations/${id}`, { method: 'DELETE' }),
    onSuccess: () => { toast.go('Destination removed'); refresh(); },
    onError: (e) => toast.stop(said(e, 'The destination was not removed.')),
  });
  const makeDefault = useMutation({
    mutationFn: (id) => request(`/api/payout-destinations/${id}/default`, { method: 'PATCH' }),
    onSuccess: () => { toast.go('Default destination updated'); refresh(); },
    onError: (e) => toast.stop(said(e, 'The default was not changed.')),
  });

  const submit = (e) => {
    e.preventDefault();
    if (!form.nickname.trim() || !form.destinationAddress.trim()) { toast.stop('A nickname and a destination are needed.'); return; }
    add.mutate(form);
  };

  return (
    <section className="i-section">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Payout destinations</h2>
          <p className="i-section__lede">Where money you withdraw is sent: a mobile money number or a wallet.</p>
        </div>
        {!isAdminView && mayChange && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Add a destination</Button>}
      </div>
      {!isAdminView && !isOwner && (
        <p className="i-muted" style={{ margin: 0 }} data-testid="payouts-own-account">These are saved against your own account, not the business's. The owner sets where the business is paid.</p>
      )}
      {isAdminView ? <OwnerOnlyRefusal label="Payout destinations" testId="payouts-owner-only" />
        : list.isLoading ? <Skel style={{ height: 120 }} />
          : list.isError ? <Card><ReadFailed error={list.error} what="the payout destinations" onRetry={() => list.refetch()} /></Card>
            : list.data.length === 0 ? <Card><Empty icon={Banknote} title="No payout destinations yet" body="Add a mobile money number or a wallet to receive withdrawals." action={mayChange ? <Button icon={Plus} onClick={() => setAdding(true)}>Add a destination</Button> : null} /></Card>
              : (
                <Card>
                  <CardBody>
                    <div className="i-rows">
                      {list.data.map((d) => {
                        const address = String(d.destinationAddress || '');
                        return (
                          <div key={d.id} data-testid="payout-row" className="i-row" style={{ flexWrap: 'wrap' }}>
                            <div className="i-row__main" style={{ flex: '1 1 260px', overflowWrap: 'anywhere' }}>
                              <div className="i-row__title" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                                {d.nickname}
                                {d.isDefault && <Tag tone="go">Default</Tag>}
                                {d.typeStatus === 'NEEDS_CONFIRMATION' && <Tag tone="hold">Needs a type</Tag>}
                              </div>
                              <div className="i-row__meta">
                                {payoutTypeWords(d.destinationType)} · <span className="i-code" style={{ fontSize: 13, color: 'var(--text-2)' }}>{address.slice(0, 20)}{address.length > 20 ? '…' : ''}</span>
                              </div>
                              {d.typeStatus === 'NEEDS_CONFIRMATION' && (
                                <div className="i-row__meta">Saved before types were required. It cannot be used for a payout until it is added again with its type{d.suggestedDestinationType ? ` (${payoutTypeWords(d.suggestedDestinationType)})` : ''}.</div>
                              )}
                            </div>
                            {mayChange && (
                              <div className="i-row__end">
                                {!d.isDefault && <Button size="sm" onClick={() => makeDefault.mutate(d.id)} disabled={makeDefault.isPending}>Make default</Button>}
                                <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove.mutate(d.id)} disabled={remove.isPending}>Remove</Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </CardBody>
                </Card>
              )}
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add a payout destination">
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <Input label="Nickname" placeholder="e.g. Main MoMo" value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
          <Select label="Type" value={form.destinationType} onChange={(e) => setForm({ ...form, destinationType: e.target.value })} options={PAYOUT_TYPES} />
          <Input label="Destination" hint="A phone number, a Binance Pay ID or a wallet address, matching the type." value={form.destinationAddress} onChange={(e) => setForm({ ...form, destinationAddress: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={add.isPending}>Save destination</Button>
          </div>
        </form>
      </Dialog>
    </section>
  );
}

// ── Disputes ────────────────────────────────────────────────────────────────
function DisputesTab() {
  const { isAdminView } = useAuth();
  const navigate = useNavigate();
  const { can } = useRights();
  const mayRead = can(['orders.view', 'orders.manage']);
  const q = useQuery({
    queryKey: ['money', 'disputes'],
    queryFn: async () => (read(await ordersApi.list({ status: 'DISPUTED', limit: 50 }), 'orders', 'array')).filter((o) => o.status === 'DISPUTED'),
    enabled: !isAdminView && mayRead, retry: false,
  });

  return (
    <section className="i-section">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Disputed orders</h2>
          <p className="i-section__lede">Orders a customer has disputed. Their money stays held until the dispute is settled.</p>
        </div>
      </div>
      {isAdminView ? <OwnerOnlyRefusal label="Disputed orders" testId="disputes-owner-only" />
        : !mayRead ? <Card><Empty icon={Shield} title="Disputes live with orders" body="Seeing them needs the “orders.view” right. Ask the owner to add it in Settings, under Team Access." /></Card>
          : q.isLoading ? <Skel style={{ height: 160 }} />
            : q.isError ? <Card><ReadFailed error={q.error} what="the disputed orders" right={['orders.view', 'orders.manage']} onRetry={() => q.refetch()} /></Card>
              : q.data.length === 0 ? <Card><Empty icon={Shield} title="No disputed orders" body="When a customer disputes an order it is listed here." /></Card>
                : (
                  <Card>
                    <div className="i-table-wrap">
                      <table className="i-table" data-testid="disputes-table">
                        <thead><tr><th>Order</th><th>Customer</th><th>Raised</th><th data-numeric>Amount</th><th /></tr></thead>
                        <tbody>
                          {q.data.map((o) => (
                            <tr key={o.id}>
                              <td style={{ paddingTop: 8, paddingBottom: 8 }}>
                                {o.orderRef
                                  ? <span className="i-code" style={{ color: 'var(--text-2)', whiteSpace: 'nowrap' }}>{o.orderRef}</span>
                                  : <span style={{ color: 'var(--text)' }}>{o.title}</span>}
                                <div className="i-small">{o.title}</div>
                              </td>
                              <td>{o.customer?.username || '—'}</td>
                              <td style={{ whiteSpace: 'nowrap' }}>{dateTime(o.createdAt)}</td>
                              <td data-numeric style={{ whiteSpace: 'nowrap' }}>{money(o.currency === 'GHS' ? o.amountGhs : o.amountUsdc, o.currency)}</td>
                              <td style={{ textAlign: 'right' }}><Button size="sm" onClick={() => navigate(`/orders/${o.id}`)}>Open order</Button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                )}
    </section>
  );
}
