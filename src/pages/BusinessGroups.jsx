/**
 * Business groups: the businesses one person owns, side by side.
 *
 * GET /api/business-os/group-stats finds the businesses the CALLER owns (not
 * the ones they work for or look in on) and answers { totalRevenue, totalOrders,
 * totalEmployees, avgRating, businesses: [{ id, name, type, revenue, orders,
 * employees, rating, delta, location }] }. `type` is the business category;
 * `revenue` is the business's lifetime volume (a stored total, in USDC);
 * `orders` is the last 30 days; `delta` is the change in orders on the 30 days
 * before; `rating` 0 means not rated yet.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, Layers, ShoppingBag, Star, Users, TrendingUp } from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { request } from '@/lib/apiCore';
import { Card, CardHead, CardBody, PageHead, StatCard, Empty, Skel, Tabs, Tag } from '@/components/instrument';
import { Problem } from '@/components/growth/Problem';
import { num, usdc, count, useMay, PAGE_STYLE } from '@/lib/growthShared';

const COLOUR = {
  FOOD_BEVERAGE: 'var(--hold)', HOSPITALITY: 'var(--cool)', REAL_ESTATE: 'var(--cool)', LOGISTICS: 'var(--go)', RETAIL: 'var(--accent)',
};
const METRICS = [
  { value: 'revenue', label: 'Volume', show: (v) => usdc(v, 0) },
  { value: 'orders', label: 'Orders, 30 days', show: (v) => count(v) },
  { value: 'employees', label: 'Staff', show: (v) => count(v) },
];
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(Math.round(n)));

export default function BusinessGroups() {
  const { ready } = useMay();
  const [metric, setMetric] = useState('revenue');
  const q = useQuery({ queryKey: ['group-stats'], queryFn: () => request('/api/business-os/group-stats'), enabled: ready, staleTime: 2 * 60_000 });
  const list = q.data?.businesses || [];
  const chosen = METRICS.find((m) => m.value === metric);
  const data = list.map((b) => ({ name: (b.name || '').slice(0, 14), value: num(b[metric]) ?? 0, fill: COLOUR[b.type] || 'var(--text-3)' }));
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
            <StatCard label="Volume" icon={TrendingUp} loading={loading} value={usdc(q.data?.totalRevenue, 0)} hint="Lifetime, USDC" />
            <StatCard label="Orders, 30 days" icon={ShoppingBag} loading={loading} value={count(q.data?.totalOrders)} />
            <StatCard label="Staff" icon={Users} loading={loading} value={count(q.data?.totalEmployees)} />
            <StatCard label="Average rating" icon={Star} loading={loading} value={rated ? num(q.data.avgRating).toFixed(1) : '—'} hint={rated ? 'Of the businesses that are rated' : 'No business is rated yet'} />
          </div>

          {loading ? <Skel h={240} /> : list.length === 0 ? (
            <Card>
              <Empty
                icon={Layers} title="You do not own a business yet"
                body="Group figures cover the businesses you own. Businesses you work for, or look in on as an admin, are not counted here."
              />
            </Card>
          ) : (
            <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
              <Card>
                <CardHead>
                  <div><h2 className="i-h2">Side by side</h2><p className="i-section__lede">{list.length === 1 ? 'Add a second business to compare' : 'One bar for each business'}</p></div>
                  <Tabs value={metric} onValueChange={setMetric} options={METRICS.map((m) => ({ value: m.value, label: m.label }))} label="Compare by" />
                </CardHead>
                <CardBody>
                  <ResponsiveContainer width="100%" height={230}>
                    <BarChart data={data} barCategoryGap="30%">
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: 'var(--text-3)' }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: 'var(--text-3)' }} tickFormatter={short} />
                      <Tooltip cursor={{ fill: 'var(--surface-sunk)' }} formatter={(v) => chosen.show(v)} contentStyle={{ background: 'var(--surface-raise)', border: '1px solid var(--line-firm)', borderRadius: 10, color: 'var(--text)' }} />
                      <Bar dataKey="value" radius={[6, 6, 0, 0]}>{data.map((d) => <Cell key={d.name} fill={d.fill} />)}</Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </CardBody>
              </Card>

              <Card flush>
                <CardHead><div><h2 className="i-h2">Your businesses</h2><p className="i-section__lede">{list.length} in the group</p></div></CardHead>
                <div style={{ display: 'grid' }}>
                  {list.map((b) => (
                    <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderTop: '1px solid var(--line)' }}>
                      <span style={{ width: 34, height: 34, flex: 'none', borderRadius: 11, display: 'grid', placeItems: 'center', fontWeight: 700, background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}>{(b.name || 'B').charAt(0)}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 650, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.location} · {num(b.rating) > 0 ? `${num(b.rating).toFixed(1)} stars` : 'not rated yet'}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="i-num" style={{ fontWeight: 700, fontSize: 13 }}>{chosen.show(b[metric])}</div>
                        {metric === 'orders' && num(b.delta) !== 0 && num(b.delta) !== null && (
                          <Tag tone={b.delta > 0 ? 'go' : 'stop'}>{b.delta > 0 ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}{Math.abs(b.delta)}%</Tag>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}

        </>
      )}
    </div>
  );
}
