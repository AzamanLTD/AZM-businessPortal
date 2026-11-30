// src/pages/StorefrontAnalytics.jsx
// Traffic: views, taps and orders from the published storefront.
//
// GET /api/storefront/me/analytics?days= (storefront.manage) answers
// { summary, byEventType, timeSeries, widgetEngagement, ctaBreakdown,
//   trafficSources, orderStats: { totalOrders, totalOrderValue, pendingOrders } }.
// The order value is the sum of the USDC amounts only. When the server cannot
// find the business for the request (it answers 400 "Business profile
// required.") the page says traffic is not available yet; it draws no zeros.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell, Legend,
} from 'recharts';
import { BarChart2, Eye, MousePointerClick, ShoppingBag, Target, TrendingUp, Users } from 'lucide-react';
import { storefrontApi } from '@/services/storefrontApi';
import { Card, CardHead, CardBody, PageHead, StatCard, Empty, Failed, Skel, Tabs } from '@/components/instrument';
import { NoRight, Problem } from '@/components/growth/Problem';
import { num, usdc, count, useMay, statusOf, isRefusal, PAGE_STYLE } from '@/lib/growthShared';

const RANGES = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }];
const WIDGETS = {
  hero_header: 'Hero banner', quick_info_bar: 'Info bar', product_grid: 'Product grid', showcase_gallery: 'Gallery',
  review_carousel: 'Reviews', contact_card: 'Contact', location_map: 'Map', action_buttons: 'Action buttons',
  video_player: 'Video', promo_banner: 'Promo banner', social_feed: 'Social feed', live_stats: 'Live stats',
  animated_counter: 'Counter', custom_html: 'Custom HTML', gradient_hero: 'Gradient hero',
};
const CTAS = { order: 'Order', book: 'Book', follow: 'Follow', share: 'Share', call: 'Call', directions: 'Directions', message: 'Message' };
const SLICES = ['var(--accent)', 'var(--go)', 'var(--hold)', 'var(--cool)', 'var(--stop)', 'var(--text-3)', 'var(--accent-ink)'];
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const AXIS = { fill: 'var(--text-3)', fontSize: 11 };

function Tip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'var(--surface-raise)', border: '1px solid var(--line-firm)', borderRadius: 10, padding: '6px 10px', fontSize: 12 }}>
      <div style={{ color: 'var(--text-3)' }}>{label}</div>
      {payload.map((p) => <div key={p.name} style={{ fontWeight: 600 }}>{p.name}: {p.value}</div>)}
    </div>
  );
}

export default function StorefrontAnalytics() {
  const { ready, may } = useMay();
  const [days, setDays] = useState(30);
  const canSee = may('storefront.manage');

  const q = useQuery({
    queryKey: ['storefront-analytics', days], queryFn: () => storefrontApi.getAnalytics(days), enabled: ready && canSee, retry: false,
  });
  const a = q.data || null;
  const summary = a?.summary || {};

  const series = useMemo(() => (a?.timeSeries || []).map((d) => ({
    date: String(d.date).split('-').slice(1).join('/'), views: d.views, clicks: d.clicks + d.interactions,
  })), [a]);
  const widgets = useMemo(() => (a?.widgetEngagement || []).map((w) => ({
    widget: WIDGETS[w.widgetType] || w.widgetType, views: w.views, clicks: w.clicks + w.taps,
  })), [a]);
  const ctas = useMemo(() => Object.entries(a?.ctaBreakdown || {}).map(([k, v]) => ({ name: CTAS[k] || title(k), value: v })), [a]);
  const sources = useMemo(() => Object.entries(a?.trafficSources || {}).map(([k, v]) => ({ name: title(k), value: v })), [a]);
  const events = useMemo(() => Object.entries(a?.byEventType || {}).sort(([, x], [, y]) => y - x), [a]);

  if (ready && !canSee) {
    return (
      <div style={PAGE_STYLE}>
        <PageHead title="Traffic" lede="Views, taps and orders from your published storefront." />
        <NoRight what="traffic" right="storefront.manage" inline={false} testId="traffic-no-right" />
      </div>
    );
  }

  const notYet = q.isError && !isRefusal(q.error) && statusOf(q.error) === 400;
  const totalViews = num(summary.totalViews) === null ? null : num(summary.totalViews) + (num(summary.totalWidgetViews) ?? 0);
  const hasData = num(summary.totalEvents) > 0;
  const sourceTotal = sources.reduce((s, x) => s + x.value, 0);

  return (
    <div style={PAGE_STYLE}>
      <PageHead title="Traffic" lede="Views, taps and orders from your published storefront.">
        <Tabs value={days} onValueChange={setDays} options={RANGES} label="Period" />
      </PageHead>

      {q.isError ? (
        <Card>
          {notYet
            ? <Failed testId="traffic-failed" title="Traffic is not available yet." body="The server could not find your business for this request." onRetry={() => q.refetch()} />
            : <Problem error={q.error} what="your traffic" right="storefront.manage" inline={false} onRetry={() => q.refetch()} testId="traffic-failed" />}
        </Card>
      ) : (
        <>
          <div className="i-stat-row">
            <StatCard label="Views" icon={Eye} loading={q.isLoading || !ready} value={count(totalViews)} hint="Storefront and widget views" />
            <StatCard label="Taps on buttons" icon={MousePointerClick} loading={q.isLoading || !ready} value={count(summary.totalCTAClicks)} />
            <StatCard label="Visitors" icon={Users} loading={q.isLoading || !ready} value={count(summary.uniqueVisitors)} />
            <StatCard label="Tap rate" icon={Target} loading={q.isLoading || !ready} value={summary.avgCTR == null ? '—' : `${summary.avgCTR}%`} hint="Button taps per storefront view" />
            <StatCard
              label="Orders placed" icon={ShoppingBag} loading={q.isLoading || !ready} value={count(a?.orderStats?.totalOrders)}
              hint={a?.orderStats ? `${usdc(a.orderStats.totalOrderValue)} in USDC orders` : undefined}
            />
          </div>

          {q.isLoading || !ready ? <Skel h={260} /> : !hasData ? (
            <Card>
              <Empty
                icon={BarChart2} title="No traffic yet"
                body="Once customers view your published storefront, their views and taps appear here. Make sure it is published and shared."
              />
            </Card>
          ) : (
            <>
              <Card>
                <CardHead><div><h2 className="i-h2">Views and taps over time</h2><p className="i-section__lede">Per day, for the last {days} days</p></div></CardHead>
                <CardBody>
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={series} margin={{ top: 6, right: 6, left: -12, bottom: 0 }}>
                      <CartesianGrid stroke="var(--line)" strokeOpacity={0.5} vertical={false} strokeDasharray="3 3" />
                      <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={false} />
                      <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip content={<Tip />} />
                      <Area type="monotone" dataKey="views" name="Views" stroke="var(--accent-ink)" fill="var(--accent-soft)" strokeWidth={2} />
                      <Area type="monotone" dataKey="clicks" name="Taps" stroke="var(--hold)" fill="transparent" strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                </CardBody>
              </Card>

              <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
                {widgets.length > 0 && (
                  <Card>
                    <CardHead><div><h2 className="i-h2">Which parts get attention</h2><p className="i-section__lede">Views and taps for each part of your page</p></div></CardHead>
                    <CardBody>
                      <ResponsiveContainer width="100%" height={260}>
                        <BarChart data={widgets} layout="vertical" margin={{ top: 4, right: 8, left: 24, bottom: 0 }}>
                          <CartesianGrid stroke="var(--line)" strokeOpacity={0.5} horizontal={false} strokeDasharray="3 3" />
                          <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                          <YAxis type="category" dataKey="widget" tick={AXIS} tickLine={false} axisLine={false} width={96} />
                          <Tooltip content={<Tip />} />
                          <Bar dataKey="views" name="Views" fill="var(--accent)" radius={[0, 4, 4, 0]} />
                          <Bar dataKey="clicks" name="Taps" fill="var(--hold)" radius={[0, 4, 4, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </CardBody>
                  </Card>
                )}
                {ctas.length > 0 && (
                  <Card>
                    <CardHead><div><h2 className="i-h2">What people tap</h2><p className="i-section__lede">Button taps by action</p></div></CardHead>
                    <CardBody>
                      <ResponsiveContainer width="100%" height={260}>
                        <PieChart>
                          <Pie data={ctas} dataKey="value" nameKey="name" innerRadius={56} outerRadius={90} paddingAngle={2}>
                            {ctas.map((c, i) => <Cell key={c.name} fill={SLICES[i % SLICES.length]} stroke="var(--surface)" />)}
                          </Pie>
                          <Tooltip content={<Tip />} />
                          <Legend iconType="circle" wrapperStyle={{ fontSize: 12, color: 'var(--text-2)' }} />
                        </PieChart>
                      </ResponsiveContainer>
                    </CardBody>
                  </Card>
                )}
              </div>

              <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
                {sources.length > 0 && (
                  <Card>
                    <CardHead><div><h2 className="i-h2">Where visitors come from</h2><p className="i-section__lede">Storefront views by source</p></div></CardHead>
                    <CardBody>
                      <div style={{ display: 'grid', gap: 10 }}>
                        {sources.map((s) => {
                          const pct = sourceTotal > 0 ? (s.value / sourceTotal) * 100 : 0;
                          return (
                            <div key={s.name}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
                                <span style={{ fontWeight: 600 }}>{s.name}</span>
                                <span className="i-num" style={{ color: 'var(--text-3)' }}>{count(s.value)} ({pct.toFixed(0)}%)</span>
                              </div>
                              <div style={{ height: 6, borderRadius: 99, background: 'var(--surface-sunk)' }}><div style={{ width: `${pct}%`, height: '100%', borderRadius: 99, background: 'var(--accent)' }} /></div>
                            </div>
                          );
                        })}
                      </div>
                    </CardBody>
                  </Card>
                )}
                <Card>
                  <CardHead><div><h2 className="i-h2"><TrendingUp size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Everything recorded</h2><p className="i-section__lede">Each kind of event, most first</p></div></CardHead>
                  <CardBody>
                    <div style={{ display: 'grid' }}>
                      {events.map(([kind, n]) => (
                        <div key={kind} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid var(--line)', fontSize: 12.5 }}>
                          <span style={{ color: 'var(--text-2)' }}>{kind.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}</span>
                          <span className="i-num" style={{ fontWeight: 650 }}>{count(n)}</span>
                        </div>
                      ))}
                    </div>
                    {num(summary.totalProductTaps) > 0 && (
                      <p style={{ margin: '12px 0 0', fontSize: 12.5, color: 'var(--text-3)' }}>
                        {count(summary.totalProductTaps)} product tap{summary.totalProductTaps === 1 ? '' : 's'} from your product grid.
                      </p>
                    )}
                  </CardBody>
                </Card>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
