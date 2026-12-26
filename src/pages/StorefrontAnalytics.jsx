// src/pages/StorefrontAnalytics.jsx
// Traffic: views, taps and orders from the published storefront.
//
// GET /api/storefront/me/analytics?days= (storefront.manage) answers
// { summary, byEventType, timeSeries, widgetEngagement, ctaBreakdown,
//   trafficSources, orderStats: { totalOrders, totalOrderValue, pendingOrders } }.
// The order value is the sum of the USDC amounts only (cedi orders are not in
// it): it is shown in cedis at the current rate, marked ≈. When the server cannot
// find the business for the request (it answers 400 "Business profile
// required.") the page says traffic is not available yet; it draws no zeros.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from 'recharts';
import { BarChart2, Eye, MousePointerClick, ShoppingBag, Target, Users } from '@/components/icons';
import { storefrontAt } from '@/lib/storefrontWorkplace';
import { useAuth } from '@/lib/AuthContext';
import { Card, CardHead, CardBody, PageHead, StatCard, Empty, Failed, Skel, Tabs } from '@/components/instrument';
import { NoRight, Problem } from '@/components/growth/Problem';
import { num, count, useMay, statusOf, isRefusal, PAGE_STYLE } from '@/lib/growthShared';
import { useCedi } from '@/lib/CediRate';
import { fmtCedi } from '@/lib/commerceMoney';

const RANGES = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }];
const WIDGETS = {
  hero_header: 'Hero banner', quick_info_bar: 'Info bar', product_grid: 'Product grid', showcase_gallery: 'Gallery',
  review_carousel: 'Reviews', contact_card: 'Contact', location_map: 'Map', action_buttons: 'Action buttons',
  video_player: 'Video', promo_banner: 'Promo banner', social_feed: 'Social feed', live_stats: 'Live stats',
  animated_counter: 'Counter', custom_html: 'Custom HTML', gradient_hero: 'Gradient hero',
};
const CTAS = { order: 'Order', book: 'Book', follow: 'Follow', share: 'Share', call: 'Call', directions: 'Directions', message: 'Message' };
const SOURCE_NAMES = { qr: 'QR code', whatsapp: 'WhatsApp', instagram: 'Instagram', google: 'Google', direct: 'Direct', facebook: 'Facebook', tiktok: 'TikTok' };
const EVENT_NAMES = { cta_click: 'Button tap' };
/** A server key (snake_case or not) as words in sentence case. */
const words = (s) => {
  const plain = String(s).replace(/_/g, ' ').trim().toLowerCase();
  return plain.charAt(0).toUpperCase() + plain.slice(1);
};
// Charts: the figures in the business colour, a second series in quiet ink,
// the grid faint, the axis words quiet.
const AXIS = { fill: 'var(--text-3)', fontSize: 13 };
// Views are the focus series and carry the accent; taps stay in neutral ink, dashed on the line chart so the two differ by more than colour.
const SECOND = 'var(--text-2)';

/** What the orders came to: cedi orders at their own amounts, older dollar ones converted and added in words. */
export function worthOf(stats, cedi) {
  const { GHS, USDC } = stats?.totalOrderValueByCurrency || {};
  const older = Number(USDC ?? stats?.totalOrderValue ?? 0);
  const said = [GHS != null && fmtCedi(GHS), older > 0 && cedi.usdc(older)].filter(Boolean);
  return said.length ? `Worth ${said.join(' and ')}` : undefined;
}

function Tip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'var(--surface-raise)', border: '1px solid var(--line-firm)', borderRadius: 'var(--r2)', padding: '8px 12px', font: '400 13px/1.4 var(--font)' }}>
      <div style={{ color: 'var(--text-3)' }}>{label}</div>
      {payload.map((p) => <div key={p.name} className="i-num" style={{ fontWeight: 600, color: 'var(--text)' }}>{p.name}: {count(p.value)}</div>)}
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

/** One line in words over a chart, with a key to its colours when it has two. */
function Summary({ children, keys }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: '6px 16px', marginBottom: 16 }}>
      <p className="i-text" style={{ margin: 0 }}>{children}</p>
      {keys && (
        <span className="i-small" style={{ display: 'inline-flex', gap: 14 }}>
          {keys.map((k) => (
            <span key={k.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <i aria-hidden style={{ width: 10, height: 10, borderRadius: 2, background: k.colour }} />{k.name}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

/** Rows of a name, a count and its share, each with a bar in the business colour. */
function Shares({ rows }) {
  const all = rows.reduce((s, x) => s + x.value, 0);
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {rows.map((s) => {
        const pct = all > 0 ? (s.value / all) * 100 : 0;
        return (
          <div key={s.name}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 6 }}>
              <span style={{ font: '500 14px/1.3 var(--font)', color: 'var(--text)' }}>{s.name}</span>
              <span className="i-num" style={{ font: '400 14px/1.3 var(--font)', color: 'var(--text-2)' }}>{count(s.value)} <span style={{ color: 'var(--text-3)' }}>({pct.toFixed(0)}%)</span></span>
            </div>
            <div style={{ height: 8, borderRadius: 2, background: 'var(--surface-sunk)', overflow: 'hidden' }}><div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} /></div>
          </div>
        );
      })}
    </div>
  );
}

export default function StorefrontAnalytics() {
  const { bizProfile, user, isAdminView } = useAuth();
  const businessId = bizProfile?.id;
  const { ready, may } = useMay();
  const cedi = useCedi();
  const [days, setDays] = useState(30);
  const canSee = may('storefront.manage');

  const q = useQuery({
    queryKey: ['storefront-analytics', businessId, user?.id, isAdminView, days],
    queryFn: () => storefrontAt(businessId).getAnalytics(days),
    enabled: Boolean(businessId) && ready && canSee, retry: false,
    placeholderData: () => undefined,
  });
  const a = q.data || null;
  const summary = a?.summary || {};

  const series = useMemo(() => (a?.timeSeries || []).map((d) => ({
    date: String(d.date).split('-').slice(1).join('/'), views: d.views, clicks: d.clicks + d.interactions,
  })), [a]);
  const widgets = useMemo(() => (a?.widgetEngagement || []).map((w) => ({
    widget: WIDGETS[w.widgetType] || words(w.widgetType), views: w.views, clicks: w.clicks + w.taps,
  })), [a]);
  const ctas = useMemo(() => Object.entries(a?.ctaBreakdown || {}).map(([k, v]) => ({ name: CTAS[k] || words(k), value: v }))
    .sort((x, y) => y.value - x.value), [a]);
  const sources = useMemo(() => Object.entries(a?.trafficSources || {}).map(([k, v]) => ({ name: SOURCE_NAMES[k] || words(k), value: v })), [a]);
  const events = useMemo(() => Object.entries(a?.byEventType || {}).sort(([, x], [, y]) => y - x), [a]);

  if (!businessId || !ready) return <Skel h={260} />;
  if (!canSee) {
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

  // The lines in words, from the same figures the charts draw.
  const seriesViews = series.reduce((s, d) => s + (num(d.views) ?? 0), 0);
  const seriesTaps = series.reduce((s, d) => s + (num(d.clicks) ?? 0), 0);
  // A day without a figure is not a day with none: the totals then say "at least".
  const gapDays = series.filter((d) => num(d.views) === null || num(d.clicks) === null).length;
  const atLeast = gapDays > 0 ? 'At least ' : '';
  const gapNote = gapDays > 0 ? ` ${gapDays} ${gapDays === 1 ? 'day has' : 'days have'} no figure.` : '';
  const busiest = series.reduce((b, d) => (b === null || d.views > b.views ? d : b), null);
  const topWidget = widgets.reduce((b, w) => (b === null || w.views > b.views ? w : b), null);
  const ctaTotal = ctas.reduce((s, c) => s + c.value, 0);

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
              hint={worthOf(a?.orderStats, cedi)}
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
                <CardHead><CardTitle title="Views and taps over time" lede={`Per day, for the last ${days} days`} /></CardHead>
                <CardBody>
                  <Summary keys={[{ name: 'Views', colour: 'var(--accent)' }, { name: 'Taps', colour: SECOND }]}>
                    {busiest
                      ? `${atLeast}${count(seriesViews)} views and ${count(seriesTaps)} taps of any kind.${gapNote} The busiest day was ${busiest.date}, with ${count(busiest.views)} views.`
                      : `${atLeast}${count(seriesViews)} views and ${count(seriesTaps)} taps of any kind.${gapNote}`}
                  </Summary>
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={series} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="var(--line)" vertical={false} />
                      <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={false} minTickGap={24} />
                      <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={40} />
                      <Tooltip content={<Tip />} cursor={{ stroke: 'var(--line-firm)' }} />
                      <Area type="monotone" dataKey="views" name="Views" stroke="var(--accent)" fill="none" strokeWidth={2} dot={false} />
                      <Area type="monotone" dataKey="clicks" name="Taps" stroke={SECOND} fill="none" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </CardBody>
              </Card>

              <div className="i-grid-2">
                {widgets.length > 0 && (
                  <Card>
                    <CardHead><CardTitle title="Which parts get attention" lede="Views and taps for each part of your page" /></CardHead>
                    <CardBody>
                      <Summary keys={[{ name: 'Views', colour: 'var(--accent)' }, { name: 'Taps', colour: SECOND }]}>
                        {topWidget && `${topWidget.widget} gets the most views: ${count(topWidget.views)}.`}
                      </Summary>
                      <ResponsiveContainer width="100%" height={260}>
                        <BarChart data={widgets} layout="vertical" margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                          <CartesianGrid stroke="var(--line)" horizontal={false} />
                          <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                          <YAxis type="category" dataKey="widget" tick={AXIS} tickLine={false} axisLine={false} width={112} />
                          <Tooltip content={<Tip />} cursor={{ fill: 'var(--surface-sunk)' }} />
                          <Bar dataKey="views" name="Views" fill="var(--accent)" radius={[0, 2, 2, 0]} />
                          <Bar dataKey="clicks" name="Taps" fill={SECOND} radius={[0, 2, 2, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </CardBody>
                  </Card>
                )}
                {ctas.length > 0 && (
                  <Card>
                    <CardHead><CardTitle title="What people tap" lede="Button taps by action" /></CardHead>
                    <CardBody>
                      {ctaTotal > 0 && <Summary>{`${ctas[0].name} is tapped most: ${count(ctas[0].value)} of ${count(ctaTotal)} taps.`}</Summary>}
                      <Shares rows={ctas} />
                    </CardBody>
                  </Card>
                )}
              </div>

              <div className="i-grid-2">
                {sources.length > 0 && (
                  <Card>
                    <CardHead><CardTitle title="Where visitors come from" lede="Storefront views by source" /></CardHead>
                    <CardBody>
                      <Shares rows={sources} />
                    </CardBody>
                  </Card>
                )}
                <Card>
                  <CardHead><CardTitle title="Everything recorded" lede="Each kind of event, most first" /></CardHead>
                  <div className="i-table-wrap">
                    <table className="i-table">
                      <thead><tr><th>Event</th><th data-numeric>Times</th></tr></thead>
                      <tbody>
                        {events.map(([kind, n]) => (
                          <tr key={kind}>
                            <td>{EVENT_NAMES[kind] || words(kind)}</td>
                            <td data-numeric>{count(n)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {num(summary.totalProductTaps) > 0 && (
                    <CardBody style={{ borderTop: '1px solid var(--line)', paddingTop: 14, paddingBottom: 16 }}>
                      <p className="i-small" style={{ margin: 0 }}>
                        {count(summary.totalProductTaps)} product tap{summary.totalProductTaps === 1 ? '' : 's'} from your product grid.
                      </p>
                    </CardBody>
                  )}
                </Card>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
