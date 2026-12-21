/**
 * The daily order report: one day beside the same day last month, and the
 * month up to that day beside the same stretch of last month.
 *
 * Read as the server sends it (AZM-backend services/businessOrderReportService.js,
 * GET /api/business/order-report): Ghana days, cedis only, money as "123.45"
 * strings. A figure the server does not know is null and shown as a dash, never
 * 0. Completed orders without a cedi amount are not in the sales, and the page
 * says how many. Today is asked for without a date, so the server picks the
 * day, and it is read again every minute while the page is open.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Receipt, Wallet } from '@/components/icons';
import { orderReport } from '@/lib/api';
import { Button, Card, CardBody, Failed, Input, PageHead, StatCard } from '@/components/instrument';
import { DASH, fmtGhs, toAmount } from '@/lib/cedi';
import { failureText, useRight } from '@/lib/restaurantModel';
import { ORDER_READ } from '@/lib/ordersModel';

const REFRESH_MS = 60_000;

/** Today's date in Ghana, which is UTC all year. */
export const ghanaToday = (now = new Date()) => now.toISOString().slice(0, 10);

const dayName = (date, options = { day: 'numeric', month: 'short', year: 'numeric' }) => (
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' })
);
const count = (value) => (value == null ? DASH : value.toLocaleString('en-US'));

/** The change in percent, or null when there is nothing fair to compare with. */
export function change(current, previous) {
  const now = toAmount(current);
  const then = toAmount(previous);
  if (now === null || then === null || then === 0) return null;
  return ((now - then) / then) * 100;
}

function Figures({ id, title, figures, against, loading, open }) {
  const f = figures || {};
  // A day still open against a whole one, or sales with orders left out, is
  // not a like-for-like change: both figures are shown, without a percentage.
  const delta = (now, then) => (figures && !open ? change(now, then) : null);
  const whole = f.completedWithoutCedi === 0 && f.previousCompletedWithoutCedi === 0;
  const beside = (value) => (figures ? `${value} ${against}` : undefined);
  return (
    <section aria-label={title} data-testid={id} style={{ display: 'grid', gap: 10 }}>
      <h2 className="i-h3" style={{ margin: 0 }}>{title}</h2>
      <div className="i-stat-row">
        <StatCard testId={`${id}-sales`} label="Sales" icon={Wallet} loading={loading} value={fmtGhs(f.revenueGhs)}
          hint={beside(fmtGhs(f.previousRevenueGhs))} delta={whole ? delta(f.revenueGhs, f.previousRevenueGhs) : null} />
        <StatCard testId={`${id}-orders`} label="Orders placed" icon={Receipt} loading={loading} value={count(f.orders)}
          hint={beside(count(f.previousOrders))} delta={delta(f.orders, f.previousOrders)} />
        <StatCard testId={`${id}-completed`} label="Orders completed" icon={CheckCircle2} loading={loading} value={count(f.completed)}
          hint={beside(count(f.previousCompleted))} delta={delta(f.completed, f.previousCompleted)} />
      </div>
      {(f.completedWithoutCedi > 0 || f.previousCompletedWithoutCedi > 0) && (
        <p className="i-small" data-testid={`${id}-left-out`} style={{ margin: 0 }}>
          Completed orders without a cedi amount are not in the sales: {count(f.completedWithoutCedi)} in this period, {count(f.previousCompletedWithoutCedi)} in the one before.
        </p>
      )}
    </section>
  );
}

export default function OrderReport() {
  const right = useRight(...ORDER_READ);
  // Empty is today: it stays today when midnight passes.
  const [date, setDate] = useState('');
  const today = ghanaToday();
  const q = useQuery({
    // Under 'orders', so a realtime order event reads the report again.
    queryKey: ['orders', 'report', date || 'today'],
    queryFn: () => orderReport.get(date),
    enabled: right.ask,
    refetchInterval: date ? false : REFRESH_MS,
    // Never one day's figures under another day's date.
    placeholderData: undefined,
  });
  const r = q.data?.report;

  if (right.denied) {
    return (
      <div data-testid="order-report">
        <PageHead title="Daily report" lede="A day's orders and sales beside the same day last month." />
        <Card><CardBody>
          <Failed title="You do not have access to this report" body="It needs the right to see orders. Ask the owner to give it to you." />
        </CardBody></Card>
      </div>
    );
  }

  const loading = right.pending || q.isLoading;
  const failure = q.isError ? failureText(q.error, 'the report') : null;
  const pick = (value) => setDate(value && value < today ? value : '');

  return (
    <div data-testid="order-report">
      <PageHead
        title="Daily report"
        lede="A day's orders and sales beside the same day last month, in cedis."
        actions={(
          <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
            <Input label="Day" type="date" value={date || today} max={today} onChange={(e) => pick(e.target.value)} />
            <Button onClick={() => setDate('')} disabled={!date}>Today</Button>
          </div>
        )}
      />
      <div className="i-stack">
        {failure && (
          <Card><CardBody>
            <Failed title={failure.title} body={r ? 'The figures below are from the last time it loaded.' : failure.body} onRetry={() => q.refetch()} />
          </CardBody></Card>
        )}
        {(loading || r) && (
          <>
            {r?.inProgress && (
              <p className="i-small" data-testid="report-open" style={{ margin: 0 }}>
                Today is not over. Figures as of {new Date(r.asOf).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} Ghana time, beside the whole of {dayName(r.previousDate)}.
              </p>
            )}
            <Figures id="day" title={r ? dayName(r.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Day'}
              figures={r} against={r ? `on ${dayName(r.previousDate)}` : ''} loading={loading} open={r?.inProgress} />
            <Figures id="month" title="Month to date" figures={r?.monthToDate}
              against={r ? `from ${dayName(r.monthToDate.previousFrom)} to ${dayName(r.monthToDate.previousTo)}` : ''} loading={loading} open={r?.inProgress} />
            <p className="i-small" style={{ margin: 0 }}>
              Sales count on the day an order is completed, so a day can complete more orders than were placed.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
