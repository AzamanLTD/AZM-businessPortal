/**
 * The last 30 days of completed orders in the money box: a line of days over
 * the range of a usual one, and under it the days themselves with a window to
 * drag. What the chosen days came to is said in words, beside as many days
 * before them. Everything is in cedis; without a rate for what is still kept
 * in another unit there is no line, and the reason is said.
 */
import { useMemo, useState } from 'react';
import { DayStrip, UsualDay, dayName, useRoomForDays } from '@/components/board/Board';
import { before, compare, fit, sum, within } from '@/components/board/days';
import { Failed } from '@/components/instrument';
import { cediByDay } from '@/components/home/homeFigures';
import { RATE_UNAVAILABLE, fmtGhs } from '@/lib/cedi';
import { useCedi } from '@/lib/CediRate';

/** @param {{ daily: ReturnType<typeof import('@/components/home/homeFigures').revenueByDay> }} props */
export default function MoneyDays({ daily }) {
  const { rate } = useCedi();
  const series = useMemo(() => cediByDay(daily, rate), [daily, rate]);
  const [box, room] = useRoomForDays();
  const [ago, setAgo] = useState({ last: 0, long: 7 });

  if (!daily) return <Failed inline title="The orders by day could not be read just now." testId="td-revenue-failed" />;
  if (daily.currencies.length === 0) return <p className="bd-box__says" data-testid="td-revenue-none">No order was completed in the last 30 days. The days appear here with the first one.</p>;
  if (!series) return <p className="bd-box__says" data-testid="td-revenue-no-rate">{RATE_UNAVAILABLE}: the orders by day are shown in cedis once the rate is back.</p>;

  const all = series.days.length;
  const values = series.days.map((d) => d.value);
  const days = series.days.map((d) => d.date);
  const names = days.map(dayName);
  const from = Math.max(0, all - room);
  const span = fit({ from: all - ago.last - ago.long, to: all - ago.last - 1 }, all);
  const now = within(values, span);
  const then = before(values, span);
  const total = sum(now);
  const change = compare(total, then ? sum(then) : null, span, fmtGhs);
  const shown = { from: Math.max(0, span.from - from), to: Math.max(0, span.to - from) };
  const about = series.total.approx ? '≈ ' : '';
  const when = span.from === span.to ? names[span.from] : `${names[span.from]} to ${names[span.to]}`;

  return (
    <div ref={box} className="td-days" data-testid="td-revenue">
      <p className="bd-box__says" data-testid="td-revenue-chosen">
        <b>{about}{fmtGhs(total)}</b> from orders completed {when}{change ? `. ${change.words}` : ''}
      </p>
      <UsualDay days={values.slice(from)} names={names.slice(from)} span={shown} say={(n) => `${about}${fmtGhs(n)}`} />
      <DayStrip days={days.slice(from)} bars={values.slice(from)} span={shown} label="Days shown. The bars are completed orders in cedis."
        onSpan={(to) => setAgo({ last: all - 1 - (to.to + from), long: to.to - to.from + 1 })} />
    </div>
  );
}
