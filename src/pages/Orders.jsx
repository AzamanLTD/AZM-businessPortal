/**
 * Orders: what customers have ordered, what each order is worth, and where it stands.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business/orders  { success, orders, hasMore, nextCursor, total }, newest first, 50 a
 *     page at most; it narrows by status, customerId, productId, dateFrom and dateTo. The owner, or
 *     staff holding orders.view or orders.manage, may read it; an admin looking in is refused.
 *   - GET /api/business/orders/stats  { success, stats }: counts of every order, and revenue kept
 *     PER CURRENCY (`revenue`, never added together); `totalRevenue` is USDC only and is not used.
 *   - an order is in one of seven statuses (BusinessOrderStatus), and carries `amountUsdc` (null for a
 *     cedi order) or `amountGhs`, with `currency` saying which.
 *   - POST /api/business-os/orders/bulk-status (orders.manage) moves only orders with NO escrow, from
 *     the right status, and answers { updated, skipped } (or 409 when none moved).
 * Search is over the orders loaded here: the server has no search.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Ban, CheckCircle2, Clock, Coins, LayoutGrid, List, RefreshCw, Search, ShoppingBag, Truck, TriangleAlert, X,
} from 'lucide-react';

import { orders as ordersApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { describeBulkStatusOutcome } from '@/lib/mutationOutcome';
import { relativeTime, formatDateTime } from '@/lib/utils';
import { fmtCount, orderMoney, showMoney } from '@/lib/commerceMoney';
import {
  ORDER_READ, ORDER_STATUSES, ORDER_WORK, canMoveInBulk, dayBounds, isStatus, matches, readStats, revenueTiles, statusOf, useOrderRights,
} from '@/lib/ordersModel';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import {
  BulkBar, Button, Card, CardHead, Dialog, Empty, Input, PageHead, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';

const VIEWS = [{ value: 'kanban', label: 'Kanban', icon: LayoutGrid }, { value: 'table', label: 'Table', icon: List }];
const STATUS_OPTIONS = [{ value: '', label: 'All statuses' }, ...ORDER_STATUSES.map((s) => ({ value: s.value, label: s.label }))];
const small = { font: '400 var(--t-xs)/1.4 var(--font)', color: 'var(--text-3)' };
const refOf = (order) => order.orderRef || `#${String(order.id).slice(0, 8)}`;
const buyerName = (order) => order.customer?.username || '—';
const whatOf = (order) => order.product?.name || order.title || '—';
const placed = (order) => relativeTime(order.createdAt) || '—';

/** One order on the board. */
function OrderCard({ order, selectable, selected, onToggle, onOpen }) {
  return (
    <Card
      glow={false}
      data-press
      data-testid={`orders-card-${order.id}`}
      onClick={onOpen}
      style={{
        padding: 12, display: 'grid', gap: 6, cursor: 'pointer',
        ...(selected ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : null),
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Link
          to={`/orders/${order.id}`}
          onClick={(e) => e.stopPropagation()}
          className="i-num"
          style={{ fontSize: 12, fontWeight: 560, color: 'var(--accent-ink)', textDecoration: 'none' }}
        >
          {refOf(order)}
        </Link>
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            aria-label={`Select ${refOf(order)}`}
            onChange={onToggle}
            onClick={(e) => e.stopPropagation()}
            style={{ accentColor: 'var(--accent)', width: 15, height: 15, margin: 0, cursor: 'pointer' }}
          />
        )}
      </div>
      <div style={{ font: '600 var(--t-sm)/1.3 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' }}>{buyerName(order)}</div>
      <div style={{ ...small, overflowWrap: 'anywhere' }}>{whatOf(order)}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <span className="i-num" style={{ font: '600 var(--t-sm)/1.3 var(--mono)', color: 'var(--text)' }}>{showMoney(orderMoney(order))}</span>
        <span style={small} title={formatDateTime(order.createdAt)}>{placed(order)}</span>
      </div>
    </Card>
  );
}

export default function Orders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { isAdminView } = useAuth();
  const { ready, can } = useOrderRights();
  const mayRead = can(ORDER_READ);
  const mayManage = can(ORDER_WORK);

  const [view, setView] = useState('kanban');
  const [term, setTerm] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [confirmCancel, setConfirmCancel] = useState(false);

  const statusParam = searchParams.get('status') || '';
  const statusFilter = isStatus(statusParam) ? statusParam : '';
  const backwards = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const bounds = useMemo(() => dayBounds(dateFrom, dateTo), [dateFrom, dateTo]);
  const asks = !isAdminView && ready && mayRead;

  // The server clamps `limit` to 50 and pages by `nextCursor`; listAll walks the cursor (bounded)
  // so the board never silently drops older orders, and says when it stopped short.
  const ordersQ = useQuery({
    queryKey: ['orders', statusFilter, bounds.dateFrom || '', bounds.dateTo || ''],
    queryFn: () => ordersApi.listAll({ ...(statusFilter ? { status: statusFilter } : {}), ...bounds }),
    refetchInterval: 30_000,
    enabled: asks && !backwards,
  });
  const statsQ = useQuery({
    queryKey: ['orders-stats'],
    queryFn: () => ordersApi.stats(),
    refetchInterval: 30_000,
    enabled: asks,
  });

  const loaded = ordersQ.data?.orders || [];
  const total = ordersQ.data?.total ?? null;
  const truncated = Boolean(ordersQ.data?.truncated);
  const visible = useMemo(() => loaded.filter((o) => matches(o, term)), [loaded, term]);
  const chosen = visible.filter((o) => selected.has(o.id));
  const movable = (to) => chosen.filter((o) => canMoveInBulk(o, to)).length;
  const filtered = Boolean(statusFilter || dateFrom || dateTo || term.trim());

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['orders'] });
    qc.invalidateQueries({ queryKey: ['orders-stats'] });
  };
  const bulk = useMutation({
    mutationFn: ({ ids, status }) => bookingOpsApi.bulkOrderStatus(ids, status),
    onSuccess: (data, { ids }) => {
      // { updated, skipped }: say what the server really moved, never the number asked for.
      const outcome = describeBulkStatusOutcome(data, ids.length);
      toast.go(outcome.message, outcome.description ? { description: outcome.description } : undefined);
      setSelected(new Set());
      setConfirmCancel(false);
      refresh();
    },
    onError: (err) => {
      toast.stop(err.message || 'The orders were not changed');
      setConfirmCancel(false);
      refresh();
    },
  });
  const runBulk = (status) => bulk.mutate({ ids: chosen.map((o) => o.id), status });

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allChosen = visible.length > 0 && chosen.length === visible.length;
  const toggleAll = () => setSelected(allChosen ? new Set() : new Set(visible.map((o) => o.id)));
  const clearFilters = () => { setTerm(''); setDateFrom(''); setDateTo(''); setSearchParams({}); };
  const open = (order) => navigate(`/orders/${order.id}`);

  // ── The figures ───────────────────────────────────────────────────────────
  const stats = readStats(statsQ.data);
  const statsLoading = !ready || statsQ.isLoading;
  const statsFailed = statsQ.isError || (statsQ.isSuccess && !stats);
  const figure = (key) => (stats ? fmtCount(stats[key]) : '—');
  const tiles = stats ? revenueTiles(stats) : null;
  const revenueFailed = statsFailed || (statsQ.isSuccess && stats && !tiles);

  const figures = () => (
    <div className="i-stat-row" data-testid="orders-stats">
      <StatCard label="All orders" value={figure('totalOrders')} icon={ShoppingBag} loading={statsLoading} failed={statsFailed} />
      <StatCard label="Open" value={figure('pendingOrders')} hint="Awaiting payment, paid or delivered" icon={Clock} loading={statsLoading} failed={statsFailed} />
      <StatCard label="Completed" value={figure('completedOrders')} icon={CheckCircle2} loading={statsLoading} failed={statsFailed} />
      <StatCard
        label="Disputed" value={figure('disputedOrders')} icon={TriangleAlert}
        tone={stats && Number(stats.disputedOrders) > 0 ? 'stop' : 'neutral'} loading={statsLoading} failed={statsFailed}
      />
      <StatCard label="Cancelled or refunded" value={figure('cancelledOrders')} icon={Ban} loading={statsLoading} failed={statsFailed} />
      {statsLoading || revenueFailed || !tiles
        ? <StatCard label="Revenue" icon={Coins} loading={statsLoading} failed={revenueFailed} />
        : tiles.map((t) => <StatCard key={t.key} label={t.label} value={t.value} hint={t.hint} icon={Coins} testId={`orders-revenue-${t.key}`} />)}
    </div>
  );

  // ── The orders ────────────────────────────────────────────────────────────
  const feed = () => {
    if (!ready) return <Skel h={260} />;
    if (!mayRead) return <QueryFailed error={{ statusCode: 403 }} what="the orders" right={ORDER_READ} testId="orders-no-right" />;
    if (backwards) return <Empty icon={Search} title="Those dates run backwards" body="Choose a From day that is not after the To day." />;
    if (ordersQ.isLoading) return <Skel h={260} />;
    if (ordersQ.isError) return <QueryFailed query={ordersQ} what="the orders" right={ORDER_READ} testId="orders-failed" />;
    if (loaded.length === 0) {
      return filtered ? (
        <Empty
          icon={Search}
          title="No order matches these filters"
          body="Try another status or dates."
          action={<Button variant="ghost" onClick={clearFilters}>Clear filters</Button>}
        />
      ) : (
        <Empty icon={ShoppingBag} title="No orders yet" body="Orders appear here as customers place them." />
      );
    }
    if (visible.length === 0) {
      return (
        <Empty
          icon={Search}
          title="No loaded order matches your search"
          body="Search looks at the orders loaded here: the reference, the customer, the product."
          action={<Button variant="ghost" onClick={() => setTerm('')}>Clear search</Button>}
        />
      );
    }
    return view === 'table' ? table() : board();
  };

  const board = () => (
    <div
      data-tour="orders-kanban"
      data-testid="orders-board"
      style={{ display: 'grid', gridAutoFlow: 'column', gridAutoColumns: 'minmax(236px, 1fr)', gap: 12, alignItems: 'start', overflowX: 'auto', paddingBottom: 4 }}
    >
      {ORDER_STATUSES.map((s) => {
        const inColumn = visible.filter((o) => o.status === s.value);
        return (
          <Card key={s.value} flush data-testid={`orders-col-${s.value}`} style={{ minWidth: 0 }}>
            <CardHead>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }} title={s.hint}>
                <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: s.dot }} />
                <span>{s.label}</span>
              </span>
              <Tag tone="neutral">{inColumn.length}</Tag>
            </CardHead>
            <div style={{ display: 'grid', gap: 8, padding: 8, maxHeight: 560, overflowY: 'auto' }}>
              {inColumn.length === 0
                ? <div style={{ ...small, textAlign: 'center', padding: '14px 4px' }}>None here</div>
                : inColumn.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    selectable={mayManage}
                    selected={selected.has(order.id)}
                    onToggle={() => toggle(order.id)}
                    onOpen={() => open(order)}
                  />
                ))}
            </div>
          </Card>
        );
      })}
    </div>
  );

  const table = () => (
    <Card flush data-testid="orders-table">
      <div style={{ overflowX: 'auto' }}>
        <table className="i-table">
          <thead>
            <tr>
              {mayManage && (
                <th style={{ width: 36 }}>
                  <input
                    type="checkbox" checked={allChosen} onChange={toggleAll} aria-label="Select every order shown"
                    style={{ accentColor: 'var(--accent)', margin: 0, cursor: 'pointer' }}
                  />
                </th>
              )}
              <th>Order</th>
              <th>Customer</th>
              <th>Product</th>
              <th data-numeric>Amount</th>
              <th>Status</th>
              <th>Placed</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((order) => {
              const status = statusOf(order.status);
              return (
                <tr key={order.id} data-testid={`orders-row-${order.id}`} data-selected={selected.has(order.id) || undefined} onClick={() => open(order)} style={{ cursor: 'pointer' }}>
                  {mayManage && (
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox" checked={selected.has(order.id)} onChange={() => toggle(order.id)} aria-label={`Select ${refOf(order)}`}
                        style={{ accentColor: 'var(--accent)', margin: 0, cursor: 'pointer' }}
                      />
                    </td>
                  )}
                  <td>
                    <Link to={`/orders/${order.id}`} onClick={(e) => e.stopPropagation()} className="i-num" style={{ fontWeight: 560, color: 'var(--accent-ink)', textDecoration: 'none' }}>
                      {refOf(order)}
                    </Link>
                  </td>
                  <td>
                    <div style={{ font: '560 var(--t-sm)/1.3 var(--font)', color: 'var(--text)' }}>{buyerName(order)}</div>
                    <div style={small}>{order.customer?.azamanId || ''}</div>
                  </td>
                  <td>{whatOf(order)}</td>
                  <td data-numeric>{showMoney(orderMoney(order))}</td>
                  <td><Tag tone={status.tone}>{status.label}</Tag></td>
                  <td><span style={small} title={formatDateTime(order.createdAt)}>{placed(order)}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );

  const countLine = (() => {
    if (!asks || ordersQ.isLoading || ordersQ.isError || !ordersQ.data) return 'The newest first.';
    const searching = term.trim() ? `, ${visible.length} match your search` : '';
    if (truncated) return `Showing the newest ${loaded.length} of ${total ?? 'many'} orders${searching}. Choose a status or dates to reach older ones.`;
    return `${total ?? loaded.length} order${(total ?? loaded.length) === 1 ? '' : 's'}${searching}, newest first.`;
  })();

  return (
    <div>
      <PageHead
        title="Orders"
        lede="What customers have ordered, what each order is worth, and where it stands."
        actions={!isAdminView && (
          <div data-tour="orders-header" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => { ordersQ.refetch(); statsQ.refetch(); }} disabled={!asks}>Refresh</Button>
            <Tabs value={view} onValueChange={setView} options={VIEWS} label="How to show the orders" />
          </div>
        )}
      />

      {isAdminView ? (
        <OwnerOnlyRefusal label="The order figures and the order list" testId="orders-owner-only-kpis" />
      ) : (
        <>
          {mayRead && figures()}

          <section className="i-section" style={{ marginTop: 22 }}>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">All orders</h2>
                <p className="i-section__lede">{countLine}</p>
              </div>
            </div>

            {asks && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
                <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                  <Input
                    icon={Search} label="Search" value={term} onChange={(e) => setTerm(e.target.value)}
                    placeholder="Reference, customer or product" hint="Looks at the orders loaded here."
                  />
                </div>
                <div style={{ flex: '0 1 190px' }}>
                  <Select
                    label="Status" value={statusFilter} options={STATUS_OPTIONS}
                    onChange={(e) => setSearchParams(e.target.value ? { status: e.target.value } : {})}
                  />
                </div>
                <div style={{ flex: '0 1 158px' }}>
                  <Input type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
                </div>
                <div style={{ flex: '0 1 158px' }}>
                  <Input type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
                </div>
                {filtered && <Button variant="ghost" icon={X} onClick={clearFilters}>Clear filters</Button>}
              </div>
            )}

            {feed()}
          </section>
        </>
      )}

      {/* A bulk change needs orders.manage on the server (POST /api/business-os/orders/bulk-status). */}
      {!isAdminView && mayManage && (
        <BulkBar
          count={chosen.length}
          onClear={() => setSelected(new Set())}
          actions={(
            <>
              <Button
                size="sm" variant="primary" icon={Truck}
                disabled={bulk.isPending || movable('DELIVERED') === 0}
                title={movable('DELIVERED') === 0 ? 'Only paid orders that have no escrow are handed over in bulk' : undefined}
                onClick={() => runBulk('DELIVERED')}
              >
                Mark delivered
              </Button>
              <Button
                size="sm" variant="danger" icon={X}
                disabled={bulk.isPending || movable('CANCELLED') === 0}
                title={movable('CANCELLED') === 0 ? 'Orders held in escrow are cancelled by refunding them' : undefined}
                onClick={() => setConfirmCancel(true)}
              >
                Cancel orders
              </Button>
            </>
          )}
        />
      )}

      <Dialog open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Cancel these orders?" width={460}>
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' }}>
            {movable('CANCELLED')} of the {chosen.length} selected {chosen.length === 1 ? 'order' : 'orders'} can be cancelled here.
            {chosen.length > movable('CANCELLED') && ' The rest are paid through escrow or are past the point of cancelling, and are left as they are.'}
            {' '}A cancelled order cannot be brought back.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(false)}>Keep them</Button>
            <Button variant="danger" size="sm" disabled={bulk.isPending || movable('CANCELLED') === 0} onClick={() => runBulk('CANCELLED')}>
              Cancel {movable('CANCELLED')} {movable('CANCELLED') === 1 ? 'order' : 'orders'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
