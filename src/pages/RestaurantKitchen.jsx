/**
 * Kitchen: the tickets the floor has sent, in the order the kitchen should cook
 * them. Start a ticket, mark it ready, serve it; bump one item or the whole
 * ticket; give it to a chef; sell a dish out.
 *
 * Read as the server sends it (routes/businessOSRoutes.js, restaurant/kds*):
 *   - the board is { board: { allOrders, byStation, totalActive, rushCount } }, ONE status
 *     at a time (or the live board, PENDING, HELD, NEW, PREPARING and READY, when none is asked for),
 *     rush tickets first;
 *   - a ticket and its items only move forward: NEW, PREPARING, READY, SERVED;
 *   - a PENDING ticket (a waiter has not confirmed it) or a HELD one (queued by a kitchen hold) is not
 *     in the kitchen: it is shown with its reason and no step, because the server refuses to move it;
 *   - a chef is a CHEF or MANAGER, listed by GET /employees (employees.view);
 *   - selling a dish out is POST /restaurant/toggle-86 { productId, is86ed } (restaurant.menu.manage);
 *     a colleague's change is found by asking the list again (hooks/useKitchenSoldOut.js);
 *   - every request names the workplace on screen (x-azaman-business) and every cached answer is
 *     kept under it, so a late answer or a switch never shows one kitchen's work in another's.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ChefHat, Clock, AlertTriangle, Maximize2, Minimize2, RefreshCw, Search, Ban, Flame,
} from '@/components/icons';
import { restaurantOpsApi as restaurantApi, employeeApi } from '@/lib/marketplaceApi';
import { Button, Card, CardHead, CardBody, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tabs, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { usePaneActive } from '@/lib/paneActive';
import { getSocket } from '@/lib/socket';
import { qk } from '@/lib/queryKeys';
import { HANDED_OVER_MAX, HANDED_OVER_SHOWN, isWaiting, kitchenSummary, moreHandedOver, ticketsFrom, WAITING } from '@/lib/kitchenBoard';
import { failureText } from '@/lib/restaurantModel';
import { invalidatePermissionCache, rightsKey, usePermission } from '@/hooks/usePermission';
import KitchenDishes from '@/components/kitchen/KitchenDishes';
import KitchenControls from '@/components/kitchen/KitchenControls';
import KitchenEstimate from '@/components/kitchen/KitchenEstimate';
import KitchenInstructions from '@/components/kitchen/KitchenInstructions';
import { awaitingInstructions, changeInstructions } from '@/lib/kitchenInstructions';
import { changeKitchenTicket, kitchenChangeMessage, reviewedTicket } from '@/lib/kitchenChange';
import { reviseEstimate } from '@/lib/kitchenEstimate';
import KitchenRail, { WaitingSteps } from '@/components/kitchen/KitchenRail';
import { NewOrderNotice, OrderSoundControl, OrderSoundQuestion } from '@/components/orders/NewOrderAlert';
import { useAuth } from '@/lib/AuthContext';
import { useKitchenSoldOut } from '@/hooks/useKitchenSoldOut';
import { useNewOrderAlert } from '@/hooks/useNewOrderAlert';
import { newTickets } from '@/lib/newOrders';
import { playTicketTone } from '@/lib/orderSound';

const FLOW = ['NEW', 'PREPARING', 'READY', 'SERVED'];
const STATUS_TONE = { PENDING: WAITING.PENDING.tone, HELD: WAITING.HELD.tone, NEW: 'cool', PREPARING: 'hold', READY: 'go', SERVED: 'neutral', CANCELLED: 'stop' };
const STATUS_WORD = { PENDING: WAITING.PENDING.word, HELD: WAITING.HELD.word, NEW: 'New', PREPARING: 'Cooking', READY: 'Ready', SERVED: 'Served', CANCELLED: 'Cancelled' };
/** The server's capitals (GRILL, PEANUT, NO PEPPER) as words; anything with lower case is left as it was written. */
const asWords = (s) => (typeof s === 'string' && s && !/[a-z]/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : s);
/** A station chip: a pill, the chosen one on the business's soft tint. Tall enough for a finger. */
const chip = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-md)', padding: '0 16px', flex: 'none',
  borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap', font: '500 14px/1 var(--font)',
  border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});
/** What the next step on a ticket (or an item) is called for the person pressing it. */
const TICKET_STEP = { NEW: 'Start cooking', PREPARING: 'Mark ready', READY: 'Serve' };
const ITEM_STEP = { NEW: 'Start', PREPARING: 'Ready', READY: 'Served' };
const nextOf = (status) => (FLOW.includes(status) && status !== 'SERVED' ? FLOW[FLOW.indexOf(status) + 1] : null);

const stationsOf = (ticket) => [...new Set((ticket.items || []).map((i) => i.station || ticket.station || 'HOT'))];

/**
 * How long a ticket has been in the kitchen. A ticket still being cooked (or
 * waiting to be served) runs against its target when the server has one; a
 * finished one shows how long it took. One that is not in the kitchen yet shows
 * how long it has waited, with no target and no alert: the server starts its
 * clock again when it is confirmed or released.
 */
export function TicketTimer({ ticket, onThreshold }) {
  const finished = ticket.status === 'SERVED' || ticket.status === 'CANCELLED';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (finished) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [finished, ticket.sentAt]);

  const end = ticket.status === 'SERVED' ? ticket.servedAt : ticket.status === 'CANCELLED' ? null : now;
  const seconds = ticket.sentAt && end
    ? Math.max(0, Math.floor((new Date(end) - new Date(ticket.sentAt)) / 1000)) : NaN;
  const mins = Math.floor(seconds / 60);
  const waiting = isWaiting(ticket);
  const cooking = ticket.status === 'NEW' || ticket.status === 'PREPARING';
  const target = cooking ? ticket.targetPrepMinutes || ticket.prepTimeMinutes || null : null;
  const late = Boolean(end) && !finished && target != null && mins >= target;
  const warning = Boolean(end) && !finished && !late && target != null && mins >= target * 0.75;

  // Every hook runs on every render, before anything returns early: a ticket
  // that becomes cancelled (no end time) must not change the hook order.
  const last = useRef({ late, warning });
  useEffect(() => {
    if (late && !last.current.late) onThreshold?.('overtime');
    else if (warning && !last.current.warning) onThreshold?.('warning');
    last.current = { late, warning };
  }, [late, warning, onThreshold]);

  if (!end) return null;
  if (!Number.isFinite(seconds)) return <span className="i-num">—</span>;

  const colour = late ? 'var(--stop)' : warning ? 'var(--hold)' : finished || waiting ? 'var(--text-3)' : 'var(--go)';
  return (
    <span
      className="i-num"
      title={finished ? 'Time from sent to served' : 'Time since it was sent'}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 15, fontWeight: 600, lineHeight: 1, color: colour }}
    >
      <Clock size={16} strokeWidth={1.75} />
      {mins}:{String(seconds % 60).padStart(2, '0')}
      {target != null && !finished && <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-3)' }}>/ {target}m</span>}
    </span>
  );
}

export default function RestaurantKitchen() {
  const { bizProfile, user } = useAuth() || {};
  const { status, hasPermission, checking, isOwner } = usePermission();
  if (!bizProfile?.id || !user?.id || status === 'unresolved') {
    return <div data-testid="kitchen"><Skel h={260} /></div>;
  }
  if (status === 'unavailable') {
    return <Failed title="Could not verify kitchen access." onRetry={invalidatePermissionCache} />;
  }
  if (!hasPermission('restaurant.kitchen.view')) {
    return (
      <div data-testid="kitchen">
        <PageHead title="Kitchen" lede="Tickets from the floor, in the order the kitchen should cook them." />
        <Empty icon={Ban} title="You do not have access to the kitchen"
          body="Ask the owner for permission to view kitchen tickets at this workplace (restaurant.kitchen.view)." />
      </div>
    );
  }

  // A handover can happen at the same counter. Retire drafts, confirmations
  // and subscriptions when the person or their kitchen duties change.
  const rights = {
    isOwner,
    manage: hasPermission('restaurant.kitchen.manage'),
    floor: hasPermission('restaurant.dinein.manage'),
    settings: hasPermission('settings.manage'),
    staff: hasPermission('employees.view'),
    menu: hasPermission('restaurant.menu.view'),
    sellOut: hasPermission('restaurant.menu.manage'),
  };
  return <KitchenBoard key={JSON.stringify([user.id, rights])} userId={user.id}
    businessId={bizProfile.id} rights={rights} checking={checking} />;
}

// Never use the app's previous-page placeholder for another worker or outlet.
const scopedRead = { placeholderData: () => undefined };

function KitchenBoard({ businessId, userId, rights, checking }) {
  const queryClient = useQueryClient();
  const ask = usePaneActive();
  const manage = !checking && rights.manage;
  const floor = !checking && rights.floor;
  const settingsRight = !checking && rights.settings;
  const sellOut = !checking && rights.sellOut;
  const sellsOut = sellOut && rights.menu;
  const current = useRef(null);
  useLayoutEffect(() => {
    current.current = businessId;
    // Keep the worker's board view, never a previous outlet's lookup.
    setSearch('');
    setStation('ALL');
    setServedLimit(HANDED_OVER_SHOWN);
    return () => { current.current = null; };
  }, [businessId]);

  const [selected, setMode] = useState('rail');    // rail (opens first) | tickets | dishes
  const mode = selected === 'dishes' && !sellsOut ? 'rail' : selected;
  const [tab, setTab] = useState('active');   // active | served | all
  const [station, setStation] = useState('ALL');
  const [search, setSearch] = useState('');
  const [kiosk, setKiosk] = useState(false);
  // How many handed-over tickets are asked for (the server trims the list; an older one sends them all).
  const [servedLimit, setServedLimit] = useState(HANDED_OVER_SHOWN);

  // The live board: asked on every tab, because the figures below the board are about
  // them whichever tab is open.
  const cooking = useQuery({
    ...scopedRead,
    queryKey: [...qk.kitchen.tickets(businessId), userId, 'cooking'],
    queryFn: () => restaurantApi.kitchenOrders({ businessId }),
    refetchInterval: 15000,
    refetchIntervalInBackground: true, // a new ticket must ring with another window in front
    enabled: ask,
  });
  const arrived = useMemo(() => (cooking.data ? newTickets(ticketsFrom(cooking.data)) : undefined), [cooking.data]);
  const alert = useNewOrderAlert({ board: 'kitchen', businessId, rows: arrived, active: ask });
  const history = useQuery({
    ...scopedRead,
    queryKey: [...qk.kitchen.tickets(businessId), userId, 'history', tab, servedLimit],
    queryFn: () => restaurantApi.kitchenOrders({ status: tab === 'served' ? 'SERVED' : 'ALL', limit: servedLimit, businessId }),
    refetchInterval: 15000,
    enabled: ask && tab !== 'active',
  });
  // The rail's other two columns, asked only while the rail is open: the ready tickets, and the last ones handed over.
  const railReady = useQuery({
    ...scopedRead,
    queryKey: [...qk.kitchen.tickets(businessId), userId, 'rail', 'READY'],
    queryFn: () => restaurantApi.kitchenOrders({ status: 'READY', businessId }),
    refetchInterval: 15000,
    enabled: ask && mode === 'rail',
  });
  const railServed = useQuery({
    ...scopedRead,
    queryKey: [...qk.kitchen.tickets(businessId), userId, 'rail', 'SERVED', servedLimit],
    queryFn: () => restaurantApi.kitchenOrders({ status: 'SERVED', limit: servedLimit, businessId }),
    refetchInterval: 15000,
    enabled: ask && mode === 'rail',
  });
  const stats = useQuery({
    ...scopedRead,
    queryKey: [...qk.kitchen.stats(businessId), userId],
    queryFn: () => restaurantApi.getKitchenStats(businessId),
    refetchInterval: 15000,
    enabled: ask,
  });
  // Who can be given a ticket: only for someone who may hand tickets out and read the staff list.
  const canList = manage && rights.staff;
  const staff = useQuery({
    ...scopedRead,
    queryKey: [...qk.kitchen.staff(businessId), userId],
    queryFn: () => employeeApi.getEmployees(businessId),
    enabled: ask && canList,
  });

  const employees = canList && !staff.isError ? staff.data?.employees : undefined;
  const chefs = useMemo(
    () => (employees || []).filter((e) => e.status === 'ACTIVE' && (e.role === 'CHEF' || e.role === 'MANAGER')),
    [employees],
  );
  const chefName = (id) => {
    const found = employees?.find((e) => e.id === id);
    return found ? (found.user?.displayName || found.user?.username || found.title || 'Chef') : null;
  };

  const board = tab === 'active' ? cooking : history;
  const shown = ticketsFrom(board.data);
  const sorted = useMemo(
    () => (tab === 'active' ? shown : [...shown].sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1))),
    [shown, tab],
  );
  const stations = useMemo(() => [...new Set(sorted.flatMap(stationsOf))].sort(), [sorted]);
  const term = search.trim().toLowerCase();
  const visible = sorted.filter((order) => {
    if (station !== 'ALL' && !stationsOf(order).includes(station)) return false;
    if (!term) return true;
    return String(order.ticketNumber).includes(term)
      || (order.tableNumber || '').toLowerCase().includes(term)
      || (order.serverName || '').toLowerCase().includes(term)
      || (order.items || []).some((it) => (it.name || '').toLowerCase().includes(term));
  });

  const summary = kitchenSummary(stats.data, ticketsFrom(cooking.data));
  const counts = stats.data?.stats;

  // Read one workplace's board again. An answer already on its way was read before the change, so it is
  // dropped first: a first load would otherwise be joined instead of asked again.
  const refresh = (at) => [qk.kitchen.tickets(at), qk.kitchen.stats(at)].forEach(async (queryKey) => {
    await queryClient.cancelQueries({ queryKey });
    queryClient.invalidateQueries({ queryKey });
  });
  const refused = (err, did) => toast.stop(err.statusCode === 403 ? `You do not have the right to ${did}. ${err.message}` : `Could not ${did}: ${err.message}`);

  // Each change carries the workplace it was pressed in (`at`). Its answer refreshes that workplace's board,
  // and is told only while that workplace is still the one on screen.
  const told = (at, tell) => { if (!checking && current.current === at) tell(); };
  const ticketChange = {
    networkMode: 'always',
    retry: false,
    mutationFn: changeKitchenTicket,
    onError: (error, { at }) => told(at, () => toast.stop(kitchenChangeMessage(error))),
    // A failed connection may still have delivered the request.
    onSettled: (_saved, _error, { at }) => refresh(at),
  };
  const bump = useMutation({
    ...ticketChange,
    onSuccess: (_data, { at }) => told(at, () => toast.go('Ticket moved on')),
  });
  const move = (ticket) => bump.mutate({ ...reviewedTicket(ticket, businessId), how: 'move', status: nextOf(ticket.status) });
  const done = { confirm: 'Confirmed', decline: 'Taken off the tab', release: 'With the kitchen' };
  const waitStep = useMutation({
    ...ticketChange,
    onSuccess: (_data, { at, how }) => told(at, () => toast.go(done[how])),
  });
  const waited = (how) => (ticket) => waitStep.mutate({
    at: businessId, orderId: ticket.id, how, locationId: ticket.locationId, updatedAt: ticket.updatedAt,
  });
  const act = {
    ...(manage || floor ? { confirm: waited('confirm'), decline: waited('decline') } : {}),
    ...(manage ? { release: waited('release') } : {}),
  };
  const itemStep = useMutation(ticketChange);
  const assign = useMutation({
    ...ticketChange,
    onSuccess: (_data, { at }) => told(at, () => toast.go('Chef assigned')),
  });
  const running = (change) => (change.isPending && change.variables.at === businessId ? change.variables : null);
  const movingId = running(bump)?.orderId ?? running(waitStep)?.orderId ?? null;
  const steppingId = running(itemStep)?.itemId ?? null;
  const estimate = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ at, ticket, minutes }) => reviseEstimate(ticket, at, minutes),
    onSuccess: async (_saved, { at }) => {
      if (current.current !== at) return;
      // A timing update may have committed before the cook handed over.
      // A successful receipt triggers no 403, so check the same employee
      // before confirming it and offering another change on this open page.
      if (!rights.isOwner) {
        const queryKey = rightsKey(at, userId);
        // A read already in flight may predate the handover.
        await queryClient.refetchQueries({ queryKey, exact: true, type: 'active' }, { cancelRefetch: true });
        const grant = queryClient.getQueryState(queryKey);
        if (grant?.status !== 'success' || grant.fetchStatus !== 'idle' || grant.isInvalidated) return;
        if (!grant.data.includes('*') && !(grant.data.includes('restaurant.kitchen.view')
          && grant.data.includes('restaurant.kitchen.manage'))) return;
      }
      if (current.current === at) toast.go('Estimate updated');
    },
    onError: (err, { at }) => told(at, () => toast.stop(err.statusCode === 403
      ? 'You cannot change the estimate at this outlet.'
      : err.statusCode === 409
        ? 'This ticket changed. Review it before setting another time.'
        : 'The estimate was not confirmed. Check the ticket before retrying.')),
    onSettled: (_saved, _err, { at }) => refresh(at),
  });
  const estimateOptions = {
    businessId, manage: manage && ask, busy: Boolean(running(estimate)),
    send: (ticket, minutes) => estimate.mutateAsync({ at: businessId, ticket, minutes }).catch(() => {}),
  };
  const instructions = useMutation({
    retry: false,
    networkMode: 'always',
    gcTime: 0,
    mutationFn: changeInstructions,
    onSuccess: (_saved, { at, acknowledge }) => told(at, () => toast.go(acknowledge
      ? 'Instructions acknowledged' : 'Instructions added. Review the updated ticket.')),
    onError: (err, { at }) => told(at, () => toast.stop(err.statusCode === 403
      ? 'You cannot change instructions at this outlet.'
      : err.statusCode === 409
        ? 'This ticket changed. Check its instructions again.'
        : 'Update not confirmed. Check the ticket and speak to the kitchen directly.')),
    // Keep progress blocked until we have requested the current kitchen
    // state, even when only the response to the change went missing.
    onSettled: async (_saved, _err, { at }) => {
      const queryKey = qk.kitchen.tickets(at);
      await queryClient.cancelQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey });
    },
  });
  const instructionOptions = {
    businessId, manage: estimateOptions.manage,
    enabled: (mode === 'rail' ? cooking : board).data?.board?.instructionReview === true,
    busy: Boolean(running(instructions) || running(estimate) || running(assign) || movingId || steppingId),
    savingId: running(instructions)?.ticket.id,
    change: (ticket, acknowledge, note) => instructions.mutateAsync({ at: businessId, ticket, acknowledge, note }).catch(() => {}),
  };
  const dishes = useMemo(
    () => new Map(shown.flatMap((t) => t.items || []).filter((i) => i.productId).map((i) => [i.productId, i.name || 'A dish'])),
    [shown],
  );
  // The marks are on the ticket cards and the dishes, so the rail does not ask for them.
  const soldOut = useKitchenSoldOut({
    businessId, canRead: sellsOut, showing: mode !== 'rail', dishes,
    onRefused: (err) => refused(err, 'change this dish'),
  });

  const onThreshold = playTicketTone;

  const followBoard = ask && cooking.error?.statusCode !== 403;
  // This room carries no tickets. Read the board again under the current
  // rights, coalescing bursts without postponing the first read indefinitely.
  useEffect(() => {
    if (!followBoard) return undefined;
    const socket = getSocket();
    if (!socket) return undefined;
    const selection = { businessProfileId: businessId };
    let active = true;
    let nextRead = 0;
    let timer;
    const changed = (event) => {
      if (!active || event?.businessProfileId !== businessId || timer != null) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!active || document.hidden || current.current !== businessId) return;
        // A rail refresh reads four feeds. Keep room for normal staff actions.
        nextRead = Date.now() + 8000;
        refresh(businessId);
      }, Math.max(250, nextRead - Date.now()));
    };
    const join = () => {
      socket.timeout(5000).emit('join_kitchen_board', selection, (error, ack) => {
        // Close the gap between the initial HTTP read and joining the room.
        if (!error && ack?.ok === true) changed(ack);
      });
    };
    socket.on('connect', join);
    socket.on('kitchen_board_changed', changed);
    if (socket.connected) join();
    return () => {
      active = false;
      clearTimeout(timer);
      socket.off('connect', join);
      socket.off('kitchen_board_changed', changed);
      if (socket.connected) socket.emit('leave_kitchen_board', selection);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followBoard, businessId, queryClient]);

  const { announce } = alert;
  // New and changed tickets arrive over the socket as { businessProfileId, locationId, order }
  // (AZM-backend docs/live-events.md). Another workplace's are not this board's news.
  useEffect(() => {
    const socket = getSocket();
    if (!socket || !businessId) return undefined;
    const onUpdated = (event) => { if (event?.businessProfileId === businessId) refresh(businessId); };
    const onNew = (event) => {
      if (event?.businessProfileId !== businessId) return;
      const ticket = event.order;
      if (ticket?.status === 'NEW') announce(ticket.id);
      toast.neutral(`New ticket #${ticket?.ticketNumber ?? ''}${ticket?.tableNumber ? ` for ${ticket.tableNumber}` : ''}`);
      refresh(businessId);
    };
    socket.on('kds_new_order', onNew);
    socket.on('kds_order_updated', onUpdated);
    return () => { socket.off('kds_new_order', onNew); socket.off('kds_order_updated', onUpdated); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announce, queryClient, businessId]);

  useEffect(() => { if (station !== 'ALL' && !stations.includes(station)) setStation('ALL'); }, [stations, station]);

  const wrapper = kiosk
    ? { position: 'fixed', inset: 0, zIndex: 60, overflow: 'auto', padding: 20, background: 'var(--bg)' }
    : undefined;
  const boardFailure = board.isError ? failureText(board.error, 'the kitchen board') : null;

  return (
    <div data-testid="kitchen" style={wrapper}>
      <PageHead
        title="Kitchen"
        lede="Tickets from the floor, in the order the kitchen should cook them."
        actions={(
          <>
            <OrderSoundControl />
            <Button variant="ghost" size="sm" iconOnly icon={kiosk ? Minimize2 : Maximize2} aria-label={kiosk ? 'Leave full screen' : 'Full screen'} title={kiosk ? 'Leave full screen' : 'Full screen'} onClick={() => setKiosk(!kiosk)} />
            <Button variant="default" size="sm" icon={RefreshCw} busy={board.isFetching} onClick={() => { refresh(businessId); queryClient.invalidateQueries({ queryKey: qk.kitchen.soldOut(businessId) }); }}>Refresh</Button>
          </>
        )}
      >
        <Tabs
          value={mode}
          onValueChange={setMode}
          label="Kitchen view"
          options={[
            { value: 'tickets', label: 'Tickets' },
            { value: 'rail', label: 'Rail' },
            ...(sellsOut ? [{ value: 'dishes', label: 'Dishes' }] : []),
          ]}
        />
        {mode === 'tickets' && (
          <div style={{ marginTop: 8 }}>
            <Tabs
              value={tab}
              onValueChange={setTab}
              label="Which tickets"
              options={[
                { value: 'active', label: 'Active', count: cooking.isError || !cooking.data ? undefined : ticketsFrom(cooking.data).length },
                { value: 'served', label: 'Served' },
                { value: 'all', label: 'All tickets' },
              ]}
            />
          </div>
        )}
      </PageHead>

      <OrderSoundQuestion />
      <NewOrderNotice fresh={alert.fresh} onGotIt={alert.gotIt} what={['new ticket', 'new tickets']} />

      {mode !== 'dishes' && <KitchenControls key={businessId} businessId={businessId} ask={ask} canHold={manage} canRoute={settingsRight} onChanged={refresh} />}

      {mode !== 'rail' && soldOut.failed && (
        <div className="i-banner i-banner--hold" role="status" data-testid="kitchen-sold-out-failed" style={{ marginBottom: 16 }}>
          <AlertTriangle size={16} strokeWidth={1.75} aria-hidden />
          <div className="i-banner__body">
            {soldOut.known ? 'Sold-out dishes could not be checked just now, so the marks below may be out of date.' : 'Sold-out dishes could not be loaded, so none are marked below.'}
          </div>
          <Button size="sm" busy={soldOut.checking} onClick={soldOut.retry}>Try again</Button>
        </div>
      )}

      {mode === 'dishes' ? <KitchenDishes key={businessId} businessId={businessId} soldOut={soldOut} /> : mode === 'rail' ? (
        <KitchenRail
          estimateOptions={estimateOptions}
          instructionOptions={instructionOptions}
          newIds={alert.newIds}
          canMove={manage}
          act={act}
          movingId={movingId}
          onMove={move}
          servedShown={servedLimit}
          onShowMore={setServedLimit}
          sources={{
            cooking: { tickets: ticketsFrom(cooking.data), loading: cooking.isLoading, failed: cooking.isError, onRetry: () => cooking.refetch() },
            ready: { tickets: ticketsFrom(railReady.data), loading: railReady.isLoading, failed: railReady.isError, onRetry: () => railReady.refetch() },
            served: { tickets: ticketsFrom(railServed.data), loading: railServed.isLoading, failed: railServed.isError, onRetry: () => railServed.refetch() },
          }}
        />
      ) : (
      <>
      <div className="i-toolbar" style={{ alignItems: 'center', marginBottom: 16 }}>
        <div style={{ flex: '1 1 240px', maxWidth: 360 }}>
          <Input icon={Search} placeholder="Ticket, table, waiter or dish" aria-label="Search tickets" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {stations.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Station">
            {['ALL', ...stations].map((name) => (
              <button key={name} type="button" style={chip(station === name)} aria-pressed={station === name} onClick={() => setStation(name)}>
                {name === 'ALL' ? 'All stations' : asWords(name)}
              </button>
            ))}
          </div>
        )}
      </div>

      {board.isLoading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
          {[0, 1, 2, 3].map((i) => <Skel key={i} h={260} style={{ borderRadius: 'var(--r5)' }} />)}
        </div>
      ) : boardFailure ? (
        <Failed testId="kitchen-failed" title={boardFailure.title} body={boardFailure.body} onRetry={() => board.refetch()} />
      ) : visible.length === 0 ? (
        <Empty
          icon={ChefHat}
          title={sorted.length > 0 ? 'No ticket matches' : tab === 'active' ? 'The kitchen board is clear' : tab === 'served' ? 'Nothing has been served yet' : 'No tickets yet'}
          body={sorted.length > 0 ? 'Try another word or station.' : tab === 'active' ? 'Tickets appear here the moment the floor sends them.' : 'Served and cancelled tickets stay here.'}
          action={sorted.length > 0 ? <Button size="sm" onClick={() => { setSearch(''); setStation('ALL'); }}>Show every ticket</Button> : undefined}
        />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14, alignItems: 'start' }}>
          {visible.map((order) => {
            const open = order.status === 'NEW' || order.status === 'PREPARING' || order.status === 'READY';
            const items = order.items || [];
            const done = items.filter((i) => i.status === 'READY' || i.status === 'SERVED').length;
            const step = TICKET_STEP[order.status];
            const paused = awaitingInstructions(order, instructionOptions);
            const waitingOn = chefName(order.employeeId);
            return (
              <Card key={order.id} data-testid={`ticket-${order.ticketNumber}`} data-new={alert.newIds.has(order.id) || undefined} style={{ overflow: 'hidden', ...(alert.newIds.has(order.id) ? { outline: '3px solid var(--accent)' } : {}) }}>
                <CardHead style={{ alignItems: 'flex-start', padding: '16px 20px' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="i-num" style={{ fontSize: 18, fontWeight: 600, lineHeight: 1.2, color: 'var(--text-2)' }}>#{order.ticketNumber}</span>
                      <span style={{ font: '600 18px/1.2 var(--font)', letterSpacing: '-0.01em', color: 'var(--text)' }}>{order.tableNumber || 'Bar / counter'}</span>
                      {order.isRush && <Tag tone="stop">Rush</Tag>}
                    </div>
                    <div className="i-small" style={{ marginTop: 4, fontWeight: 400 }}>
                      {order.serverName ? `Waiter: ${order.serverName}` : 'No waiter named'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, flex: 'none' }}>
                    <Tag tone={STATUS_TONE[order.status] || 'neutral'} mark={WAITING[order.status]?.mark || (order.status === 'PREPARING' ? 'live' : undefined)}>{STATUS_WORD[order.status] || order.status}</Tag>
                    <TicketTimer ticket={order} onThreshold={onThreshold} />
                  </div>
                </CardHead>
                <KitchenEstimate ticket={order} options={paused ? { ...estimateOptions, manage: false } : estimateOptions} />

                {isWaiting(order) && (
                  <div className="i-small" data-testid={`ticket-reason-${order.ticketNumber}`} style={{ padding: '10px 20px', borderBottom: '1px solid var(--line)' }}>
                    {WAITING[order.status].reason}
                    <div style={{ marginTop: 10 }}><WaitingSteps ticket={order} act={act} moving={movingId === order.id} /></div>
                  </div>
                )}
                {order.allergyAlerts?.length > 0 && (
                  <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 20px', background: 'var(--danger-fill)', color: '#fff', font: '600 14px/1.35 var(--font)' }}>
                    <AlertTriangle size={16} strokeWidth={1.75} style={{ flex: 'none' }} />
                    Allergy: {order.allergyAlerts.map(asWords).join(', ')}
                  </div>
                )}
                <KitchenInstructions ticket={order} options={instructionOptions} />

                <CardBody style={{ padding: 0 }}>
                  {items.map((item) => {
                    const itemNext = nextOf(item.status);
                    const isOut = item.productId && soldOut.ids.has(item.productId);
                    return (
                      <div key={item.id} style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '12px 20px', borderBottom: '1px solid var(--line)', opacity: item.status === 'SERVED' || item.status === 'CANCELLED' ? 0.6 : 1 }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                            <span className="i-num" style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.3, color: 'var(--text)', flex: 'none' }}>{item.quantity}×</span>
                            <span style={{ font: '500 16px/1.3 var(--font)', color: 'var(--text)', textDecoration: item.status === 'SERVED' ? 'line-through' : 'none', overflowWrap: 'anywhere' }}>{item.name}</span>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                            {(item.station || order.station) && <Tag>{asWords(item.station || order.station)}</Tag>}
                            {item.status !== order.status && <Tag tone={STATUS_TONE[item.status] || 'neutral'}>{STATUS_WORD[item.status] || item.status}</Tag>}
                            {(item.modifiers || []).map((mod) => <Tag key={mod} tone="hold">{asWords(mod)}</Tag>)}
                            {isOut && <Tag tone="stop">Sold out</Tag>}
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end', flex: 'none' }}>
                          {manage && !paused && open && itemNext && (
                            <Button size="sm" busy={steppingId === item.id} onClick={() => itemStep.mutate({ ...reviewedTicket(order, businessId), how: 'item', itemId: item.id, status: itemNext })}>
                              {ITEM_STEP[item.status]}
                            </Button>
                          )}
                          {sellOut && item.productId && (
                            <Button size="sm" variant="ghost" busy={soldOut.isChanging(item.productId)}
                              title={isOut ? 'Put this dish back on the menu' : 'Sell this dish out'}
                              aria-label={isOut ? `Back on: put ${item.name} back on the menu` : `Mark sold out: ${item.name}`}
                              onClick={() => soldOut.change(item.productId, item.name || 'The dish', !isOut)}>
                              {isOut ? 'Back on' : 'Mark sold out'}
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </CardBody>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '12px 20px', flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0 }}>
                    {manage && !paused && chefs.length > 0 && (order.status === 'NEW' || order.status === 'PREPARING') ? (
                      <Select
                        aria-label={`Chef for ticket ${order.ticketNumber}`}
                        value={order.employeeId || ''}
                        style={{ maxWidth: 180 }}
                        disabled={running(assign)?.orderId === order.id}
                        onChange={(e) => { if (e.target.value) assign.mutate({ ...reviewedTicket(order, businessId), how: 'assign', employeeId: e.target.value }); }}
                      >
                        <option value="">Assign a chef</option>
                        {chefs.map((chef) => <option key={chef.id} value={chef.id}>{chef.user?.displayName || chef.user?.username || chef.title || chef.id}</option>)}
                      </Select>
                    ) : order.employeeId ? (
                      <Tag>Chef: {waitingOn || 'assigned'}</Tag>
                    ) : null}
                  </div>
                  {manage && !paused && step && (
                    <Button size="lg" busy={movingId === order.id} onClick={() => move(order)}>
                      {step}
                    </Button>
                  )}
                </div>

                {/* How many of the ticket's items are ready: a data fill, in the business's colour. */}
                {items.length > 0 && open && (
                  <div aria-hidden style={{ height: 4, background: 'var(--surface-sunk)' }}>
                    <div style={{ width: `${(done / items.length) * 100}%`, height: '100%', background: 'var(--accent)', transition: 'width .25s ease' }} />
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {tab === 'served' && !history.isLoading && !history.isError && (ticketsFrom(history.data).length >= servedLimit) && servedLimit < HANDED_OVER_MAX && (
        <div style={{ marginTop: 14 }}>
          <Button size="sm" onClick={() => setServedLimit(moreHandedOver(servedLimit))} data-testid="served-more">Show more</Button>
        </div>
      )}
      </>
      )}

      {/* The figures come after the tickets, so the work is what the kitchen reaches first. */}
      <div className="i-stat-row" style={{ marginTop: 20 }}>
        <StatCard
          label="Cooking now" icon={ChefHat}
          value={counts ? counts.newCount + counts.preparingCount : null}
          hint={counts ? `${counts.readyCount} ready to serve` : undefined}
          loading={stats.isLoading} failed={stats.isError}
        />
        <StatCard
          label="Longest wait" icon={Clock}
          value={summary.longestWait == null ? '—' : `${summary.longestWait} min`}
          hint={summary.longestWait == null ? 'Nothing is cooking' : 'Oldest ticket still cooking'}
          tone={summary.longestWait != null && summary.longestWait >= 20 ? 'hold' : 'neutral'}
          loading={cooking.isLoading} failed={cooking.isError}
        />
        <StatCard
          label="Rush tickets" icon={Flame}
          value={cooking.data ? summary.rushCount : '—'}
          tone={summary.rushCount > 0 ? 'stop' : 'neutral'}
          hint="Among the tickets cooking"
          loading={cooking.isLoading} failed={cooking.isError}
        />
        <StatCard
          label="Average prep time" icon={Clock}
          value={summary.avgTicketTime == null ? '—' : `${summary.avgTicketTime} min`}
          hint={summary.avgTicketTime == null ? 'No ticket has been finished yet' : 'From sent to ready, every ticket'}
          loading={stats.isLoading} failed={stats.isError}
        />
      </div>

      {Object.keys(summary.queueCount).length > 0 && !cooking.isError && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 12 }} aria-label="Tickets cooking at each station">
          <span className="i-caption" style={{ marginRight: 4 }}>At each station</span>
          {Object.entries(summary.queueCount).map(([name, count]) => (<Tag key={name}>{asWords(name)}: <span className="i-num">{count}</span></Tag>))}
        </div>
      )}
    </div>
  );
}
