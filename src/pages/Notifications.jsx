/**
 * Notifications: what has happened to the business, newest first: orders,
 * tables asking for the bill, bookings and account news.
 *
 * Read as the server sends it (controllers/bizNotificationController.js,
 * services/bizNotificationService.js): { notifications, hasMore, nextCursor,
 * unreadCount }, twenty to a page. The owner gets all of them; staff get those
 * of the work they hold a right for (services/businessNoticeReaders.js), and
 * what one person has read stays unread for the others. An admin looking in
 * gets none. The server filters by unread only; the groups here narrow what has
 * been loaded.
 */
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Bell, Ban, CalendarCheck, Check, CheckCheck, CheckCircle2, FileText, MessageSquare, Receipt, RotateCcw, ShieldCheck,
  ShoppingBag, Star, Truck, Users, UtensilsCrossed, Wallet, XCircle,
} from '@/components/icons';
import { notifications as notifApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { businessTypeOf, pageAvailable } from '@/lib/capabilities';
import { Button, Card, Empty, Failed, PageHead, Skel, Tabs, Tag } from '@/components/instrument';
import { useBizNotifications } from '@/hooks/useBizNotifications';
import { relativeTime } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { paymentPath } from '@/lib/directPayments';
import { failureText } from '@/lib/restaurantModel';
import { isRefusal, useMay } from '@/lib/growthShared';

// Every type the server can create (enum BizNotifType), with how it reads and where it leads.
const T = (icon, label, group, tone = 'neutral', go = null) => ({ icon, label, group, tone, go });
const FALLBACK = T(Bell, 'Update', 'account');
const TYPE_META = {
  NEW_ORDER: T(ShoppingBag, 'New order', 'orders'),
  PAYMENT_TO_CHECK: T(Wallet, 'Payment to check', 'orders', 'hold', '/payments'),
  ORDER_FUNDED: T(Wallet, 'Payment', 'orders'),
  ORDER_SATISFIED: T(CheckCircle2, 'Order satisfied', 'orders'),
  ORDER_SETTLED: T(CheckCircle2, 'Settled', 'orders', 'go'),
  ORDER_DISPUTED: T(AlertTriangle, 'Dispute', 'orders', 'stop'),
  ORDER_REFUNDED: T(RotateCcw, 'Refund', 'orders'),
  ORDER_CANCELLED: T(XCircle, 'Cancelled', 'orders'),
  DINE_IN_TAB_OPENED: T(UtensilsCrossed, 'Tab opened', 'tables', 'neutral', '/dine-in'),
  DINE_IN_TAB_FINALIZED: T(Receipt, 'Bill ready', 'tables', 'hold', '/dine-in'),
  DINE_IN_TAB_PAID: T(CheckCircle2, 'Tab paid', 'tables', 'go', '/dine-in'),
  DINE_IN_BILL_REQUESTED: T(Receipt, 'Bill asked for', 'tables', 'hold', '/dine-in'),
  RESERVATION_NEW: T(CalendarCheck, 'New booking', 'bookings', 'neutral', '/reservations'),
  RESERVATION_CONFIRMED: T(CalendarCheck, 'Booking confirmed', 'bookings', 'go', '/reservations'),
  RESERVATION_CHECKED_IN: T(CalendarCheck, 'Checked in', 'bookings', 'go', '/reservations'),
  RESERVATION_NO_SHOW: T(CalendarCheck, 'No-show', 'bookings', 'stop', '/reservations'),
  COUNTER_PROPOSAL: T(CalendarCheck, 'Counter-proposal', 'bookings', 'hold', '/reservations'),
  TRANSIT_BOOKING_NEW: T(Truck, 'New seat booked', 'bookings', 'neutral', '/transit'),
  TRANSIT_NO_SHOW: T(Truck, 'Seat no-show', 'bookings', 'stop', '/transit'),
  TRANSIT_REMINDER: T(Truck, 'Trip reminder', 'bookings', 'neutral', '/transit'),
  KYB_STATUS_CHANGED: T(ShieldCheck, 'Verification', 'account', 'neutral', '/kyb'),
  INVOICE_SENT: T(FileText, 'Invoice sent', 'account', 'neutral', '/invoices'),
  INVOICE_PAID: T(FileText, 'Invoice paid', 'account', 'go', '/invoices'),
  PENALTY_CHARGED: T(AlertTriangle, 'Penalty charged', 'account', 'stop'),
  PENALTY_REFUNDED: T(RotateCcw, 'Penalty refunded', 'account'),
  TRUST_LEVEL_CHANGED: T(ShieldCheck, 'Trust level', 'account'),
  FOLLOWED_BUSINESS: T(Bell, 'New follower', 'account'),
  AD_POST_CREATED: T(Bell, 'Ad posted', 'account'),
};
// BUSINESS_UPDATE says which page it is about in `metadata.opens` (services/tellBusiness.js OPENS).
const OPENS = {
  ORDER: T(ShoppingBag, 'Order', 'orders', 'neutral', '/orders'),
  RESERVATION: T(CalendarCheck, 'Booking', 'bookings', 'neutral', '/reservations'),
  TRIP: T(Truck, 'Trip', 'bookings', 'neutral', '/transit'),
  TABLE_BOOKING: T(CalendarCheck, 'Table booking', 'bookings', 'neutral', '/table-bookings'),
  PERSON: T(Users, 'Team', 'account', 'neutral', '/employees'),
  TIME_OFF: T(CalendarCheck, 'Time off', 'account', 'hold', '/time-off'),
  SWAP: T(CalendarCheck, 'Shift swap', 'account', 'neutral', '/scheduling'),
  ROOM_TASK: T(Bell, 'Room request', 'bookings', 'hold', '/hotel-housekeeping'),
  CUSTOMER_CHAT: T(MessageSquare, 'Message', 'orders', 'neutral', '/messages'),
  REVIEW: T(Star, 'Review', 'account', 'neutral', '/reviews'),
  VEHICLE: T(Truck, 'Vehicle', 'account', 'neutral', '/transit-fleet'),
};
const metaOf = (n) => (n.type === 'BUSINESS_UPDATE' ? OPENS[n.metadata?.opens] : TYPE_META[n.type]) || FALLBACK;

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'orders', label: 'Orders' },
  { value: 'tables', label: 'Tables' },
  { value: 'bookings', label: 'Bookings' },
  { value: 'account', label: 'Account' },
];

const dayOf = (iso) => new Date(iso).toDateString();

export default function Notifications() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { isOwner, isAdminView, bizProfile, user } = useAuth();
  const kind = bizProfile ? businessTypeOf(bizProfile) : null;
  // A filter for a kind of notice this business never gets is not offered (src/lib/capabilities.js).
  const offered = (f) => !kind || (f.value === 'tables' ? pageAvailable(kind, '/dine-in')
    : f.value === 'bookings' ? pageAvailable(kind, '/reservations') || pageAvailable(kind, '/transit') : true);
  const { may, ready, unknown } = useMay();
  // Staff without the right, and an admin looking in, are not asked for.
  const reads = !isAdminView && (Boolean(isOwner) || may('notifications.view'));
  const [filter, setFilter] = useState('all');

  useBizNotifications({ count: reads });

  const list = useInfiniteQuery({
    queryKey: ['biz-notifications', filter === 'unread' ? 'unread' : 'all', user?.id, bizProfile?.id],
    placeholderData: () => undefined,
    queryFn: ({ pageParam }) => notifApi.list({ ...(pageParam ? { cursor: pageParam } : {}), ...(filter === 'unread' ? { unreadOnly: 'true' } : {}) }),
    initialPageParam: undefined,
    getNextPageParam: (last) => (last?.hasMore && last.nextCursor ? last.nextCursor : undefined),
    enabled: reads,
  });

  const loaded = useMemo(() => (list.data?.pages || []).flatMap((p) => p.notifications || []), [list.data]);
  const unread = list.data?.pages?.[0]?.unreadCount;
  const rows = useMemo(
    () => loaded.filter((n) => ['all', 'unread'].includes(filter) || metaOf(n).group === filter),
    [loaded, filter],
  );

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['biz-notifications'] });
    qc.invalidateQueries({ queryKey: ['biz-notifications-count'] });
  };
  const markOne = useMutation({
    mutationFn: (id) => notifApi.markRead(id),
    onSuccess: refresh,
    onError: (err) => toast.stop(err.message || 'Could not mark it read.'),
  });
  const markAll = useMutation({
    mutationFn: () => notifApi.markAllRead(),
    onSuccess: (res) => { toast.go(`${res?.updated ?? 'All'} marked as read`); refresh(); },
    onError: (err) => toast.stop(err.message || 'Could not mark them read.'),
  });

  const groups = useMemo(() => {
    const today = new Date().toDateString();
    const yesterday = new Date(Date.now() - 86_400_000).toDateString();
    const out = { Today: [], Yesterday: [], Older: [] };
    rows.forEach((n) => { out[dayOf(n.createdAt) === today ? 'Today' : dayOf(n.createdAt) === yesterday ? 'Yesterday' : 'Older'].push(n); });
    return Object.entries(out).filter(([, items]) => items.length > 0);
  }, [rows]);

  const open = (n) => {
    if (!n.isRead) markOne.mutate(n.id);
    const m = n.metadata || {};
    const meta = metaOf(n);
    if (n.type === 'PAYMENT_TO_CHECK') navigate(m.kind && m.billId ? paymentPath(m.kind, m.billId) : meta.go);
    else if (n.type === 'BUSINESS_UPDATE' && m.opens === 'TRIP' && m.parcelQueue === '1') {
      if (!bizProfile?.id || (kind && !pageAvailable(kind, '/transit-cargo')) ||
          (!isOwner && (!ready || unknown || !may('transit.cargo.manage')))) {
        toast.neutral('Parcel requests are unavailable for this business or role.');
        return;
      }
      if (typeof m.tripId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(m.tripId)) {
        toast.neutral('This trip link is no longer available.');
        return;
      }
      navigate('/transit-cargo?' + new URLSearchParams({ business: bizProfile.id, requests: m.tripId }));
    }
    else if (m.orderId) navigate(`/orders/${m.orderId}`);
    // A reservation leads to its own trip, where it is confirmed.
    else if (meta.go === '/transit' && m.tripId && (!kind || pageAvailable(kind, meta.go))) navigate(`${meta.go}?trip=${encodeURIComponent(m.tripId)}`);
    else if (m.opens === 'CUSTOMER_CHAT' && m.customerId) navigate(`/messages?userId=${encodeURIComponent(m.customerId)}`);
    else if (meta.go && (!kind || pageAvailable(kind, meta.go))) navigate(meta.go);
  };

  // Refused: nothing in this person's work sends notices (or the job ended).
  if (!reads || isRefusal(list.error)) {
    return (
      <div data-testid="notifications">
        <PageHead title="Notifications" lede="What has happened to the business." />
        <Empty icon={Ban} title="No notifications for you here"
          body={isAdminView ? 'The notifications of a business are for its own people. An admin looking in is not sent them.'
            : 'You get the notifications of the work you do here: orders, tables, bookings, messages. The owner decides who does what under Team.'} />
      </div>
    );
  }

  const failure = list.isError ? failureText(list.error, 'the notifications') : null;

  return (
    <div data-testid="notifications">
      <PageHead
        title="Notifications"
        lede={isOwner ? 'What has happened to the business, newest first.' : 'What has happened in your work here, newest first.'}
        actions={(
          <>
            <Button size="sm" onClick={() => list.refetch()} busy={list.isFetching && !list.isFetchingNextPage}>Refresh</Button>
            <Button size="sm" variant="primary" icon={CheckCheck} disabled={!unread || markAll.isPending} busy={markAll.isPending} onClick={() => markAll.mutate()}>
              {unread ? `Mark ${unread} as read` : 'Mark all as read'}
            </Button>
          </>
        )}
      >
        <Tabs value={filter} onValueChange={setFilter} label="Show" options={FILTERS.filter(offered).map((f) => (f.value === 'unread' && unread ? { ...f, count: unread } : f))} />
      </PageHead>

      {list.isLoading ? (
        <div style={{ display: 'grid', gap: 10 }}><Skel h={72} /><Skel h={72} /><Skel h={72} /></div>
      ) : failure ? (
        <Failed testId="notifications-failed" title={failure.title} body={failure.body} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <Empty
          icon={Bell}
          title={loaded.length > 0 ? 'Nothing of that kind in what is loaded' : filter === 'unread' ? 'Everything has been read' : 'All quiet here'}
          body={loaded.length > 0 ? 'Load more notifications, or choose another group.' : 'New orders, bills asked for and booking news appear here.'}
          action={list.hasNextPage ? <Button size="sm" busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button> : undefined}
        />
      ) : (
        <div>
          {groups.map(([title, items]) => (
            <section key={title} className="i-section" aria-label={title}>
              <div className="i-section__head"><h2 className="i-h2">{title}</h2></div>
              <Card flush>
                {items.map((n, index) => {
                  const meta = metaOf(n);
                  const Icon = meta.icon;
                  return (
                    <div
                      key={n.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`notification-${n.id}`}
                      data-unread={!n.isRead || undefined}
                      onClick={() => open(n)}
                      onKeyDown={(e) => { if (e.key === 'Enter') open(n); }}
                      style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 20px', cursor: 'pointer', borderTop: index ? '1px solid var(--line)' : 'none' }}
                    >
                      <span aria-hidden style={{ flex: 'none', width: 32, height: 32, borderRadius: 'var(--r2)', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
                        <Icon size={16} strokeWidth={1.75} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <Tag tone={meta.tone} mark={meta.mark}>{meta.label}</Tag>
                          <span className="i-small">{relativeTime(n.createdAt)}</span>
                          {!n.isRead && <span style={{ font: '600 13px/1 var(--font)', color: 'var(--accent-ink)' }}>New</span>}
                        </div>
                        <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 8 }}>
                          {/* Unread: the title in full weight, and the word "New" beside the time. */}
                          <span style={{ font: `${n.isRead ? 500 : 600} 14px/1.4 var(--font)`, color: 'var(--text)', overflowWrap: 'anywhere', minWidth: 0 }}>{n.title}</span>
                        </div>
                        <div className="i-text" style={{ marginTop: 2, overflowWrap: 'anywhere' }}>{n.body}</div>
                      </div>
                      {!n.isRead && (
                        <Button size="sm" variant="ghost" iconOnly icon={Check} aria-label="Mark as read" title="Mark as read" onClick={(e) => { e.stopPropagation(); markOne.mutate(n.id); }} />
                      )}
                    </div>
                  );
                })}
              </Card>
            </section>
          ))}
          {list.hasNextPage && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 24 }}>
              <Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
