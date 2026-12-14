/**
 * Business groups: the businesses one person owns, side by side.
 *
 * GET /api/business-os/group-stats finds the businesses the CALLER owns (not
 * the ones they work for or look in on) and answers { totalRevenue, totalOrders,
 * totalEmployees, avgRating, businesses: [{ id, name, type, revenue, orders,
 * employees, rating, delta, location }] }. `type` is the business category;
 * `revenue` is the business's lifetime volume (a stored total, in USDC,
 * shown in cedis at the current rate and marked ≈: src/lib/cedi.js);
 * `orders` is the last 30 days; `delta` is the change in orders on the 30 days
 * before; `rating` 0 means not rated yet.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, Layers, ShoppingBag, Star, Users, TrendingUp } from '@/components/icons';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { request } from '@/lib/apiCore';
import { Card, CardHead, CardBody, PageHead, StatCard, Empty, Skel, Tabs, Tag } from '@/components/instrument';
import { Problem } from '@/components/growth/Problem';
import { num, count, useMay, PAGE_STYLE } from '@/lib/growthShared';
import { RateNote, useCedi } from '@/lib/CediRate';

const TICK = { fontSize: 13, fill: 'var(--text-3)' };
const METRICS = [
  // Volume is kept in USDC: converted to cedis (`money`), the chart drawn from the cedi values.
  { value: 'revenue', label: 'Volume', money: true },
  { value: 'orders', label: 'Orders, 30 days', show: (v) => count(v) },
  { value: 'employees', label: 'Staff', show: (v) => count(v) },
];
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(Math.round(n)));

/**
 * The height of one bar. A figure the server did not send has no bar (null), never a bar of 0;
 * money is converted at the rate, and has no bar at all while there is no rate.
 */
export function barValue(v, money, rate) {
  const n = num(v);
  if (n === null) return null;
  if (!money) return n;
  return rate === null || rate === undefined ? null : n * rate;
}

export default function BusinessGroups() {
  const { ready } = useMay();
  const c = useCedi();
  const [metric, setMetric] = useState('revenue');
  const q = useQuery({ queryKey: ['group-stats'], queryFn: () => request('/api/business-os/group-stats'), enabled: ready, staleTime: 2 * 60_000 });
  const list = q.data?.businesses || [];
  const found = METRICS.find((m) => m.value === metric);
  // A money metric shows each figure in cedis; its bars are the cedi values (none without a rate).
  const chosen = found.money ? { ...found, show: (v) => c.usdc(v) } : found;
  const toValue = (v) => barValue(v, found.money, c.rate);
  const data = list.map((b) => ({ name: (b.name || '').slice(0, 14), value: toValue(b[metric]) }));
  // Bars are neutral ink; the accent marks the single leading business (none when tied or all zero).
  const topValue = data.length ? Math.max(0, ...data.map((d) => d.value ?? 0)) : 0;
  const leader = topValue > 0 && data.filter((d) => d.value === topValue).length === 1 ? data.findIndex((d) => d.value === topValue) : -1;
  const noRateForChart = found.money && c.rate === null;
  const loading = q.isLoading || !ready;
  const rated = num(q.data?.avgRating) > 0;

  return (
    <div style={PAGE_STYLE}>
      <PageHead title="Business groups" lede="The businesses you own, side by side." />

      {q.isError ? (
        <Card><Problem error={q.error} what="your group figures" inline={false} onRetry={() => q.refetch()} testId="groups-failed" /></Card>
      ) : (
        <>
          <div className="i-stat-row">
            <StatCard label="Volume" icon={TrendingUp} loading={loading} value={c.usdc(q.data?.totalRevenue)} hint="Lifetime, in cedis" />
            <StatCard label="Orders, 30 days" icon={ShoppingBag} loading={loading} value={count(q.data?.totalOrders)} />
            <StatCard label="Staff" icon={Users} loading={loading} value={count(q.data?.totalEmployees)} />
            <StatCard label="Average rating" icon={Star} loading={loading} value={rated ? num(q.data.avgRating).toFixed(1) : '—'} hint={rated ? 'Of the businesses that are rated' : 'No business is rated yet'} />
          </div>

          {loading ? <Skel h={320} style={{ borderRadius: 'var(--r5)' }} /> : list.length === 0 ? (
            <Card>
              <Empty
                icon={Layers} title="You do not own a business yet"
                body="Group figures cover the businesses you own. Businesses you work for, or look in on as an admin, are not counted here."
              />
            </Card>
          ) : (
            <div className="i-grid-2">
              <Card>
                <CardHead style={{ flexWrap: 'wrap', rowGap: 10 }}>
                  <div><h2 className="i-h3">Side by side</h2><p className="i-small" style={{ margin: '2px 0 0', fontWeight: 400 }}>{list.length === 1 ? 'Add a second business to compare' : 'One bar for each business'}</p></div>
                  <Tabs value={metric} onValueChange={setMetric} options={METRICS.map((m) => ({ value: m.value, label: m.label }))} label="Compare by" />
                </CardHead>
                <CardBody>
                  {noRateForChart ? <RateNote /> : (
                  <ResponsiveContainer width="100%" height={230}>
                    <BarChart data={data} barCategoryGap="30%">
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={TICK} />
                      <YAxis axisLine={false} tickLine={false} tick={TICK} tickFormatter={short} width={44} />
                      <Tooltip cursor={{ fill: 'var(--surface-sunk)' }} formatter={(v) => (v === null || v === undefined ? '—' : found.money ? `≈ ${c.ghs(v)}` : chosen.show(v))} contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line-firm)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }} />
                      <Bar dataKey="value" fill="var(--text-3)" radius={[6, 6, 0, 0]}>
                        {data.map((d, i) => <Cell key={d.name ?? i} fill={i === leader ? 'var(--accent)' : 'var(--text-3)'} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                  )}
                </CardBody>
              </Card>

              <Card>
                <CardHead><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><h2 className="i-h3">Your businesses</h2><span className="i-count">{list.length}</span></div></CardHead>
                <CardBody>
                  <div className="i-rows">
                    {list.map((b) => (
                      <div key={b.id} className="i-row">
                        <span style={{ width: 36, height: 36, flex: 'none', borderRadius: 'var(--r2)', display: 'grid', placeItems: 'center', font: '600 15px/1 var(--font)', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>{(b.name || 'B').charAt(0)}</span>
                        <div className="i-row__main">
                          <div className="i-row__title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</div>
                          <div className="i-row__meta" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.location} · {num(b.rating) > 0 ? `${num(b.rating).toFixed(1)} stars` : 'not rated yet'}</div>
                        </div>
                        <div className="i-row__end" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                          <div className="i-num" style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>{chosen.show(b[metric])}</div>
                          {metric === 'orders' && num(b.delta) !== 0 && num(b.delta) !== null && (
                            <Tag tone={b.delta > 0 ? 'go' : 'stop'}>{b.delta > 0 ? <ArrowUpRight size={14} strokeWidth={1.75} /> : <ArrowDownRight size={14} strokeWidth={1.75} />}{Math.abs(b.delta)}%</Tag>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardBody>
              </Card>
            </div>
          )}

        </>
      )}
    </div>
  );
}
