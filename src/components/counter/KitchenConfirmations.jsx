/**
 * Dishes waiting for a waiter: when the restaurant has waiters confirm first
 * (kitchen routing CONFIRM), a dish added to a tab, by a guest in the app or
 * by staff, becomes a PENDING ticket that the kitchen does not see until
 * someone here confirms it (or declines it, which takes it off the bill).
 *
 *   GET  /restaurant/kds?status=PENDING             the waiting tickets
 *   POST /restaurant/kds/:id/confirm                PENDING -> NEW (or HELD while the kitchen is on hold)
 *   POST /restaurant/kds/:id/decline                PENDING -> CANCELLED, the line comes off the bill
 *   POST /restaurant/kds/confirm-tab { dineInTabId } every waiting ticket on one tab
 *
 * Live through the kitchen room, like the kitchen screen; every 15 s when not.
 * With nothing waiting it draws nothing.
 */
import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, X } from 'lucide-react';

import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { Button, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { refusalMessage } from '@/lib/refusal';
import { boardPollInterval, pendingByTab, ticketsFrom, withTicket, withTickets } from '@/lib/kitchenBoard';
import { minutesBetween } from '@/lib/restaurantModel';
import { useKitchenRoom } from '@/hooks/useKitchenRoom';

const KEY = ['kitchenOrders', 'pending'];
const KEEP = ['PENDING'];

export default function KitchenConfirmations({ enabled, selectedTabId, onChanged }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(null);   // 'confirm:<id>' | 'decline:<id>' | 'tab:<tabId>'

  const onEvent = useCallback((event, payload) => {
    if (event !== 'kds_new_order' && event !== 'kds_order_updated') return;
    const order = payload?.order;
    if (!order?.id) { queryClient.invalidateQueries({ queryKey: KEY }); return; }
    queryClient.setQueryData(KEY, (old) => withTicket(old, order, KEEP));
    if (!queryClient.getQueryData(KEY)) queryClient.invalidateQueries({ queryKey: KEY });
    // A ticket confirmed or declined elsewhere changes what the tab shows.
    if (order.dineInTab?.id) queryClient.invalidateQueries({ queryKey: ['dineInTab', order.dineInTab.id] });
  }, [queryClient]);

  const { live } = useKitchenRoom({ enabled, onEvent });
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => restaurantOpsApi.kitchenOrders({ status: 'PENDING' }),
    enabled,
    refetchInterval: boardPollInterval({ connected: live, joined: live }),
    retry: false,
  });
  const groups = useMemo(() => pendingByTab(ticketsFrom(query.data)), [query.data]);

  const done = (orders) => {
    queryClient.setQueryData(KEY, (old) => withTickets(old, orders, KEEP));
    queryClient.invalidateQueries({ queryKey: KEY });
    onChanged?.();
  };
  const failed = (error, what) => {
    if (error?.statusCode === 409) {
      toast.neutral('Someone else has already dealt with this.', { description: error.message });
      queryClient.invalidateQueries({ queryKey: KEY });
      return;
    }
    toast.stop(`Could not ${what}: ${refusalMessage(error, 'the server did not take it.')}`);
  };

  const act = useMutation({
    mutationFn: ({ kind, id }) => (kind === 'tab'
      ? restaurantOpsApi.confirmKitchenTab(id)
      : kind === 'confirm' ? restaurantOpsApi.confirmKitchenOrder(id) : restaurantOpsApi.declineKitchenOrder(id)),
    onMutate: ({ kind, id }) => setBusy(`${kind}:${id}`),
    onSettled: () => setBusy(null),
    onSuccess: (res, { kind }) => {
      if (kind === 'tab') {
        const n = res?.confirmed?.length ?? 0;
        toast.go(n === 1 ? 'One ticket sent to the kitchen' : `${n} tickets sent to the kitchen`);
        done(res?.confirmed || []);
      } else {
        toast.go(kind === 'confirm' ? 'Sent to the kitchen' : 'Declined, and taken off the bill');
        done(res?.order ? [res.order] : []);
      }
    },
    onError: (error, { kind }) => failed(error, kind === 'decline' ? 'decline it' : 'send it to the kitchen'),
  });

  if (!enabled || groups.length === 0) return null;
  const total = groups.reduce((n, g) => n + g.tickets.length, 0);

  return (
    <section aria-label="Waiting for you to confirm" data-testid="kitchen-confirmations" className="i-card" style={{ padding: 14, display: 'grid', gap: 12, maxHeight: '42vh', overflowY: 'auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <BellRing size={18} strokeWidth={1.75} style={{ color: 'var(--hold)' }} aria-hidden />
        <h2 className="i-h3">Waiting for you to confirm</h2>
        <Tag tone="hold"><span className="i-num">{total}</span></Tag>
        <span className="i-small" style={{ marginLeft: 'auto' }}>The kitchen sees these only once someone confirms them.</span>
      </header>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
        {groups.map((group) => (
          <div
            key={group.tabId || group.tickets[0].id}
            data-testid={`pending-tab-${group.tabId || 'none'}`}
            style={{
              border: `1px solid ${group.tabId && group.tabId === selectedTabId ? 'var(--accent-edge)' : 'var(--line)'}`,
              borderRadius: 'var(--r4, 14px)', padding: 12, display: 'grid', gap: 10, background: 'var(--surface)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong className="i-strong" style={{ overflowWrap: 'anywhere' }}>{group.place}</strong>
              {group.tabId && (
                <Button size="sm" variant="primary" icon={Check} busy={busy === `tab:${group.tabId}`}
                  onClick={() => act.mutate({ kind: 'tab', id: group.tabId })}>
                  Confirm all for this tab
                </Button>
              )}
            </div>
            {group.tickets.map((ticket) => {
              const waited = minutesBetween(ticket.sentAt);
              const who = ticket.dineInTab?.customer?.username;
              return (
                <div key={ticket.id} data-testid={`pending-ticket-${ticket.id}`} style={{ display: 'grid', gap: 6, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
                  <div className="i-small" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <span className="i-num">#{ticket.ticketNumber}</span>
                    {ticket.serverName ? <span>from {ticket.serverName}</span> : who ? <span>ordered by {who} in the app</span> : null}
                    {waited != null && <span>{waited === 0 ? 'just now' : `${waited} min ago`}</span>}
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 2 }}>
                    {(ticket.items || []).map((item) => (
                      <li key={item.id} className="i-text" style={{ color: 'var(--text)' }}>
                        <span className="i-num" style={{ color: 'var(--text-3)' }}>{item.quantity}×</span> {item.name}
                        {(item.modifiers || []).length > 0 && <span className="i-small"> ({item.modifiers.join(', ')})</span>}
                      </li>
                    ))}
                  </ul>
                  {ticket.specialInstructions && <div className="i-small" style={{ fontStyle: 'italic' }}>“{ticket.specialInstructions}”</div>}
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <Button size="sm" variant="ghost" icon={X} busy={busy === `decline:${ticket.id}`}
                      onClick={() => act.mutate({ kind: 'decline', id: ticket.id })}>
                      Decline
                    </Button>
                    <Button size="sm" icon={Check} busy={busy === `confirm:${ticket.id}`}
                      onClick={() => act.mutate({ kind: 'confirm', id: ticket.id })}>
                      Confirm
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
