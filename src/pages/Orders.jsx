/**
 * Orders: what customers have ordered, what each order is worth, and where it stands.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business/orders  { success, orders, hasMore, nextCursor, total }, newest first, 50 a
 *     page at most; it narrows by status, customerId, productId, dateFrom and dateTo. The owner, or
 *     staff holding orders.view or orders.manage, may read it; an admin looking in is refused.
 *   - GET /api/business/orders/stats  { success, stats }: counts of every order, and revenue kept
 *     PER CURRENCY (`revenue`); `totalRevenue` (dollars only) is not used. The page shows one cedi
 *     figure: cedi orders as they are, dollar orders converted at the server rate and marked ≈.
 *   - an order is in one of seven statuses (BusinessOrderStatus), and carries `amountGhs` (a cedi
 *     order) or a dollar amount, with `currency` saying which. Every amount is shown in cedis.
 *   - POST /api/business-os/orders/bulk-status (orders.manage) moves only orders with NO escrow, from
 *     the right status, and answers { updated, skipped } (or 409 when none moved).
 * Search is over the orders loaded here: the server has no search.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Clock, Coins, LayoutGrid, List, RefreshCw, Search, ShoppingBag, Truck, TriangleAlert, X,
} from '@/components/icons';

import { orders as ordersApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { describeBulkStatusOutcome } from '@/lib/mutationOutcome';
import { Find, Narrow, Over, Pair, Row, Rows, Stands, Which, Who } from '@/components/rows/Rows';
import { relativeTime, formatDateTime, shortDay } from '@/lib/utils';
import { fmtCount, orderMoney, showMoney } from '@/lib/commerceMoney';
import { useCediRate } from '@/lib/CediRate';
import {
  ORDER_READ, ORDER_STATUSES, ORDER_WORK, canMoveInBulk, dayBounds, isStatus, matches, readStats, revenueTiles, statusOf, useOrderRights,
} from '@/lib/ordersModel';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import {
  BulkBar, Button, Card, CardHead, Dialog, Empty, Input, PageHead, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import PaymentReview from '@/components/shop/PaymentReview';
import ShopOrdersPanel from '@/components/shop/ShopOrdersPanel';
import { NewOrderNotice, OrderSoundControl, OrderSoundQuestion } from '@/components/orders/NewOrderAlert';
import { useNewOrderAlert } from '@/hooks/useNewOrderAlert';
import { newStoreOrders } from '@/lib/newOrders';
import { usePaneActive } from '@/lib/paneActive';
import { OPEN_SHOP_ORDERS } from '@/lib/shopOrdersQuery';

const VIEWS = [{ value: 'kanban', label: 'Columns', icon: LayoutGrid }, { value: 'table', label: 'List', icon: List }];
const STATUS_OPTIONS = [{ value: '', label: 'All' }, ...ORDER_STATUSES.map((s) => ({ value: s.value, label: s.label }))];
const refOf = (order) => order.orderRef || `#${String(order.id).slice(0, 8)}`;
const buyerName = (order) => order.customer?.username || '—';
const whatOf = (order) => order.product?.name || order.title || '—';
const placed = (order) => relativeTime(order.createdAt) || '—';
// An order reference is a code: the monospace face, in the second ink, never the accent.
const REF = { color: 'var(--text-2)', fontWeight: 500, textDecoration: 'none' };
const NAME = { font: '500 14px/1.35 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' };
const TICK = { accentColor: 'var(--accent-ink)', width: 16, height: 16, margin: 0, cursor: 'pointer' };

/** One order on the board. */
function OrderCard({ order, selectable, selected, onToggle, onOpen }) {
  const { rate } = useCediRate();
  return (
    <Card
      data-press
      data-testid={`orders-card-${order.id}`}
      onClick={onOpen}
      style={{
        padding: '12px 14px', display: 'grid', gap: 4, cursor: 'pointer', borderRadius: 'var(--r4)',
        ...(selected ? { borderColor: 'var(--accent-ink)', background: 'var(--accent-soft)' } : null),
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 20 }}>
        <Link to={`/orders/${order.id}`} onClick={(e) => e.stopPropagation()} className="i-code" style={REF}>
          {refOf(order)}
        </Link>
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            aria-label={`Select ${refOf(order)}`}
            onChange={onToggle}
            onClick={(e) => e.stopPropagation()}
            style={TICK}
          />
        )}
      </div>
      <div style={NAME}>{buyerName(order)}</div>
      <div className="i-small" style={{ overflowWrap: 'anywhere' }}>{whatOf(order)}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
        <span className="i-num" style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>{showMoney(orderMoney(order), rate)}</span>
        <span className="i-small" title={formatDateTime(order.createdAt)}>{placed(order)}</span>
      </div>
    </Card>
  );
}

export default function Orders() {
  const { rate } = useCediRate();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { isAdminView, bizProfile } = useAuth();
  const businessId = bizProfile?.id;
  const paneActive = usePaneActive();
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

  // The orders to start, whatever the filters below hide: the open pickup and
  // delivery orders, and the newest paid ones. These ring until somebody looks.
  const openQ = useQuery({ ...OPEN_SHOP_ORDERS, enabled: asks });
  const paidQ = useQuery({
    queryKey: ['orders', 'to-start', businessId],
    queryFn: () => ordersApi.list({ status: 'PAID', limit: 50 }),
    refetchInterval: 30_000,
    refetchIntervalInBackground: true,
    enabled: asks && Boolean(businessId),
  });
  // One of the two failing must not silence the other.
  const toStart = useMemo(
    () => (openQ.data || paidQ.data ? newStoreOrders(openQ.data?.orders || [], paidQ.data?.orders || []) : undefined),
    [openQ.data, paidQ.data],
  );
  const alert = useNewOrderAlert({
    board: 'orders', businessId, rows: toStart, more: Boolean(paidQ.data?.hasMore), active: asks && paneActive,
    complete: !openQ.isPending && !paidQ.isPending,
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
  const runBulk = (status) => {
    // Older servers cannot distinguish the code-confirmed store handover.
    const targets = status === 'DELIVERED' ? chosen.filter((o) => o.fulfilment == null) : chosen;
    if (targets.length) bulk.mutate({ ids: targets.map((o) => o.id), status });
  };

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allChosen = visible.length > 0 && chosen.length === visible.length;
  const toggleAll = () => setSelected(allChosen ? new Set() : new Set(visible.map((o) => o.id)));
  const clearFilters = () => { setTerm(''); setDateFrom(''); setDateTo(''); setSearchParams({}); };
  const open = (order) => {
    if (alert.newIds.has(order.id)) alert.see([order.id]);
    navigate(`/orders/${order.id}`);
  };

  // ── The figures ───────────────────────────────────────────────────────────
  const stats = readStats(statsQ.data);
  const statsLoading = !ready || statsQ.isLoading;
  const statsFailed = statsQ.isError || (statsQ.isSuccess && !stats);
  const figure = (key) => (stats ? fmtCount(stats[key]) : '—');
  const tiles = stats ? revenueTiles(stats, rate) : null;
  const revenueFailed = statsFailed || (statsQ.isSuccess && stats && !tiles);

  const figures = () => (
    <div className="i-stat-row" data-testid="orders-stats">
      {statsLoading || revenueFailed || !tiles
        ? <StatCard label="Revenue" icon={Coins} subject="money" loading={statsLoading} failed={revenueFailed} />
        : tiles.map((t) => <StatCard key={t.key} label={t.label} value={t.value} hint={t.hint} icon={Coins} subject="money" testId={`orders-revenue-${t.key}`} />)}
      <StatCard label="Open" value={figure('pendingOrders')} hint="Awaiting payment, paid or delivered" icon={Clock} subject="wait" loading={statsLoading} failed={statsFailed} />
      <StatCard
        label="All orders" value={figure('totalOrders')} icon={ShoppingBag} loading={statsLoading} failed={statsFailed}
        hint={stats ? `${figure('completedOrders')} completed, ${figure('cancelledOrders')} cancelled or refunded` : undefined}
      />
      <StatCard
        label="Disputed" value={figure('disputedOrders')} icon={TriangleAlert} hint={stats && Number(stats.disputedOrders) > 0 ? 'A customer waits for an answer' : 'Nobody disputes an order'}
        tone={stats && Number(stats.disputedOrders) > 0 ? 'stop' : 'neutral'} loading={statsLoading} failed={statsFailed}
      />
    </div>
  );

  // ── The orders ────────────────────────────────────────────────────────────
  const feed = () => {
    if (!ready) return <Skel h={260} style={{ borderRadius: 'var(--r5)' }} />;
    if (!mayRead) return <Card><QueryFailed error={{ statusCode: 403 }} what="the orders" right={ORDER_READ} testId="orders-no-right" /></Card>;
    if (backwards) return <Card><Empty icon={Search} title="Those dates run backwards" body="Choose a From day that is not after the To day." /></Card>;
    if (ordersQ.isLoading) return <Skel h={260} style={{ borderRadius: 'var(--r5)' }} />;
    if (ordersQ.isError) return <Card><QueryFailed query={ordersQ} what="the orders" right={ORDER_READ} testId="orders-failed" /></Card>;
    if (loaded.length === 0) {
      return (
        <Card>
          {filtered ? (
            <Empty
              icon={Search}
              title="No order matches these filters"
              body="Try another status or dates."
              action={<Button onClick={clearFilters}>Clear filters</Button>}
            />
          ) : (
            <Empty icon={ShoppingBag} title="No orders yet" body="Orders appear here as customers place them." />
          )}
        </Card>
      );
    }
    if (visible.length === 0) {
      return (
        <Card>
          <Empty
            icon={Search}
            title="No loaded order matches your search"
            body="Search looks at the orders loaded here: the reference, the customer, the product."
            action={<Button onClick={() => setTerm('')}>Clear search</Button>}
          />
        </Card>
      );
    }
    return view === 'table' ? table() : board();
  };

  const board = () => (
    <div
      data-testid="orders-board"
      style={{ minWidth: 0, display: 'grid', gridAutoFlow: 'column', gridAutoColumns: 'minmax(236px, 1fr)', gap: 12, alignItems: 'start', overflowX: 'auto', paddingBottom: 4 }}
    >
      {ORDER_STATUSES.map((s, at) => {
        const inColumn = visible.filter((o) => o.status === s.value);
        return (
          <Card key={s.value} data-testid={`orders-col-${s.value}`} style={{ minWidth: 0 }}>
            <CardHead data-tour={at === 0 ? 'orders-columns' : undefined} style={{ minHeight: 52, padding: '12px 14px' }}>
              <span title={s.hint} style={{ display: 'inline-flex', minWidth: 0 }}><Tag tone={s.tone} mark={s.mark}>{s.label}</Tag></span>
              <span className="i-count">{inColumn.length}</span>
            </CardHead>
            <div style={{ display: 'grid', gap: 8, padding: 10, maxHeight: 560, overflowY: 'auto' }}>
              {inColumn.length === 0
                ? <div className="i-small" style={{ textAlign: 'center', padding: '14px 4px' }}>None here</div>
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
    <Rows name="Orders" testId="orders-table" head={[
      mayManage ? <label key="all" className="rw-all"><input type="checkbox" checked={allChosen} onChange={toggleAll} aria-label="Select every order shown" />Customer</label> : 'Customer',
      'What', 'Amount', 'How it stands',
    ]}>
      {visible.map((order) => {
        const status = statusOf(order.status);
        const buyer = buyerName(order);
        return (
          <Row key={order.id} testId={`orders-row-${order.id}`} picked={selected.has(order.id)} onOpen={() => open(order)}>
            <Who
              name={buyer} to={`/orders/${order.id}`} detail={[refOf(order), order.customer?.azamanId].filter(Boolean).join(' · ')}
              pick={mayManage ? <label className="rw-pick"><input type="checkbox" checked={selected.has(order.id)} onChange={() => toggle(order.id)} aria-label={`Select ${refOf(order)}`} /></label> : null}
            />
            <Pair main={whatOf(order)} />
            <Pair figure main={showMoney(orderMoney(order), rate)} />
            <Pair main={<Stands tone={status.tone} mark={status.mark}>{status.label}</Stands>} sub={placed(order)} title={formatDateTime(order.createdAt)} />
          </Row>
        );
      })}
    </Rows>
  );

  const dates = [
    dateFrom && { key: 'from', name: 'From', words: `From ${shortDay(dateFrom)}`, clear: () => setDateFrom('') },
    dateTo && { key: 'to', name: 'To', words: `To ${shortDay(dateTo)}`, clear: () => setDateTo('') },
  ].filter(Boolean);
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
            {asks && <OrderSoundControl />}
            <Button variant="ghost" icon={RefreshCw} onClick={() => { ordersQ.refetch(); statsQ.refetch(); }} disabled={!asks}>Refresh</Button>
            <Tabs value={view} onValueChange={setView} options={VIEWS} label="How to show the orders" />
          </div>
        )}
      />

      {isAdminView ? (
        <OwnerOnlyRefusal label="The order figures and the order list" testId="orders-owner-only-kpis" />
      ) : (
        <>
          {asks && <OrderSoundQuestion />}
          {asks && <NewOrderNotice fresh={alert.fresh} onGotIt={alert.gotIt} />}
          {mayRead && figures()}

          {/* Pickup and delivery: the steps after checkout, live. */}
          <PaymentReview />
          {asks && <ShopOrdersPanel can={can} newIds={alert.newIds} onNewOrder={alert.announce} />}

          <section className="i-section" style={{ marginTop: 32 }}>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">All orders</h2>
                <p className="i-section__lede">{countLine}</p>
              </div>
            </div>

            {asks && (
              <Over>
                <Which name="Which orders" value={statusFilter} onChange={(v) => setSearchParams(v ? { status: v } : {})} options={STATUS_OPTIONS} />
                <Find name="Search the orders loaded here" placeholder="Reference, customer or product" value={term} onChange={setTerm} />
                <Narrow name="Dates" used={dates}>
                  {() => (
                    <div style={{ display: 'grid', gap: 12 }}>
                      <Input type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
                      <Input type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
                    </div>
                  )}
                </Narrow>
              </Over>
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
                title={movable('DELIVERED') === 0 ? 'Pickup and delivery need a customer code. Only other paid orders without escrow can move here.' : undefined}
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
        <div style={{ display: 'grid', gap: 16 }}>
          <p className="i-text" style={{ margin: 0 }}>
            {movable('CANCELLED')} of the {chosen.length} selected {chosen.length === 1 ? 'order' : 'orders'} can be cancelled here.
            {chosen.length > movable('CANCELLED') && ' The rest are paid through escrow or are past the point of cancelling, and are left as they are.'}
            {' '}A cancelled order cannot be brought back.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setConfirmCancel(false)}>Keep them</Button>
            <Button variant="danger" disabled={bulk.isPending || movable('CANCELLED') === 0} onClick={() => runBulk('CANCELLED')}>
              Cancel {movable('CANCELLED')} {movable('CANCELLED') === 1 ? 'order' : 'orders'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
