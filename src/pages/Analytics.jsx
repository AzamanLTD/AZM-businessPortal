/**
 * Analytics: orders, demand and customers over the last 30 days, and what the
 * server suggests (a 7-day forecast, customers who have gone quiet, stock that
 * is running low).
 *
 * Two feeds, two rights:
 *   • the order history (GET /api/business/orders) needs orders.view or
 *     orders.manage and belongs to the business, so it is not read in admin
 *     view. Revenue, the busiest days, comparisons and top products are worked
 *     out from it. Money is shown in cedis: a cedi order (amountGhs) as it is,
 *     an order the server keeps in USDC (amountUsdc) at the current rate, and
 *     a total with any converted part marked "≈" (src/lib/cedi.js).
 *   • the insights (GET /api/business-os/analytics/predictive and .../customer)
 *     need analytics.view. Someone with that right but no order right reads the
 *     figures from the server's own 30-day totals.
 * A request that failed is said to have failed; it is never drawn as a zero.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart, Area, BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from 'recharts';
import { Info, Package, ShoppingBag, TrendingUp, Users, BarChart2, PackageOpen } from '@/components/icons';
import { useAuth } from '@/lib/AuthContext';
import { orders as ordersApi, analytics as analyticsApi } from '@/lib/api';
import {
  Card, CardHead, CardBody, PageHead, StatCard, Empty, Failed, Skel, Tag,
} from '@/components/instrument';
import ErrorBoundary from '@/components/ErrorBoundary';
import { Problem, NoRight } from '@/components/growth/Problem';
import {
  num, count, useMay, initials, daysSince, isRefusal, PAGE_STYLE,
} from '@/lib/growthShared';
import { RATE_UNAVAILABLE, cediFigure } from '@/lib/cedi';
import { RateNote, useCedi } from '@/lib/CediRate';

const DAY = 86_400_000;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayKey = (d) => new Date(d).toISOString().split('T')[0];
const usdcOf = (o) => num(o.amountUsdc) ?? 0;
const ghsOf = (o) => num(o.amountGhs) ?? 0;
// An order is in one currency: 'GHS' keeps its amount in amountGhs, anything
// else (USDC, or an older order with no currency) in amountUsdc.
const isCedi = (o) => o.currency === 'GHS';
const sumOf = (list) => ({
  n: list.length,
  usdcN: list.filter((o) => !isCedi(o)).length,
  ghsN: list.filter(isCedi).length,
  usdc: list.reduce((s, o) => s + usdcOf(o), 0),
  ghs: list.reduce((s, o) => s + ghsOf(o), 0),
});
const change = (curr, prev) => (curr != null && prev != null && prev > 0 ? ((curr - prev) / prev) * 100 : null);
const partsOf = (rows) => ({ usdc: rows.reduce((s, d) => s + d.usdc, 0), ghs: rows.reduce((s, d) => s + d.ghs, 0) });

const DAY_NAMES = { Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' };
// Charts: the figures in the business colour, the grid faint, the axis words quiet.
const AXIS = { fill: 'var(--text-3)', fontSize: 13 };

// Charts are drawn in neutral ink; the business accent marks the one focus:
// the latest point of a line, or the single highest bar (none when tied or empty).
function lastPointDot(count) {
  return function LastPoint({ cx, cy, index }) {
    if (index !== count - 1 || cx == null || cy == null) return <g key={`dot-${index}`} />;
    return <circle key={`dot-${index}`} cx={cx} cy={cy} r={4} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />;
  };
}

function uniqueMaxIndex(rows, key) {
  const values = rows.map((r) => Number(r[key]));
  const most = Math.max(...values);
  if (!(most > 0) || values.filter((v) => v === most).length !== 1) return -1;
  return values.indexOf(most);
}
const SEVERITY = { high: 'High', medium: 'Medium', low: 'Low', critical: 'Critical' };
const severityWord = (s) => SEVERITY[s] || (s ? `${String(s).charAt(0).toUpperCase()}${String(s).slice(1).toLowerCase()}` : '');

/** A plain note: something to know, not something that failed. */
function Note({ testId, children }) {
  return (
    <div data-testid={testId} className="i-banner" role="status">
      <Info size={16} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body">{children}</div>
    </div>
  );
}

/** A card's title and one quiet line under it. */
function CardTitle({ title, lede }) {
  return (
    <div style={{ minWidth: 0 }}>
      <h2 className="i-h3">{title}</h2>
      {lede && <p className="i-small" style={{ margin: '2px 0 0' }}>{lede}</p>}
    </div>
  );
}

/** One line in words over a chart: what it says, for whoever does not read charts. */
function Summary({ children }) {
  return <p className="i-text" style={{ margin: '0 0 16px' }}>{children}</p>;
}

function ChartTip({ active, payload, label, money }) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'var(--surface-raise)', border: '1px solid var(--line-firm)', borderRadius: 'var(--r2)', padding: '8px 12px', font: '400 13px/1.4 var(--font)' }}>
      <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="i-num" style={{ color: 'var(--text)', fontWeight: 600 }}>{p.name}: {money ? money(p.value) : p.value}</div>
      ))}
    </div>
  );
}

/** What the order history yields: figures per day, per week and month, per product. Completed orders only. */
export function workOut(data) {
  const list = Array.isArray(data) ? data : (data?.orders || []);
  const completed = list.filter((o) => o.status === 'COMPLETED');
  const days = []; const index = {};
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY);
    const row = { key: dayKey(d), date: d.toLocaleDateString('en', { month: 'short', day: 'numeric' }), usdc: 0, ghs: 0, orders: 0 };
    days.push(row); index[row.key] = row;
  }
  completed.forEach((o) => {
    const row = index[dayKey(o.createdAt)];
    if (row) { row.usdc += usdcOf(o); row.ghs += ghsOf(o); row.orders += 1; }
  });
  const usdc30 = days.reduce((s, d) => s + d.usdc, 0);
  const ghs30 = days.reduce((s, d) => s + d.ghs, 0);
  const orders30 = days.reduce((s, d) => s + d.orders, 0);
  const early = days.slice(0, 15); const late = days.slice(15);

  const now = new Date();
  const weekStart = new Date(now); weekStart.setDate(now.getDate() - now.getDay()); weekStart.setHours(0, 0, 0, 0);
  const lastWeekStart = new Date(weekStart); lastWeekStart.setDate(lastWeekStart.getDate() - 7);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const within = (start, end) => completed.filter((o) => { const d = new Date(o.createdAt); return d >= start && d < end; });
  const compare = {
    thisWeek: sumOf(within(weekStart, now)), lastWeek: sumOf(within(lastWeekStart, weekStart)),
    thisMonth: sumOf(within(monthStart, now)), lastMonth: sumOf(within(lastMonthStart, monthStart)),
  };

  const byDow = [0, 0, 0, 0, 0, 0, 0];
  list.forEach((o) => { byDow[new Date(o.createdAt).getDay()] += 1; });

  const products = {};
  completed.forEach((o) => {
    const name = o.product?.name || o.title || 'Order';
    const p = products[name] || (products[name] = { name, count: 0, usdc: 0, ghs: 0 });
    p.count += 1; p.usdc += usdcOf(o); p.ghs += ghsOf(o);
  });
  const top = Object.values(products).sort((a, b) => b.count - a.count).slice(0, 5);

  const names = new Map();
  list.forEach((o) => { if (o.customerId != null && o.customer) names.set(o.customerId, o.customer.username || o.customer.azamanId); });

  return {
    list, days, usdc30, ghs30, orders30,
    // The last 15 days and the 15 before, each as its cedi and USDC parts (the page converts).
    late: partsOf(late), early: partsOf(early),
    compare, dow: DOW.map((day, i) => ({ day, orders: byDow[i] })), top, names,
  };
}

export default function Analytics() {
  const { isAdminView } = useAuth() || {};
  const { ready, may } = useMay();
  const c = useCedi();

  const mayInsights = may('analytics.view');
  // The order history is the business's own: needs an orders right, and is not read in admin view.
  const mayOrders = may(['orders.view', 'orders.manage']) && !isAdminView;

  const predictiveQ = useQuery({
    queryKey: ['analytics-predictive'], queryFn: () => analyticsApi.predictive(), enabled: ready && mayInsights,
  });
  const ordersQ = useQuery({
    queryKey: ['analytics-orders'], queryFn: () => ordersApi.listAll(), enabled: ready && mayOrders,
  });
  // The server's own 30-day totals: what someone without an order right reads.
  const totalsQ = useQuery({
    queryKey: ['analytics-customer-30d'], queryFn: () => analyticsApi.customer30d(), enabled: ready && mayInsights && !mayOrders,
  });

  const feed = useMemo(() => (ordersQ.data ? workOut(ordersQ.data) : null), [ordersQ.data]);
  const truncated = Boolean(ordersQ.data?.truncated);
  const total = typeof ordersQ.data?.total === 'number' ? ordersQ.data.total : null;
  const totals = totalsQ.data?.data || null;

  const forecast = predictiveQ.data?.forecast || [];
  const churn = predictiveQ.data?.churnRisk || [];
  const lowStock = predictiveQ.data?.inventoryAlerts || [];
  const peak = Math.max(...forecast.map((f) => f.forecast), 1);

  const figures = mayOrders ? ordersQ : totalsQ;
  const loading = !ready || figures.isLoading;
  const failed = figures.isError;
  const insightsRefused = predictiveQ.isError && isRefusal(predictiveQ.error);
  const unavailableWhy = isAdminView
    ? 'The order history belongs to the business, so it is not read while you look in as an admin.'
    : 'The order history needs the orders.view right.';

  if (ready && !mayInsights && !mayOrders) {
    return (
      <ErrorBoundary>
        <div style={PAGE_STYLE}>
          <PageHead title="Analytics" lede="Orders, demand and customers over the last 30 days." />
          <NoRight what="analytics" right={['analytics.view', 'orders.view']} inline={false} testId="analytics-no-right" />
        </div>
      </ErrorBoundary>
    );
  }

  // A server that sends revenueUsdc answers its totals for paid, delivered and
  // completed orders, per currency (an older one counted every order).
  const paidTotals = Boolean(totals) && totals.revenueUsdc !== undefined;
  const ordersShown = mayOrders ? (feed?.orders30 ?? null) : num(totals?.totalOrders);
  const revenue30 = feed ? c.figure({ ghs: feed.ghs30, usdc: feed.usdc30 }) : null;
  const revenueDelta = feed ? change(c.figure(feed.late).amount, c.figure(feed.early).amount) : null;
  // The days in cedis; null when a day needs converting and there is no rate.
  const chartDays = (() => {
    if (!feed) return null;
    const out = feed.days.map((d) => ({ ...d, figure: cediFigure({ ghs: d.ghs, usdc: d.usdc }, c.rate) }));
    return out.some((d) => d.figure.unavailable) ? null : out.map((d) => ({ ...d, value: d.figure.amount || 0 }));
  })();
  const mark = revenue30?.approx ? '≈ ' : '';
  const money = (v) => `${mark}${c.ghs(v)}`;

  // The line in words over each chart, from the same figures the chart draws.
  const revenueWords = (() => {
    if (!feed) return null;
    if (!(feed.ghs30 > 0) && !(feed.usdc30 > 0)) return 'No orders were completed in the last 30 days.';
    if (!chartDays) return `${RATE_UNAVAILABLE}: the revenue is shown in cedis once the rate is back.`;
    const best = chartDays.reduce((a, d) => (d.value > a.value ? d : a), chartDays[0]);
    return `${c.show(revenue30)} from completed orders. The best day was ${best.date}, with ${c.show(best.figure)}.`;
  })();
  const dowWords = (() => {
    if (!feed) return null;
    const all = feed.dow.reduce((s, d) => s + d.orders, 0);
    if (all === 0) return 'There are no orders in the history yet.';
    const most = Math.max(...feed.dow.map((d) => d.orders));
    const top = feed.dow.filter((d) => d.orders === most).map((d) => `${DAY_NAMES[d.day]}s`);
    const named = top.length > 1 ? `${top.slice(0, -1).join(', ')} and ${top[top.length - 1]}` : top[0];
    return top.length > 1
      ? `${named} are the busiest, with ${count(most)} orders each, of ${count(all)} in all.`
      : `${named} are the busiest, with ${count(most)} of ${count(all)} orders.`;
  })();
  const forecastWords = forecast.length > 0
    ? `About ${count(Math.round(forecast.reduce((s, f) => s + (num(f.forecast) ?? 0), 0)))} orders expected over the next ${forecast.length} days.`
    : null;

  return (
    <ErrorBoundary>
      <div style={PAGE_STYLE}>
        <PageHead title="Analytics" lede="Orders, demand and customers over the last 30 days, and what the numbers suggest." />

        {truncated && (
          <Note testId="orders-truncated-notice">
            These figures use the most recent {count(feed?.list.length)} orders{total != null ? ` of about ${count(total)} on file` : ''}; older ones are outside this window.
          </Note>
        )}
        {!mayOrders && ready && (
          <Note testId="analytics-limited-notice">
            {unavailableWhy} The figures below are the server's own totals for the last 30 days.
          </Note>
        )}
        {insightsRefused && (
          <Problem
            error={predictiveQ.error} what="the analytics request" right="analytics.view"
            testId="analytics-refusal-notice"
          />
        )}

        <div className="i-stat-row">
          {/* With an order right: completed orders, from the order list. Without
              one: the server's own totals. A server that sends revenueUsdc counts
              paid, delivered and completed orders per currency, so its revenue is
              shown; an older one counted every order, cancelled and refunded too,
              so no revenue is worked out from it. */}
          <StatCard
            label="Revenue, 30 days" icon={TrendingUp} loading={loading} failed={failed} testId="analytics-revenue"
            value={mayOrders
              ? (revenue30 ? c.show(revenue30) : null)
              : paidTotals ? c.of({ ghs: totals.revenueGhs ?? null, usdc: totals.revenueUsdc }) : 'Not available'}
            hint={mayOrders
              ? `Completed orders${revenue30?.unavailable ? ` · ${RATE_UNAVAILABLE}` : ''}`
              : paidTotals
                ? 'Paid, delivered or completed orders'
                : 'Needs the orders.view right: the server’s totals count cancelled and refunded orders too'}
            delta={mayOrders ? revenueDelta : null} deltaLabel=" vs the 15 days before"
          />
          <StatCard
            label="Orders, 30 days" icon={ShoppingBag} loading={loading} failed={failed}
            value={count(ordersShown)}
            hint={mayOrders ? 'Completed' : paidTotals ? 'Paid, delivered or completed' : 'Every status'}
          />
          <StatCard
            label="Orders a day" icon={BarChart2} loading={loading} failed={failed || (!loading && ordersShown == null)}
            value={ordersShown == null ? null : ordersShown > 0 && ordersShown < 3 ? 'Under 0.1' : (ordersShown / 30).toLocaleString('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}
          />
          <StatCard
            label="Customers who have gone quiet" icon={Users}
            loading={!ready || predictiveQ.isLoading} failed={predictiveQ.isError || (ready && !mayInsights)}
            value={count(churn.length)} tone={churn.length > 0 ? 'hold' : 'neutral'} hint="From the order history"
          />
        </div>

        <Card>
          <CardHead style={{ flexWrap: 'wrap', rowGap: 10 }}>
            <CardTitle title="Revenue, last 30 days" lede={`Completed orders only, in cedis${mark ? '. ≈: part converted at the current rate' : ''}`} />
          </CardHead>
          <CardBody>
            {!mayOrders ? (
              <Failed inline testId="analytics-unavailable-revenue" title={`${unavailableWhy} The revenue trend is worked out from it.`} />
            ) : ordersQ.isLoading || !ready ? <Skel h={220} />
              : ordersQ.isError ? <Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} />
                : (
                  <>
                    <Summary>{revenueWords}</Summary>
                    {chartDays ? (
                    <ResponsiveContainer width="100%" height={200}>
                      <AreaChart data={chartDays} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke="var(--line)" vertical={false} />
                        <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={false} interval={6} />
                        <YAxis tick={AXIS} tickLine={false} axisLine={false} width={48} />
                        <Tooltip content={<ChartTip money={money} />} cursor={{ stroke: 'var(--line-firm)' }} />
                        <Area type="monotone" dataKey="value" stroke="var(--text-2)" strokeWidth={2} fill="none" dot={lastPointDot(chartDays.length)} activeDot={{ r: 4, fill: 'var(--accent)', stroke: 'var(--surface)' }} name="Revenue" />
                      </AreaChart>
                    </ResponsiveContainer>
                    ) : <RateNote />}
                  </>
                )}
          </CardBody>
        </Card>

        <div className="i-grid-2">
          <Card>
            <CardHead><CardTitle title="Next 7 days" lede="Orders expected, from the last 30 days and the day of the week" /></CardHead>
            <CardBody>
              {!mayInsights ? <NoRight what="the forecast" right="analytics.view" testId="forecast-no-right" />
                : predictiveQ.isError ? (
                  <Problem error={predictiveQ.error} what="the forecast" right="analytics.view" onRetry={() => predictiveQ.refetch()} testId={isRefusal(predictiveQ.error) ? 'forecast-refused' : 'forecast-failed'} />
                ) : predictiveQ.isLoading || !ready ? <Skel h={170} />
                  : (
                    <>
                      {forecastWords && <Summary>{forecastWords}</Summary>}
                      <div style={{ display: 'grid', gap: 10 }}>
                        {forecast.map((f) => (
                          <div key={f.date} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                            <span className="i-small" style={{ width: 120, flex: 'none' }}>{f.date}</span>
                            <div style={{ flex: 1, height: 8, borderRadius: 2, background: 'var(--surface-sunk)', overflow: 'hidden' }}>
                              <div style={{ width: `${Math.min(100, (f.forecast / peak) * 100)}%`, height: '100%', background: 'var(--text-2)' }} />
                            </div>
                            <span className="i-num" style={{ width: 32, textAlign: 'right', font: '600 14px/1.2 var(--font)', color: 'var(--text)' }}>{f.forecast}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
            </CardBody>
          </Card>

          <Card>
            <CardHead><CardTitle title="Busiest days" lede="Orders by day of the week, from the order history" /></CardHead>
            <CardBody>
              {!mayOrders ? <Failed inline testId="analytics-unavailable-dow" title={unavailableWhy} />
                : ordersQ.isLoading || !ready ? <Skel h={170} />
                  : ordersQ.isError ? <Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} />
                    : (
                      <>
                        <Summary>{dowWords}</Summary>
                        <ResponsiveContainer width="100%" height={160}>
                          <BarChart data={feed.dow} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                            <CartesianGrid stroke="var(--line)" vertical={false} />
                            <XAxis dataKey="day" tick={AXIS} tickLine={false} axisLine={false} />
                            <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={32} />
                            <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--surface-sunk)' }} />
                            <Bar dataKey="orders" fill="var(--text-3)" radius={[2, 2, 0, 0]} name="Orders">
                              {feed.dow.map((d, i) => <Cell key={d.day ?? i} fill={i === uniqueMaxIndex(feed.dow, 'orders') ? 'var(--accent)' : 'var(--text-3)'} />)}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </>
                    )}
            </CardBody>
          </Card>
        </div>

        <Card>
          <CardHead><CardTitle title="Customers who have gone quiet" lede="Their last order is well past how often they usually order" /></CardHead>
          <CardBody>
            {!mayInsights ? <NoRight what="the customer insights" right="analytics.view" testId="churn-no-right" />
              : predictiveQ.isError ? (
                <Problem error={predictiveQ.error} what="the customer insights" right="analytics.view" onRetry={() => predictiveQ.refetch()} testId={isRefusal(predictiveQ.error) ? 'churn-refused' : 'churn-failed'} />
              ) : predictiveQ.isLoading || !ready ? <Skel h={120} />
                : churn.length === 0 ? <Empty icon={Users} title="No customers have gone quiet" body="Everyone who orders regularly has ordered recently." />
                  : (
                    <div className="i-rows">
                      {churn.map((c) => {
                        const name = feed?.names.get(c.customerId) || `Customer ${c.customerId}`;
                        const since = daysSince(c.lastOrder);
                        return (
                          <div key={c.customerId} data-testid="churn-row" className="i-row">
                            <span aria-hidden style={{ width: 36, height: 36, flex: 'none', borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)', font: '600 13px/1 var(--font)' }}>{initials(name)}</span>
                            <div className="i-row__main">
                              <div className="i-row__title">{name}</div>
                              <div className="i-row__meta">Last ordered {since} day{since === 1 ? '' : 's'} ago, {num(c.score)?.toFixed(1)}x their usual gap</div>
                            </div>
                            <div className="i-row__end"><Tag tone={c.severity === 'high' ? 'stop' : 'hold'}>{severityWord(c.severity)} risk</Tag></div>
                          </div>
                        );
                      })}
                    </div>
                  )}
          </CardBody>
        </Card>

        <Card>
          <CardHead><CardTitle title="This week and this month" lede="Completed orders, against the week and the month before" /></CardHead>
          {!mayOrders ? <CardBody><Failed inline testId="analytics-unavailable-comparisons" title={unavailableWhy} /></CardBody>
            : ordersQ.isLoading || !ready ? <CardBody><Skel h={110} /></CardBody>
              : ordersQ.isError ? <CardBody><Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} /></CardBody>
                : (() => {
                  const cmp = feed.compare;
                  // Revenue in cedis (≈ when a part is converted); the average is it over every
                  // order. No orders is no average (a dash), not 0.
                  const revenueOf = (s) => c.figure({ ghs: s.ghs, usdc: s.usdc });
                  const averageOf = (s) => {
                    const f = revenueOf(s);
                    return s.n > 0 && f.amount !== null ? { ...f, amount: f.amount / s.n } : { ...f, amount: null };
                  };
                  const rows = [
                    { label: 'Orders', f: (s) => s.n, show: (v) => count(v) },
                    { label: 'Revenue', f: (s) => revenueOf(s).amount, show: (v, s) => c.show(revenueOf(s)) },
                    { label: 'Average order', f: (s) => averageOf(s).amount, show: (v, s) => c.show(averageOf(s)) },
                  ];
                  const arrow = (a, b) => {
                    const d = change(a, b);
                    return d === null ? '—' : `${d >= 0 ? '+' : '-'}${Math.abs(d).toFixed(1)}%`;
                  };
                  return (
                    <div className="i-table-wrap">
                      <table className="i-table" style={{ minWidth: 720 }}>
                        <thead>
                          <tr><th /><th data-numeric>This week</th><th data-numeric>Last week</th><th data-numeric>Change</th><th data-numeric>This month</th><th data-numeric>Last month</th><th data-numeric>Change</th></tr>
                        </thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.label}>
                              <td style={{ fontWeight: 500, color: 'var(--text)' }}>{r.label}</td>
                              <td data-numeric>{r.show(r.f(cmp.thisWeek), cmp.thisWeek)}</td>
                              <td data-numeric>{r.show(r.f(cmp.lastWeek), cmp.lastWeek)}</td>
                              <td data-numeric>{arrow(r.f(cmp.thisWeek), r.f(cmp.lastWeek))}</td>
                              <td data-numeric>{r.show(r.f(cmp.thisMonth), cmp.thisMonth)}</td>
                              <td data-numeric>{r.show(r.f(cmp.lastMonth), cmp.lastMonth)}</td>
                              <td data-numeric>{arrow(r.f(cmp.thisMonth), r.f(cmp.lastMonth))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
        </Card>

        <div className="i-grid-2">
          <Card>
            <CardHead><CardTitle title="Best sellers" lede="What completed orders were most for" /></CardHead>
            <CardBody>
              {!mayOrders ? <Failed inline testId="analytics-unavailable-products" title={unavailableWhy} />
                : ordersQ.isLoading || !ready ? <Skel h={120} />
                  : ordersQ.isError ? <Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} />
                    : feed.top.length === 0 ? <Empty icon={Package} title="No completed orders yet" body="Best sellers appear once orders are completed." />
                      : (
                        <div className="i-rows">
                          {feed.top.map((t, i) => (
                            <div key={t.name} className="i-row" style={{ justifyContent: 'flex-start' }}>
                              <span className="i-num" style={{ width: 20, flex: 'none', textAlign: 'center', font: '600 14px/1 var(--font)', color: 'var(--text-3)' }}>{i + 1}</span>
                              <div className="i-row__main">
                                <div className="i-row__title">{t.name}</div>
                                <div className="i-row__meta">
                                  {t.count} order{t.count === 1 ? '' : 's'}
                                  {t.usdc > 0 || t.ghs > 0 ? ` · ${c.of({ ghs: t.ghs, usdc: t.usdc })}` : ''}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
            </CardBody>
          </Card>

          <Card>
            <CardHead><CardTitle title="Running low" lede="Stock at or under twice its minimum" /></CardHead>
            {!mayInsights ? <CardBody><NoRight what="the stock alerts" right="analytics.view" /></CardBody>
              : predictiveQ.isError ? <CardBody><Problem error={predictiveQ.error} what="the stock alerts" right="analytics.view" onRetry={() => predictiveQ.refetch()} /></CardBody>
                : predictiveQ.isLoading || !ready ? <CardBody><Skel h={110} /></CardBody>
                  : lowStock.length === 0 ? <Empty icon={PackageOpen} title="Nothing is running low" body="Every stock item is above twice its minimum." />
                    : (
                      <div className="i-table-wrap">
                        <table className="i-table">
                          <thead><tr><th>Item</th><th data-numeric>In stock</th><th data-numeric>Minimum</th><th>Level</th></tr></thead>
                          <tbody>
                            {lowStock.map((p) => (
                              <tr key={p.id}>
                                <td style={{ fontWeight: 500, color: 'var(--text)' }}>{p.name}</td>
                                <td data-numeric>{p.currentStock} {p.unit}</td>
                                <td data-numeric>{p.minimumStock} {p.unit}</td>
                                <td><Tag tone={p.severity === 'critical' ? 'stop' : 'hold'}>{severityWord(p.severity)}</Tag></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
          </Card>
        </div>
      </div>
    </ErrorBoundary>
  );
}
