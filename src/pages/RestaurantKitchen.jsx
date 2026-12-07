/**
 * Kitchen: the tickets the floor has sent, in the order the kitchen should cook
 * them, live. Confirm what waiters have not yet let through, release what was
 * held during a rush, start a ticket, mark it ready, hand it out at the pass;
 * bump one item or the whole ticket; give it to a chef; mark a dish out.
 *
 * Read as the server sends it (routes/businessOSRoutes.js, restaurant/kds*):
 *   - the board is { board: { allOrders, byStation, counts, stations, ... } }: with no status
 *     asked for, every live ticket (PENDING, HELD, NEW, PREPARING, READY); or ONE status;
 *   - a ticket in the kitchen only moves forward: NEW, PREPARING, READY, then SERVED at the pass;
 *     PENDING and HELD tickets are confirmed / released first (the server refuses to bump them);
 *   - the kitchen hold and the routing come from GET /restaurant/kitchen/settings;
 *   - a chef is a CHEF or MANAGER, listed by GET /employees (employees.view);
 *   - "Out" on a line is POST /restaurant/kds/:id/items/:itemId/out: the line is cancelled and the
 *     dish sold out at once. "Back on" is POST /restaurant/toggle-86 { is86ed: false } (restaurant.menu.manage).
 *
 * Live: the page joins the kitchen room on the socket (useKitchenRoom) and puts
 * each ticket the server sends straight on the board. While the room is not
 * joined (no socket, a reconnect, a refused join) it asks every 15 s instead.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ChefHat, Clock, AlertTriangle, Volume2, VolumeX, Maximize2, Minimize2, RefreshCw, Search, Ban, Flame, PauseCircle, Radio, WifiOff,
} from 'lucide-react';
import { restaurantOpsApi as restaurantApi, employeeApi } from '@/lib/marketplaceApi';
import { Button, Card, CardHead, CardBody, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Switch, Tabs, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import {
  boardPollInterval, boardStations, eventInScope, filterByStation, groupByColumn, kitchenSummary, stillHeld,
  ticketsFrom, visibleColumns, withHoldEvent, withTicket, withTickets,
} from '@/lib/kitchenBoard';
import { failureText, useRight } from '@/lib/restaurantModel';
import { useKitchenRoom } from '@/hooks/useKitchenRoom';

const FLOW = ['NEW', 'PREPARING', 'READY', 'SERVED'];
const STATUS_TONE = { PENDING: 'hold', HELD: 'cool', NEW: 'cool', PREPARING: 'hold', READY: 'go', SERVED: 'neutral', CANCELLED: 'stop' };
const STATUS_WORD = {
  PENDING: 'Waiting for a waiter', HELD: 'Held', NEW: 'New', PREPARING: 'Cooking', READY: 'Ready', SERVED: 'Served', CANCELLED: 'Cancelled',
};
const BOARD_KEY = ['kitchenOrders', 'cooking'];
const SETTINGS_KEY = ['kitchenSettings', null];
/** The server's capitals (GRILL, PEANUT, NO PEPPER) as words; anything with lower case is left as it was written. */
const asWords = (s) => (typeof s === 'string' && s && !/[a-z]/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : s);
/** A station chip: a pill, the chosen one on the business's soft tint. Tall enough for a finger. */
const chip = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-md)', padding: '0 16px', flex: 'none',
  borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap', font: '500 14px/1 var(--font)',
  border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});
/** What the next step on a ticket (or an item) in the kitchen is called for the person pressing it. */
const TICKET_STEP = { NEW: 'Start cooking', PREPARING: 'Mark ready' };
const ITEM_STEP = { NEW: 'Start', PREPARING: 'Ready', READY: 'Served' };
const nextOf = (status) => (FLOW.includes(status) && status !== 'SERVED' ? FLOW[FLOW.indexOf(status) + 1] : null);
const IN_KITCHEN = new Set(['NEW', 'PREPARING', 'READY']);
const LIVE = new Set(['PENDING', 'HELD', 'NEW', 'PREPARING', 'READY']);
const clock = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && Number.isFinite(d.getTime()) ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
};

const stationsOf = (ticket) => [...new Set((ticket.items || []).map((i) => i.station || ticket.station || 'HOT'))];

// A short tone for an alert; Web Audio is optional.
const playAlertSound = (type = 'new-order') => {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const beep = (freq, wave, length, gain = 0.1, delay = 0) => setTimeout(() => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      amp.gain.setValueAtTime(gain, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + length);
    }, delay);
    if (type === 'rush') { beep(880, 'sawtooth', 0.15, 0.15); beep(880, 'sawtooth', 0.15, 0.15, 200); }
    else if (type === 'warning') beep(440, 'triangle', 0.4);
    else if (type === 'ready') { beep(784, 'sine', 0.15); beep(1046.5, 'sine', 0.2, 0.1, 160); }
    else beep(587.33, 'sine', 0.25);
  } catch (err) {
    console.warn('Could not play the alert sound:', err);
  }
};

/**
 * How long a ticket has been in the kitchen. A ticket still being cooked (or
 * waiting to be served) runs against its target when the server has one; a
 * finished one shows how long it took.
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
  const seconds = end ? Math.max(0, Math.floor((new Date(end) - new Date(ticket.sentAt)) / 1000)) : 0;
  const mins = Math.floor(seconds / 60);
  const target = ticket.prepTimeMinutes || null;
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

  const colour = late ? 'var(--stop)' : warning ? 'var(--hold)' : finished ? 'var(--text-3)' : 'var(--go)';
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

/** One ticket, with the actions its status allows this person. */
function KitchenTicket({ order, ctx }) {
  const {
    can, chefs, chefName, soldOutIds, onThreshold, picked, onPick, act,
  } = ctx;
  const inKitchen = IN_KITCHEN.has(order.status);
  const live = LIVE.has(order.status);
  const items = order.items || [];
  const done = items.filter((i) => i.status === 'READY' || i.status === 'SERVED').length;
  const step = TICKET_STEP[order.status];
  const waitingOn = chefName(order.employeeId);
  const busy = (what) => act.busy === `${what}:${order.id}`;
  return (
    <Card data-testid={`ticket-${order.ticketNumber}`} style={{ overflow: 'hidden' }}>
      <CardHead style={{ alignItems: 'flex-start', padding: '16px 20px' }}>
        <div style={{ minWidth: 0, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          {order.status === 'HELD' && can.manage && (
            <input
              type="checkbox" checked={picked.has(order.id)} onChange={() => onPick(order.id)}
              aria-label={`Pick ticket ${order.ticketNumber} to release`}
              style={{ width: 22, height: 22, marginTop: 2, flex: 'none', accentColor: 'var(--accent)' }}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="i-num" style={{ fontSize: 18, fontWeight: 600, lineHeight: 1.2, color: 'var(--text-2)' }}>#{order.ticketNumber}</span>
              <span style={{ font: '600 18px/1.2 var(--font)', letterSpacing: '-0.01em', color: 'var(--text)' }}>{order.tableNumber || order.dineInTab?.table?.label || 'Bar / counter'}</span>
              {order.isRush && <Tag tone="stop">Rush</Tag>}
            </div>
            <div className="i-small" style={{ marginTop: 4, fontWeight: 400 }}>
              {order.serverName ? `Server: ${order.serverName}` : 'No server named'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, flex: 'none' }}>
          <Tag tone={STATUS_TONE[order.status] || 'neutral'}>{STATUS_WORD[order.status] || order.status}</Tag>
          <TicketTimer ticket={order} onThreshold={onThreshold} />
        </div>
      </CardHead>

      {order.allergyAlerts?.length > 0 && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 20px', background: 'var(--stop-bg)', borderBottom: '1px solid var(--stop-edge)', color: 'var(--stop)', font: '600 14px/1.35 var(--font)' }}>
          <AlertTriangle size={16} strokeWidth={1.75} style={{ flex: 'none' }} />
          Allergy: {order.allergyAlerts.map(asWords).join(', ')}
        </div>
      )}
      {order.specialInstructions && (
        <div style={{ padding: '10px 20px', background: 'var(--surface-sunk)', borderBottom: '1px solid var(--line)', font: 'italic 400 14px/1.45 var(--font)', color: 'var(--text-2)' }}>
          “{order.specialInstructions}”
        </div>
      )}

      <CardBody style={{ padding: 0 }}>
        {items.map((item) => {
          const itemNext = nextOf(item.status);
          const isOut = item.productId && soldOutIds.has(item.productId);
          const gone = item.status === 'SERVED' || item.status === 'CANCELLED';
          return (
            <div key={item.id} style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '12px 20px', borderBottom: '1px solid var(--line)', opacity: gone ? 0.6 : 1 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                  <span className="i-num" style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.3, color: 'var(--text)', flex: 'none' }}>{item.quantity}×</span>
                  <span style={{ font: '500 16px/1.3 var(--font)', color: 'var(--text)', textDecoration: gone ? 'line-through' : 'none', overflowWrap: 'anywhere' }}>{item.name}</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                  {(item.station || order.station) && <Tag>{asWords(item.station || order.station)}</Tag>}
                  {item.status !== order.status && <Tag tone={STATUS_TONE[item.status] || 'neutral'}>{item.status === 'CANCELLED' ? 'Out' : (STATUS_WORD[item.status] || item.status)}</Tag>}
                  {(item.modifiers || []).map((mod) => <Tag key={mod} tone="hold">{asWords(mod)}</Tag>)}
                  {isOut && <Tag tone="stop">Sold out</Tag>}
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end', flex: 'none' }}>
                {can.manage && inKitchen && itemNext && (
                  <Button size="sm" busy={act.itemBusy === item.id} onClick={() => act.itemStep(order.id, item.id, itemNext)}>
                    {ITEM_STEP[item.status]}
                  </Button>
                )}
                {can.out && live && !gone && (
                  <Button size="sm" variant="ghost" title="Take this dish off the ticket and mark it sold out" onClick={() => act.askOut(order, item)}>
                    Out
                  </Button>
                )}
                {can.sellOut && isOut && (
                  <Button size="sm" variant="ghost" busy={act.backOnBusy === item.productId}
                    title="Put this dish back on the menu" onClick={() => act.backOn(item.productId)}>
                    Back on
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </CardBody>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '12px 20px', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          {can.manage && chefs.length > 0 && (order.status === 'NEW' || order.status === 'PREPARING') ? (
            <Select
              aria-label={`Chef for ticket ${order.ticketNumber}`}
              value={order.employeeId || ''}
              style={{ maxWidth: 180 }}
              onChange={(e) => { if (e.target.value) act.assign(order.id, e.target.value); }}
            >
              <option value="">Assign a chef</option>
              {chefs.map((chef) => <option key={chef.id} value={chef.id}>{chef.user?.username || chef.title || chef.id}</option>)}
            </Select>
          ) : order.employeeId ? (
            <Tag>Chef: {waitingOn || 'assigned'}</Tag>
          ) : null}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {can.floor && (order.status === 'PENDING' || order.status === 'HELD') && (
            <Button variant="ghost" busy={busy('decline')} onClick={() => act.decline(order)}>Decline</Button>
          )}
          {can.floor && order.status === 'PENDING' && (
            <Button variant="primary" size="lg" busy={busy('confirm')} onClick={() => act.confirm(order)}>Confirm</Button>
          )}
          {can.manage && step && (
            <Button size="lg" busy={busy('bump')} onClick={() => act.bump(order)}>{step}</Button>
          )}
          {can.floor && order.status === 'READY' && (
            <Button variant="primary" size="lg" busy={busy('served')} onClick={() => act.served(order)}>Served</Button>
          )}
        </div>
      </div>

      {/* How many of the ticket's items are ready: a data fill, in the business's colour. */}
      {items.length > 0 && inKitchen && (
        <div aria-hidden style={{ height: 4, background: 'var(--surface-sunk)' }}>
          <div style={{ width: `${(done / items.length) * 100}%`, height: '100%', background: 'var(--accent)', transition: 'width .25s ease' }} />
        </div>
      )}
    </Card>
  );
}

/** The kitchen hold: on or off, who set it and when, how much is queued. */
function HoldBar({ query, canManage, busy, onToggle }) {
  if (query.isLoading) return <Skel h={64} style={{ borderRadius: 'var(--r5)', marginBottom: 16 }} />;
  const settings = query.data?.settings;
  if (query.isError || !settings) {
    return (
      <div className="i-banner" role="status" data-testid="kitchen-hold-unknown" style={{ marginBottom: 16 }}>
        <PauseCircle size={16} strokeWidth={1.75} />
        <div className="i-banner__body">Whether the kitchen is on hold could not be loaded just now. New tickets still show here.</div>
      </div>
    );
  }
  const hold = settings.hold || {};
  const on = Boolean(hold.holdActive);
  const who = hold.holdSetByName;
  const when = clock(hold.holdSetAt);
  const queued = settings.queuedCount ?? 0;
  return (
    <div
      data-testid="kitchen-hold"
      className={`i-banner${on ? ' i-banner--hold' : ''}`}
      style={{ marginBottom: 16, alignItems: 'center', flexWrap: 'wrap', gap: 12 }}
    >
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, font: '600 15px/1.2 var(--font)', color: 'var(--text)', cursor: canManage ? 'pointer' : 'default' }}>
        <Switch checked={on} disabled={!canManage || busy} onChange={onToggle} />
        Kitchen hold {on ? 'on' : 'off'}
      </label>
      <div className="i-banner__body" style={{ minWidth: 200 }}>
        {on
          ? `New tickets wait in the held column until the kitchen releases them. ${queued} ${queued === 1 ? 'ticket is' : 'tickets are'} queued.`
          : 'New tickets go straight to the cooks.'}
        {(who || when) && (
          <span className="i-small" style={{ display: 'block', marginTop: 2 }}>
            {on ? 'Turned on' : 'Last changed'}{who ? ` by ${who}` : ''}{when ? ` at ${when}` : ''}{hold.businessWide === false ? ', for this branch' : ''}.
          </span>
        )}
      </div>
      {!canManage && <span className="i-small">Only the kitchen manager can change this.</span>}
    </div>
  );
}

export default function RestaurantKitchen() {
  const queryClient = useQueryClient();
  const view = useRight('restaurant.kitchen.view');
  const manage = useRight('restaurant.kitchen.manage').can;
  const floor = useRight('restaurant.dinein.manage', 'restaurant.kitchen.manage').can;
  const out = useRight('restaurant.kitchen.manage', 'restaurant.menu.manage').can;
  const chefList = useRight('employees.view');
  const menuView = useRight('restaurant.menu.view');
  const sellOut = useRight('restaurant.menu.manage').can;

  const [tab, setTab] = useState('active');   // active | served | all
  const [station, setStation] = useState('ALL');
  const [search, setSearch] = useState('');
  const [kiosk, setKiosk] = useState(false);
  const [sound, setSound] = useState(true);
  const [picked, setPicked] = useState(() => new Set());
  const [outAsk, setOutAsk] = useState(null);       // { order, item }
  const [holdOffAsk, setHoldOffAsk] = useState(false);

  const soundRef = useRef(sound);
  soundRef.current = sound;

  // ── Live: the kitchen room on the socket ─────────────────────────────────
  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['kitchenOrders'] });
    queryClient.invalidateQueries({ queryKey: ['kdsStats'] });
    queryClient.invalidateQueries({ queryKey: ['kitchenSettings'] });
  }, [queryClient]);

  const onKitchenEvent = useCallback((event, payload) => {
    if (event === 'kds_new_order' || event === 'kds_order_updated' || event === 'kds_pass_ready') {
      if (!eventInScope(payload, null)) return;
      const order = payload?.order;
      if (!order?.id) { refresh(); return; }
      queryClient.setQueryData(BOARD_KEY, (old) => withTicket(old, order));
      if (!queryClient.getQueryData(BOARD_KEY)) queryClient.invalidateQueries({ queryKey: BOARD_KEY });
      queryClient.invalidateQueries({ queryKey: ['kitchenOrders', 'history'] });
      queryClient.invalidateQueries({ queryKey: ['kdsStats'] });
      if (event === 'kds_new_order' && LIVE.has(order.status)) {
        if (soundRef.current) playAlertSound(order.isRush ? 'rush' : 'new-order');
        toast.neutral(`New ticket #${order.ticketNumber ?? ''}${order.tableNumber ? ` for ${order.tableNumber}` : ''}`);
      }
      if (event === 'kds_pass_ready') {
        if (soundRef.current) playAlertSound('ready');
        toast.go(`Ticket #${order.ticketNumber ?? ''} is ready on the pass`);
      }
      return;
    }
    if (event === 'kds_hold_changed') {
      const next = withHoldEvent(queryClient.getQueryData(SETTINGS_KEY), payload, null);
      if (next) queryClient.setQueryData(SETTINGS_KEY, next);
      else queryClient.invalidateQueries({ queryKey: ['kitchenSettings'] });
      return;
    }
    if (event === 'kitchen_settings_changed') {
      queryClient.setQueryData(SETTINGS_KEY, (old) => (old?.settings && payload?.kitchenRouting
        ? { ...old, settings: { ...old.settings, kitchenRouting: payload.kitchenRouting } } : old));
      return;
    }
    if (event === 'menu_item_availability') queryClient.invalidateQueries({ queryKey: ['kitchen-86ed'] });
  }, [queryClient, refresh]);

  const { live } = useKitchenRoom({ enabled: view.ask, locationId: null, onEvent: onKitchenEvent });
  // Polling is the fallback: every 15 s while the room is not joined, a slow safety net while it is.
  const every = boardPollInterval({ connected: live, joined: live });

  // The live board: asked on every tab, because the figures above the board are about it whichever tab is open.
  const cooking = useQuery({
    queryKey: BOARD_KEY,
    queryFn: () => restaurantApi.kitchenOrders({}),
    refetchInterval: every,
    enabled: view.ask,
  });
  const history = useQuery({
    queryKey: ['kitchenOrders', 'history', tab],
    queryFn: () => restaurantApi.kitchenOrders({ status: tab === 'served' ? 'SERVED' : 'ALL' }),
    refetchInterval: every,
    enabled: view.ask && tab !== 'active',
  });
  const stats = useQuery({
    queryKey: ['kdsStats'],
    queryFn: () => restaurantApi.getKitchenStats(),
    refetchInterval: every,
    enabled: view.ask,
  });
  const settingsQuery = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => restaurantApi.getKitchenSettings({}),
    refetchInterval: every,
    enabled: view.ask,
    retry: false,
  });
  // Who can be given a ticket: only for someone who may hand tickets out and read the staff list.
  const staff = useQuery({
    queryKey: ['employees', 'kitchen'],
    queryFn: () => employeeApi.getEmployees(),
    enabled: manage && chefList.can,
  });
  const soldOut = useQuery({
    queryKey: ['kitchen-86ed'],
    queryFn: () => restaurantApi.get86edItems(),
    enabled: sellOut && menuView.can,
  });

  const chefs = useMemo(
    () => (staff.data?.employees || []).filter((e) => e.status === 'ACTIVE' && (e.role === 'CHEF' || e.role === 'MANAGER')),
    [staff.data],
  );
  const chefName = (id) => {
    const found = (staff.data?.employees || []).find((e) => e.id === id);
    return found ? (found.user?.username || found.title || 'Chef') : null;
  };
  const soldOutIds = useMemo(() => new Set((soldOut.data?.items || []).map((p) => p.id)), [soldOut.data]);

  const board = tab === 'active' ? cooking : history;
  const shown = ticketsFrom(board.data);
  const sorted = useMemo(
    () => (tab === 'active' ? shown : [...shown].sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1))),
    [shown, tab],
  );
  const liveTickets = ticketsFrom(cooking.data);
  const stations = useMemo(
    () => (tab === 'active' ? boardStations(cooking.data, liveTickets) : [...new Set(sorted.flatMap(stationsOf))].sort()),
    [tab, cooking.data, liveTickets, sorted],
  );
  const term = search.trim().toLowerCase();
  const visible = filterByStation(sorted, station).filter((order) => {
    if (!term) return true;
    return String(order.ticketNumber).includes(term)
      || (order.tableNumber || '').toLowerCase().includes(term)
      || (order.serverName || '').toLowerCase().includes(term)
      || (order.items || []).some((it) => (it.name || '').toLowerCase().includes(term));
  });
  const columns = groupByColumn(visible);
  const settings = settingsQuery.data?.settings;
  const shownColumns = visibleColumns(groupByColumn(liveTickets), {
    kitchenRouting: settings?.kitchenRouting, holdActive: settings?.hold?.holdActive,
  });

  const summary = kitchenSummary(stats.data, liveTickets);
  const counts = stats.data?.stats;
  const heldIds = liveTickets.filter((t) => t.status === 'HELD').map((t) => t.id);

  // A picked ticket that is no longer held (released, declined) drops out of the pick.
  useEffect(() => {
    setPicked((prev) => {
      const keep = stillHeld(prev, liveTickets);
      return keep.length === prev.size ? prev : new Set(keep);
    });
  }, [liveTickets]);

  const putOnBoard = (orders) => queryClient.setQueryData(BOARD_KEY, (old) => withTickets(old, orders.filter(Boolean)));
  const refused = (err, did) => {
    if (err?.statusCode === 409) {
      toast.neutral('Someone else has already dealt with this ticket.', { description: err.message });
      refresh();
      return;
    }
    toast.stop(err?.statusCode === 403 ? `You do not have the right to ${did}. ${err.message}` : `Could not ${did}: ${err?.message}`);
  };

  const [busyKey, setBusyKey] = useState(null);
  const ticketAction = useMutation({
    mutationFn: async ({ kind, order, reason }) => {
      if (kind === 'bump') return restaurantApi.bumpKitchenOrder(order.id);
      if (kind === 'confirm') return restaurantApi.confirmKitchenOrder(order.id);
      if (kind === 'decline') return restaurantApi.declineKitchenOrder(order.id, reason);
      if (kind === 'served') return restaurantApi.serveKitchenOrder(order.id);
      throw new Error(`Unknown action ${kind}`);
    },
    onMutate: ({ kind, order }) => setBusyKey(`${kind}:${order.id}`),
    onSettled: () => setBusyKey(null),
    onSuccess: (res, { kind, order }) => {
      if (res?.order) putOnBoard([res.order]);
      const n = order.ticketNumber;
      toast.go({ bump: 'Ticket moved on', confirm: `Ticket #${n} sent to the kitchen`, decline: `Ticket #${n} declined`, served: `Ticket #${n} served` }[kind]);
      refresh();
    },
    onError: (err, { kind }) => refused(err, { bump: 'move this ticket on', confirm: 'confirm this ticket', decline: 'decline this ticket', served: 'mark this ticket served' }[kind]),
  });
  const itemStep = useMutation({
    mutationFn: ({ orderId, itemId, status }) => restaurantApi.updateItemStatus(orderId, itemId, status),
    onSuccess: refresh,
    onError: (err) => refused(err, 'change this item'),
  });
  const assign = useMutation({
    mutationFn: ({ orderId, employeeId }) => restaurantApi.assignChef(orderId, employeeId),
    onSuccess: () => { toast.go('Chef assigned'); refresh(); },
    onError: (err) => refused(err, 'assign this chef'),
  });
  const backOn = useMutation({
    mutationFn: (productId) => restaurantApi.toggle86({ productId, is86ed: false }),
    onSuccess: () => { toast.go('Dish back on the menu'); queryClient.invalidateQueries({ queryKey: ['kitchen-86ed'] }); },
    onError: (err) => refused(err, 'change this dish'),
  });
  const markOut = useMutation({
    mutationFn: ({ order, item }) => restaurantApi.markItemOut(order.id, item.id),
    onSuccess: (res, { item }) => {
      if (res?.order) putOnBoard([res.order]);
      toast.go(`${res?.product?.name || item.name} is out and marked sold out`);
      setOutAsk(null);
      queryClient.invalidateQueries({ queryKey: ['kitchen-86ed'] });
      refresh();
    },
    onError: (err) => { setOutAsk(null); refused(err, 'mark this dish out'); },
  });
  const release = useMutation({
    mutationFn: (orderIds) => restaurantApi.releaseHeldOrders(orderIds ? { orderIds } : {}),
    onSuccess: (res) => {
      putOnBoard(res?.released || []);
      const n = res?.released?.length ?? 0;
      toast.go(n === 1 ? 'One ticket released to the kitchen' : `${n} tickets released to the kitchen`,
        res?.skipped ? { description: `${res.skipped} had already been released by someone else.` } : undefined);
      setPicked(new Set());
      refresh();
    },
    onError: (err) => refused(err, 'release the held tickets'),
  });
  const hold = useMutation({
    mutationFn: ({ on, releaseQueued }) => restaurantApi.setKitchenHold({ on, ...(on ? {} : { releaseQueued }) }),
    onSuccess: (res, { on, releaseQueued }) => {
      if (res?.settings) queryClient.setQueryData(SETTINGS_KEY, (old) => ({ ...(old || {}), success: true, settings: res.settings }));
      putOnBoard(res?.released || []);
      setHoldOffAsk(false);
      toast.go(on ? 'Kitchen on hold. New tickets will queue.' : releaseQueued === false ? 'Hold off. The queued tickets stay held.' : 'Hold off. Queued tickets went to the kitchen.');
      refresh();
    },
    onError: (err) => { setHoldOffAsk(false); refused(err, 'change the kitchen hold'); },
  });

  const onToggleHold = (next) => {
    if (next) { hold.mutate({ on: true }); return; }
    if ((settings?.queuedCount ?? 0) > 0 || heldIds.length > 0) setHoldOffAsk(true);
    else hold.mutate({ on: false, releaseQueued: true });
  };

  const onThreshold = useCallback((type) => { if (soundRef.current) playAlertSound(type === 'overtime' ? 'rush' : 'warning'); }, []);

  useEffect(() => { if (station !== 'ALL' && !stations.includes(station)) setStation('ALL'); }, [stations, station]);

  if (view.denied) {
    return (
      <div data-testid="kitchen">
        <PageHead title="Kitchen" lede="Tickets from the floor, in the order the kitchen should cook them." />
        <Empty icon={Ban} title="You do not have access to the kitchen"
          body="Seeing the kitchen board needs the right “restaurant.kitchen.view”. Ask the owner to give it to you." />
      </div>
    );
  }

  const ctx = {
    can: { manage, floor, out, sellOut },
    chefs, chefName, soldOutIds, onThreshold, picked,
    onPick: (id) => setPicked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; }),
    act: {
      busy: ticketAction.isPending ? busyKey : null,
      bump: (order) => ticketAction.mutate({ kind: 'bump', order }),
      confirm: (order) => ticketAction.mutate({ kind: 'confirm', order }),
      decline: (order) => ticketAction.mutate({ kind: 'decline', order }),
      served: (order) => ticketAction.mutate({ kind: 'served', order }),
      itemBusy: itemStep.isPending ? itemStep.variables?.itemId : null,
      itemStep: (orderId, itemId, status) => itemStep.mutate({ orderId, itemId, status }),
      assign: (orderId, employeeId) => assign.mutate({ orderId, employeeId }),
      askOut: (order, item) => setOutAsk({ order, item }),
      backOnBusy: backOn.isPending ? backOn.variables : null,
      backOn: (productId) => backOn.mutate(productId),
    },
  };

  const wrapper = kiosk
    ? { position: 'fixed', inset: 0, zIndex: 60, overflow: 'auto', padding: 20, background: 'var(--bg)' }
    : undefined;
  const boardFailure = board.isError ? failureText(board.error, 'the kitchen board') : null;
  const pickedHeld = stillHeld(picked, liveTickets);

  return (
    <div data-testid="kitchen" style={wrapper}>
      <PageHead
        title="Kitchen"
        lede="Tickets from the floor, in the order the kitchen should cook them."
        actions={(
          <>
            <span data-testid="kitchen-live" title={live ? 'New tickets appear the moment they are sent' : 'Not connected live: the board is checked every 15 seconds'}>
              <Tag tone={live ? 'go' : 'neutral'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {live ? <Radio size={14} strokeWidth={1.75} /> : <WifiOff size={14} strokeWidth={1.75} />}
                  {live ? 'Live' : 'Checking every 15 s'}
                </span>
              </Tag>
            </span>
            <Button variant="ghost" size="sm" iconOnly icon={sound ? Volume2 : VolumeX} aria-label={sound ? 'Mute alerts' : 'Unmute alerts'} title={sound ? 'Mute alerts' : 'Unmute alerts'} onClick={() => setSound(!sound)} />
            <Button variant="ghost" size="sm" iconOnly icon={kiosk ? Minimize2 : Maximize2} aria-label={kiosk ? 'Leave full screen' : 'Full screen'} title={kiosk ? 'Leave full screen' : 'Full screen'} onClick={() => setKiosk(!kiosk)} />
            <Button variant="default" size="sm" icon={RefreshCw} busy={board.isFetching} onClick={refresh}>Refresh</Button>
          </>
        )}
      >
        <Tabs
          value={tab}
          onValueChange={setTab}
          label="Which tickets"
          options={[
            { value: 'active', label: 'Board', count: cooking.data ? liveTickets.length : undefined },
            { value: 'served', label: 'Served' },
            { value: 'all', label: 'All tickets' },
          ]}
        />
      </PageHead>

      <HoldBar query={settingsQuery} canManage={manage} busy={hold.isPending} onToggle={onToggleHold} />

      <div className="i-stat-row" style={{ marginBottom: 16 }}>
        <StatCard
          label="Cooking now" icon={ChefHat}
          value={counts ? counts.newCount + counts.preparingCount : null}
          hint={counts ? `${counts.readyCount} ready to serve` : undefined}
          loading={stats.isLoading || view.pending} failed={stats.isError}
        />
        <StatCard
          label="Longest wait" icon={Clock}
          value={summary.longestWait == null ? '—' : `${summary.longestWait} min`}
          hint={summary.longestWait == null ? 'Nothing is waiting' : 'Oldest ticket still cooking'}
          tone={summary.longestWait != null && summary.longestWait >= 20 ? 'hold' : 'neutral'}
          loading={cooking.isLoading || view.pending} failed={cooking.isError}
        />
        <StatCard
          label="Rush tickets" icon={Flame}
          value={cooking.data?.board?.rushCount ?? 0}
          tone={(cooking.data?.board?.rushCount ?? 0) > 0 ? 'stop' : 'neutral'}
          hint="Among the tickets on the board"
          loading={cooking.isLoading || view.pending} failed={cooking.isError}
        />
        <StatCard
          label="Average prep time" icon={Clock}
          value={summary.avgTicketTime == null ? '—' : `${summary.avgTicketTime} min`}
          hint={summary.avgTicketTime == null ? 'No ticket has been finished yet' : 'From sent to ready, every ticket'}
          loading={stats.isLoading || view.pending} failed={stats.isError}
        />
      </div>

      {Object.keys(summary.queueCount).length > 0 && !cooking.isError && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 12 }} aria-label="Tickets cooking at each station">
          <span className="i-caption" style={{ marginRight: 4 }}>At each station</span>
          {Object.entries(summary.queueCount).map(([name, count]) => (<Tag key={name}>{asWords(name)}: <span className="i-num">{count}</span></Tag>))}
        </div>
      )}

      <div className="i-toolbar" style={{ alignItems: 'center', marginBottom: 16 }}>
        <div style={{ flex: '1 1 240px', maxWidth: 360 }}>
          <Input icon={Search} placeholder="Ticket, table, server or dish" aria-label="Search tickets" value={search} onChange={(e) => setSearch(e.target.value)} />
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

      {view.pending || board.isLoading ? (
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
      ) : tab === 'active' ? (
        <div
          data-testid="kitchen-columns"
          style={{ display: 'grid', gridAutoFlow: 'column', gridAutoColumns: 'minmax(300px, 1fr)', gap: 14, alignItems: 'start', overflowX: 'auto', paddingBottom: 8 }}
        >
          {shownColumns.map((column) => {
            const list = columns[column.status] || [];
            return (
              <section key={column.status} aria-label={column.title} data-testid={`column-${column.status}`} style={{ display: 'grid', gap: 12, alignContent: 'start', minWidth: 0 }}>
                <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', minHeight: 'var(--h-md)' }}>
                  <h2 className="i-h3" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {column.title} <span className="i-num" style={{ color: 'var(--text-3)' }}>{list.length}</span>
                  </h2>
                  {column.status === 'HELD' && manage && heldIds.length > 0 && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Button size="sm" disabled={pickedHeld.length === 0} busy={release.isPending && Array.isArray(release.variables)}
                        onClick={() => release.mutate(pickedHeld)}>
                        Release selected{pickedHeld.length ? ` (${pickedHeld.length})` : ''}
                      </Button>
                      <Button size="sm" variant="primary" busy={release.isPending && !release.variables} onClick={() => release.mutate(null)}>Release all</Button>
                    </div>
                  )}
                </header>
                {list.length === 0
                  ? <div className="i-muted" style={{ padding: '12px 4px' }}>{column.empty}</div>
                  : list.map((order) => <KitchenTicket key={order.id} order={order} ctx={ctx} />)}
              </section>
            );
          })}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14, alignItems: 'start' }}>
          {visible.map((order) => <KitchenTicket key={order.id} order={order} ctx={ctx} />)}
        </div>
      )}

      <Dialog open={Boolean(outAsk)} onClose={markOut.isPending ? undefined : () => setOutAsk(null)} title="Mark this dish out?" width={440}>
        {outAsk && (
          <div style={{ display: 'grid', gap: 16 }} data-testid="out-dialog">
            <p className="i-text">
              <strong className="i-strong">{outAsk.item.name}</strong> will be marked sold out on the menu straight away, so no one can order it.
              It comes off ticket #{outAsk.order.ticketNumber}, and off the guest's bill if it has not been cooked yet.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setOutAsk(null)} disabled={markOut.isPending}>Keep it</Button>
              <Button variant="danger" busy={markOut.isPending} onClick={() => markOut.mutate(outAsk)}>Mark out and sold out</Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog open={holdOffAsk} onClose={hold.isPending ? undefined : () => setHoldOffAsk(false)} title="Turn the kitchen hold off?" width={460}>
        <div style={{ display: 'grid', gap: 16 }} data-testid="hold-off-dialog">
          <p className="i-text">
            {(() => { const n = settings?.queuedCount ?? heldIds.length; return `${n} ${n === 1 ? 'ticket is' : 'tickets are'} queued.`; })()}{' '}
            Send them to the cooks now, or keep them held and release them yourself? New tickets go straight to the kitchen either way.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" onClick={() => setHoldOffAsk(false)} disabled={hold.isPending}>Cancel</Button>
            <Button busy={hold.isPending && hold.variables?.releaseQueued === false} onClick={() => hold.mutate({ on: false, releaseQueued: false })}>Keep them held</Button>
            <Button variant="primary" busy={hold.isPending && hold.variables?.releaseQueued === true} onClick={() => hold.mutate({ on: false, releaseQueued: true })}>Release them</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
