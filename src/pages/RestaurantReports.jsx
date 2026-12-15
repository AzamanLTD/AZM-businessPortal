/**
 * Restaurant reports: covers, table turns, best and worst sellers, and sales
 * per waiter, for today, the last 7 days or the last 30 days.
 *
 * Read as the server sends it (AZM-backend services/restaurantReportService.js,
 * GET /api/dine-in/reports): paid bills only, in cedis only. Money comes as
 * "123.45" strings. A bill still kept in USDC is not converted: the server
 * counts it in billsNotInCedi and the page says how many were left out. A
 * figure the server cannot give (an unpriced line) is shown as a dash, never 0.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Armchair, BarChart3, Clock, Receipt, Users, Wallet } from '@/components/icons';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { Card, CardBody, CardHead, Empty, Failed, PageHead, Segmented, Skel, StatCard } from '@/components/instrument';
import { fmtGhs } from '@/lib/cedi';
import { failureText, useRight } from '@/lib/restaurantModel';

const DAY = 24 * 60 * 60 * 1000;

export const RANGES = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

/** The from/to the server is asked for. "Today" starts at local midnight. */
export function rangeFor(choice, now = new Date()) {
  const to = new Date(now);
  if (choice === 'today') {
    const from = new Date(now);
    from.setHours(0, 0, 0, 0);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  const days = choice === '30d' ? 30 : 7;
  return { from: new Date(now.getTime() - days * DAY).toISOString(), to: to.toISOString() };
}

const minutes = (m) => (m == null ? '—' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

function SellerTable({ title, rows, testId, empty }) {
  return (
    <Card style={{ minWidth: 0 }} data-testid={testId}>
      <CardHead><h3 className="i-h3" style={{ margin: 0 }}>{title}</h3></CardHead>
      {rows.length === 0 ? (
        <CardBody><p className="i-small" style={{ margin: 0 }}>{empty}</p></CardBody>
      ) : (
        <div className="i-table-wrap">
          <table className="i-table">
            <thead><tr><th>Dish</th><th data-numeric>Sold</th><th data-numeric>Sales</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.productId || d.name}>
                  <td className="i-strong" style={{ overflowWrap: 'anywhere' }}>{d.name}</td>
                  <td data-numeric>{d.quantity}</td>
                  <td data-numeric>{d.unpricedQuantity > 0 ? `${fmtGhs(d.salesGhs)} + ${d.unpricedQuantity} unpriced` : fmtGhs(d.salesGhs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function RestaurantReports() {
  const right = useRight('restaurant.reports.view', 'analytics.view');
  const [choice, setChoice] = useState('7d');
  const range = useMemo(() => rangeFor(choice), [choice]);
  const q = useQuery({
    queryKey: ['restaurant-report', choice],
    queryFn: () => restaurantOpsApi.getRestaurantReport(range),
    enabled: right.ask,
  });
  const r = q.data?.report;

  if (right.denied) {
    return (
      <div data-testid="restaurant-reports">
        <PageHead title="Reports" lede="Covers, table turns, sellers and waiters." />
        <Card><CardBody>
          <Failed title="You do not have access to the reports" body="Reports need the right “restaurant.reports.view”. Ask the owner to give it to you." />
        </CardBody></Card>
      </div>
    );
  }

  const loading = right.pending || q.isLoading;
  const failure = q.isError ? failureText(q.error, 'the reports') : null;

  return (
    <div data-testid="restaurant-reports">
      <PageHead
        title="Reports"
        lede="Paid bills only, in cedis: covers, how often tables turn, what sells and what does not, and each waiter's sales."
        actions={<Segmented label="Period" options={RANGES} value={choice} onChange={setChoice} />}
      />
      <div className="i-stack">
        {failure ? (
          <Card><CardBody><Failed title={failure.title} body={failure.body} onRetry={() => q.refetch()} /></CardBody></Card>
        ) : (
          <>
            <div className="i-stat-row">
              <StatCard testId="stat-sales" label="Sales" icon={Wallet} loading={loading} value={r ? fmtGhs(r.salesGhs) : null}
                hint={r ? `${r.bills} paid ${r.bills === 1 ? 'bill' : 'bills'}` : undefined} />
              <StatCard testId="stat-covers" label="Covers" icon={Users} loading={loading} value={r ? r.covers : null}
                hint={r ? `${r.averagePerCoverGhs ? fmtGhs(r.averagePerCoverGhs) : '—'} a head` : undefined} />
              <StatCard testId="stat-bill" label="Average bill" icon={Receipt} loading={loading} value={r ? fmtGhs(r.averageBillGhs) : null} />
              <StatCard testId="stat-turns" label="Table turns" icon={Armchair} loading={loading}
                value={r ? (r.turns.perTablePerDay == null ? '—' : `${r.turns.perTablePerDay} a day`) : null}
                hint={r ? `${r.turns.billsAtTables} bills at ${r.turns.tables} tables` : undefined} />
              <StatCard testId="stat-time" label="Time at table" icon={Clock} loading={loading} value={r ? minutes(r.turns.averageMinutes) : null}
                hint="From seated to paid" />
            </div>

            {r && (r.billsNotInCedi > 0 || r.billsWithoutCediAmount > 0) && (
              <p className="i-small" data-testid="report-left-out" style={{ margin: 0 }}>
                {r.billsNotInCedi > 0 && `${r.billsNotInCedi} older ${r.billsNotInCedi === 1 ? 'bill was' : 'bills were'} kept before cedi pricing and ${r.billsNotInCedi === 1 ? 'is' : 'are'} not in these figures. `}
                {r.billsWithoutCediAmount > 0 && `${r.billsWithoutCediAmount} ${r.billsWithoutCediAmount === 1 ? 'bill has' : 'bills have'} a dish without a cedi price, so ${r.billsWithoutCediAmount === 1 ? 'its' : 'their'} amount is not counted.`}
              </p>
            )}

            {loading ? (
              <Card><CardBody><div style={{ display: 'grid', gap: 10 }}><Skel h={40} /><Skel h={40} /><Skel h={40} /></div></CardBody></Card>
            ) : r && r.bills === 0 && r.sellers.worst.length === 0 ? (
              <Card><Empty icon={BarChart3} title="No paid bills in this period" body="Figures appear once bills are paid." /></Card>
            ) : r && (
              <>
                <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
                  <SellerTable title="Best sellers" rows={r.sellers.best} testId="best-sellers" empty="Nothing sold in this period." />
                  <SellerTable title="Worst sellers" rows={r.sellers.worst} testId="worst-sellers" empty="Every dish sold well." />
                </div>

                <Card style={{ minWidth: 0 }} data-testid="waiter-sales">
                  <CardHead><h3 className="i-h3" style={{ margin: 0 }}>Sales per waiter</h3></CardHead>
                  {r.waiters.length === 0 ? (
                    <CardBody><p className="i-small" style={{ margin: 0 }}>No paid bills in this period.</p></CardBody>
                  ) : (
                    <div className="i-table-wrap">
                      <table className="i-table">
                        <thead><tr><th>Waiter</th><th data-numeric>Bills</th><th data-numeric>Covers</th><th data-numeric>Sales</th><th data-numeric>Average bill</th></tr></thead>
                        <tbody>
                          {r.waiters.map((w) => (
                            <tr key={w.userId ?? 'none'} data-testid={`waiter-${w.userId ?? 'none'}`}>
                              <td className="i-strong">{w.userId == null ? 'No waiter' : (w.name || `Staff #${w.userId}`)}</td>
                              <td data-numeric>{w.bills}</td>
                              <td data-numeric>{w.covers}</td>
                              <td data-numeric>{fmtGhs(w.salesGhs)}</td>
                              <td data-numeric>{fmtGhs(w.averageBillGhs)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                <Card style={{ minWidth: 0 }} data-testid="table-turns">
                  <CardHead><h3 className="i-h3" style={{ margin: 0 }}>Tables</h3></CardHead>
                  <div className="i-table-wrap">
                    <table className="i-table">
                      <thead><tr><th>Table</th><th data-numeric>Bills</th><th data-numeric>Covers</th><th data-numeric>Time at table</th><th data-numeric>Sales</th></tr></thead>
                      <tbody>
                        {r.turns.byTable.map((t) => (
                          <tr key={t.tableId}>
                            <td className="i-strong">{t.label}</td>
                            <td data-numeric>{t.bills}</td>
                            <td data-numeric>{t.covers}</td>
                            <td data-numeric>{minutes(t.averageMinutes)}</td>
                            <td data-numeric>{fmtGhs(t.salesGhs)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
