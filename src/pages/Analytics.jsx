/**
 * Analytics: orders, demand and customers over the last 30 days, and what the
 * server suggests (a 7-day forecast, customers who have gone quiet, stock that
 * is running low).
 *
 * Two feeds, two rights:
 *   • the order history (GET /api/business/orders) needs orders.view or
 *     orders.manage and belongs to the business, so it is not read in admin
 *     view. Revenue, the busiest days, comparisons and top products are worked
 *     out from it. Money is shown per currency: the order carries amountUsdc
 *     or, for a cedi order, amountGhs.
 *   • the insights (GET /api/business-os/analytics/predictive and .../customer)
 *     need analytics.view. Someone with that right but no order right reads the
 *     figures from the server's own 30-day totals.
 * A request that failed is said to have failed; it is never drawn as a zero.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from 'recharts';
import { Info, Package, ShoppingBag, TrendingUp, Users, BarChart2, PackageOpen } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { orders as ordersApi, analytics as analyticsApi } from '@/lib/api';
import {
  Card, CardHead, CardBody, PageHead, StatCard, Empty, Failed, Skel, Tag, Segmented,
} from '@/components/instrument';
import ErrorBoundary from '@/components/ErrorBoundary';
import { Problem, NoRight } from '@/components/growth/Problem';
import {
  num, usdc, ghs, count, useMay, initials, daysSince, isRefusal, PAGE_STYLE,
} from '@/lib/growthShared';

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

/** A plain note: something to know, not something that failed. */
function Note({ testId, children }) {
  return (
    <div data-testid={testId} className="i-failed i-failed--inline" role="status">
      <Info size={15} style={{ flex: 'none' }} />
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
    </div>
  );
}

function ChartTip({ active, payload, label, money }) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'var(--surface-raise)', border: '1px solid var(--line-firm)', borderRadius: 10, padding: '6px 10px', fontSize: 12 }}>
      <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>{label}</div>
      {payload.map((p) => (
        <div key={p.name} style={{ color: 'var(--text)', fontWeight: 600 }}>{p.name}: {money ? money(p.value) : p.value}</div>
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
    hasGhs: completed.some((o) => ghsOf(o) > 0),
    deltaUsdc: change(late.reduce((s, d) => s + d.usdc, 0), early.reduce((s, d) => s + d.usdc, 0)),
    deltaGhs: change(late.reduce((s, d) => s + d.ghs, 0), early.reduce((s, d) => s + d.ghs, 0)),
    compare, dow: DOW.map((day, i) => ({ day, orders: byDow[i] })), top, names,
  };
}

export default function Analytics() {
  const { isAdminView } = useAuth() || {};
  const { ready, may } = useMay();
  const [currency, setCurrency] = useState('USDC');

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

  const showCedis = Boolean(feed?.hasGhs);
  // A server that sends revenueUsdc answers its totals for paid, delivered and
  // completed orders, per currency (an older one counted every order).
  const paidTotals = Boolean(totals) && totals.revenueUsdc !== undefined;
  const ordersShown = mayOrders ? (feed?.orders30 ?? null) : num(totals?.totalOrders);
  const chartCurrency = showCedis ? currency : 'USDC';
  const chartKey = chartCurrency === 'GHS' ? 'ghs' : 'usdc';
  const money = chartCurrency === 'GHS' ? ghs : usdc;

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
            value={mayOrders ? usdc(feed?.usdc30) : paidTotals ? usdc(totals.revenueUsdc) : 'Not available'}
            hint={mayOrders
              ? 'Completed orders paid in USDC'
              : paidTotals
                ? 'Paid, delivered or completed orders paid in USDC'
                : 'Needs the orders.view right: the server’s totals count cancelled and refunded orders too'}
            delta={mayOrders ? feed?.deltaUsdc : null} deltaLabel=" vs the 15 days before"
          />
          {showCedis && (
            <StatCard
              label="Revenue in cedis, 30 days" icon={TrendingUp} loading={loading} failed={failed}
              value={ghs(feed.ghs30)} hint="Completed orders paid in cedis" delta={feed.deltaGhs} deltaLabel=" vs the 15 days before"
            />
          )}
          {!mayOrders && paidTotals && (num(totals.ordersGhs) ?? 0) > 0 && (
            <StatCard
              label="Revenue in cedis, 30 days" icon={TrendingUp} loading={loading} failed={failed}
              value={ghs(totals.revenueGhs)} hint="Paid, delivered or completed orders paid in cedis"
            />
          )}
          <StatCard
            label="Orders, 30 days" icon={ShoppingBag} loading={loading} failed={failed}
            value={count(ordersShown)}
            hint={mayOrders ? 'Completed' : paidTotals ? 'Paid, delivered or completed' : 'Every status'}
          />
          <StatCard
            label="Orders a day" icon={BarChart2} loading={loading} failed={failed || (!loading && ordersShown == null)}
            value={ordersShown == null ? null : (ordersShown / 30).toLocaleString('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}
          />
          <StatCard
            label="Customers who have gone quiet" icon={Users}
            loading={!ready || predictiveQ.isLoading} failed={predictiveQ.isError || (ready && !mayInsights)}
            value={count(churn.length)} tone={churn.length > 0 ? 'hold' : 'neutral'} hint="From the order history"
          />
        </div>

        <Card>
          <CardHead>
            <div>
              <h2 className="i-h2">Revenue, last 30 days</h2>
              <p className="i-section__lede">Completed orders only{showCedis ? '; one currency at a time' : ''}</p>
            </div>
            {showCedis && (
              <Segmented value={currency} onValueChange={setCurrency} options={[{ value: 'USDC', label: 'USDC' }, { value: 'GHS', label: 'GH₵' }]} label="Currency" />
            )}
          </CardHead>
          <CardBody>
            {!mayOrders ? (
              <Failed inline testId="analytics-unavailable-revenue" title={`${unavailableWhy} The revenue trend is worked out from it.`} />
            ) : ordersQ.isLoading || !ready ? <Skel h={200} />
              : ordersQ.isError ? <Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} />
                : (
                  <ResponsiveContainer width="100%" height={200}>
                    <AreaChart data={feed.days} margin={{ top: 4, right: 4, left: -10, bottom: 0 }}>
                      <defs>
                        <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.25} />
                          <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="var(--line)" strokeOpacity={0.5} vertical={false} strokeDasharray="3 3" />
                      <XAxis dataKey="date" tick={{ fill: 'var(--text-3)', fontSize: 10 }} tickLine={false} axisLine={false} interval={6} />
                      <YAxis tick={{ fill: 'var(--text-3)', fontSize: 10 }} tickLine={false} axisLine={false} />
                      <Tooltip content={<ChartTip money={money} />} />
                      <Area type="monotone" dataKey={chartKey} stroke="var(--accent-ink)" strokeWidth={2} fill="url(#revGrad)" dot={false} name="Revenue" />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
          </CardBody>
        </Card>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))' }}>
          <Card>
            <CardHead>
              <div>
                <h2 className="i-h2">Next 7 days</h2>
                <p className="i-section__lede">Orders expected, from the last 30 days and the day of the week</p>
              </div>
            </CardHead>
            <CardBody>
              {!mayInsights ? <NoRight what="the forecast" right="analytics.view" testId="forecast-no-right" />
                : predictiveQ.isError ? (
                  <Problem error={predictiveQ.error} what="the forecast" right="analytics.view" onRetry={() => predictiveQ.refetch()} testId={isRefusal(predictiveQ.error) ? 'forecast-refused' : 'forecast-failed'} />
                ) : predictiveQ.isLoading || !ready ? <Skel h={150} />
                  : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {forecast.map((f) => (
                        <div key={f.date} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span style={{ width: 112, flex: 'none', fontSize: 12, color: 'var(--text-3)' }}>{f.date}</span>
                          <div style={{ flex: 1, height: 8, borderRadius: 99, background: 'var(--surface-sunk)', overflow: 'hidden' }}>
                            <div style={{ width: `${Math.min(100, (f.forecast / peak) * 100)}%`, height: '100%', background: 'var(--accent)', borderRadius: 99 }} />
                          </div>
                          <span className="i-num" style={{ width: 28, textAlign: 'right', fontWeight: 650, fontSize: 12.5 }}>{f.forecast}</span>
                        </div>
                      ))}
                    </div>
                  )}
            </CardBody>
          </Card>

          <Card>
            <CardHead>
              <div>
                <h2 className="i-h2">Busiest days</h2>
                <p className="i-section__lede">Orders by day of the week, from the order history</p>
              </div>
            </CardHead>
            <CardBody>
              {!mayOrders ? <Failed inline testId="analytics-unavailable-dow" title={unavailableWhy} />
                : ordersQ.isLoading || !ready ? <Skel h={150} />
                  : ordersQ.isError ? <Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} />
                    : (
                      <ResponsiveContainer width="100%" height={160}>
                        <BarChart data={feed.dow} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                          <CartesianGrid stroke="var(--line)" strokeOpacity={0.5} vertical={false} strokeDasharray="3 3" />
                          <XAxis dataKey="day" tick={{ fill: 'var(--text-3)', fontSize: 11 }} tickLine={false} axisLine={false} />
                          <YAxis tick={{ fill: 'var(--text-3)', fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                          <Tooltip content={<ChartTip />} />
                          <Bar dataKey="orders" fill="var(--accent)" radius={[4, 4, 0, 0]} name="Orders" />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
            </CardBody>
          </Card>
        </div>

        <Card>
          <CardHead>
            <div>
              <h2 className="i-h2">Customers who have gone quiet</h2>
              <p className="i-section__lede">Their last order is well past how often they usually order</p>
            </div>
          </CardHead>
          <CardBody>
            {!mayInsights ? <NoRight what="the customer insights" right="analytics.view" testId="churn-no-right" />
              : predictiveQ.isError ? (
                <Problem error={predictiveQ.error} what="the customer insights" right="analytics.view" onRetry={() => predictiveQ.refetch()} testId={isRefusal(predictiveQ.error) ? 'churn-refused' : 'churn-failed'} />
              ) : predictiveQ.isLoading || !ready ? <Skel h={120} />
                : churn.length === 0 ? <Empty icon={Users} title="No customers have gone quiet" body="Everyone who orders regularly has ordered recently." />
                  : (
                    <div style={{ display: 'grid', gap: 6 }}>
                      {churn.map((c) => {
                        const name = feed?.names.get(c.customerId) || `Customer ${c.customerId}`;
                        const since = daysSince(c.lastOrder);
                        return (
                          <div key={c.customerId} data-testid="churn-row" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 10px', borderRadius: 'var(--r3)', background: 'var(--surface-sunk)' }}>
                            <span style={{ width: 32, height: 32, borderRadius: 99, display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', color: 'var(--accent-ink)', fontWeight: 700, fontSize: 11.5 }}>{initials(name)}</span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 620, fontSize: 13 }}>{name}</div>
                              <div style={{ fontSize: 12, color: 'var(--text-3)' }}>Last ordered {since} day{since === 1 ? '' : 's'} ago, {num(c.score)?.toFixed(1)}x their usual gap</div>
                            </div>
                            <Tag tone={c.severity === 'high' ? 'stop' : 'hold'}>{c.severity} risk</Tag>
                          </div>
                        );
                      })}
                    </div>
                  )}
          </CardBody>
        </Card>

        <Card flush>
          <CardHead>
            <div>
              <h2 className="i-h2">This week and this month</h2>
              <p className="i-section__lede">Completed orders, against the week and the month before</p>
            </div>
          </CardHead>
          {!mayOrders ? <div style={{ padding: 12 }}><Failed inline testId="analytics-unavailable-comparisons" title={unavailableWhy} /></div>
            : ordersQ.isLoading || !ready ? <CardBody><Skel h={110} /></CardBody>
              : ordersQ.isError ? <CardBody><Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} /></CardBody>
                : (() => {
                  const c = feed.compare;
                  const rows = [
                    { label: 'Orders', f: (s) => s.n, show: (v) => count(v) },
                    { label: 'Revenue, USDC', f: (s) => s.usdc, show: usdc },
                    ...(feed.hasGhs ? [{ label: 'Revenue, cedis', f: (s) => s.ghs, show: ghs }] : []),
                    // Each currency's average over that currency's orders only: never a dollar
                    // sum divided by cedi orders too. No orders is no average (a dash), not $0.
                    { label: 'Average order, USDC', f: (s) => (s.usdcN > 0 ? s.usdc / s.usdcN : null), show: usdc },
                    ...(feed.hasGhs ? [{ label: 'Average order, cedis', f: (s) => (s.ghsN > 0 ? s.ghs / s.ghsN : null), show: ghs }] : []),
                  ];
                  const arrow = (a, b) => {
                    const d = change(a, b);
                    return d === null ? '—' : `${d >= 0 ? '+' : '-'}${Math.abs(d).toFixed(1)}%`;
                  };
                  return (
                    <table className="i-table">
                      <thead>
                        <tr><th /><th data-numeric>This week</th><th data-numeric>Last week</th><th data-numeric>Change</th><th data-numeric>This month</th><th data-numeric>Last month</th><th data-numeric>Change</th></tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.label}>
                            <td>{r.label}</td>
                            <td data-numeric>{r.show(r.f(c.thisWeek))}</td>
                            <td data-numeric>{r.show(r.f(c.lastWeek))}</td>
                            <td data-numeric>{arrow(r.f(c.thisWeek), r.f(c.lastWeek))}</td>
                            <td data-numeric>{r.show(r.f(c.thisMonth))}</td>
                            <td data-numeric>{r.show(r.f(c.lastMonth))}</td>
                            <td data-numeric>{arrow(r.f(c.thisMonth), r.f(c.lastMonth))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
        </Card>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))' }}>
          <Card>
            <CardHead>
              <div>
                <h2 className="i-h2">Best sellers</h2>
                <p className="i-section__lede">What completed orders were most for</p>
              </div>
            </CardHead>
            <CardBody>
              {!mayOrders ? <Failed inline testId="analytics-unavailable-products" title={unavailableWhy} />
                : ordersQ.isLoading || !ready ? <Skel h={120} />
                  : ordersQ.isError ? <Problem error={ordersQ.error} what="the order history" right={['orders.view', 'orders.manage']} onRetry={() => ordersQ.refetch()} />
                    : feed.top.length === 0 ? <Empty icon={Package} title="No completed orders yet" body="Best sellers appear once orders are completed." />
                      : (
                        <div style={{ display: 'grid', gap: 8 }}>
                          {feed.top.map((t, i) => (
                            <div key={t.name} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                              <span className="i-num" style={{ width: 20, textAlign: 'center', fontWeight: 700, color: 'var(--text-3)' }}>{i + 1}</span>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 620, fontSize: 13 }}>{t.name}</div>
                                <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
                                  {t.count} order{t.count === 1 ? '' : 's'}
                                  {t.usdc > 0 ? ` · ${usdc(t.usdc)}` : ''}{t.ghs > 0 ? ` · ${ghs(t.ghs)}` : ''}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
            </CardBody>
          </Card>

          <Card flush>
            <CardHead>
              <div>
                <h2 className="i-h2">Running low</h2>
                <p className="i-section__lede">Stock at or under twice its minimum</p>
              </div>
            </CardHead>
            {!mayInsights ? <div style={{ padding: 12 }}><NoRight what="the stock alerts" right="analytics.view" /></div>
              : predictiveQ.isError ? <div style={{ padding: 12 }}><Problem error={predictiveQ.error} what="the stock alerts" right="analytics.view" onRetry={() => predictiveQ.refetch()} /></div>
                : predictiveQ.isLoading || !ready ? <CardBody><Skel h={110} /></CardBody>
                  : lowStock.length === 0 ? <Empty icon={PackageOpen} title="Nothing is running low" body="Every stock item is above twice its minimum." />
                    : (
                      <table className="i-table">
                        <thead><tr><th>Item</th><th data-numeric>In stock</th><th data-numeric>Minimum</th><th>Level</th></tr></thead>
                        <tbody>
                          {lowStock.map((p) => (
                            <tr key={p.id}>
                              <td>{p.name}</td>
                              <td data-numeric>{p.currentStock} {p.unit}</td>
                              <td data-numeric>{p.minimumStock} {p.unit}</td>
                              <td><Tag tone={p.severity === 'critical' ? 'stop' : 'hold'}>{p.severity}</Tag></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
          </Card>
        </div>
      </div>
    </ErrorBoundary>
  );
}
