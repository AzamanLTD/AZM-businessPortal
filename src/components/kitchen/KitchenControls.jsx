/**
 * What rules the kitchen: is it taking tickets, and does a guest's own order
 * go straight in or wait for a waiter's yes.
 *
 *   GET  /api/business-os/restaurant/kitchen/settings   { settings: { kitchenRouting, hold, queuedCount, pendingCount } }
 *   POST /api/business-os/restaurant/kitchen/hold       { on, releaseQueued }   restaurant.kitchen.manage
 *   PUT  /api/business-os/restaurant/kitchen/settings   { kitchenRouting }      settings.manage
 *
 * A new ticket queues while the kitchen is on hold; letting it go again sends
 * the queue in. Only the server's answer changes what is shown.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Button, Segmented, StateMark } from '@/components/instrument';
import { Pause, Play } from '@/components/icons';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { qk } from '@/lib/queryKeys';
import { toast } from '@/lib/toast';

const ROUTES = [{ value: 'CONFIRM', label: 'Wait for a waiter' }, { value: 'AUTO', label: 'Straight to the kitchen' }];
const tickets = (n) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

export default function KitchenControls({ businessId, ask, canHold, canRoute, onChanged }) {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: qk.kitchen.settings(businessId),
    queryFn: () => restaurantOpsApi.kitchenSettings(businessId),
    refetchInterval: 15000,
    enabled: ask,
  });
  const done = (at) => { queryClient.invalidateQueries({ queryKey: qk.kitchen.settings(at) }); onChanged(at); };
  const hold = useMutation({
    mutationFn: ({ at, on }) => restaurantOpsApi.holdKitchen(on, at),
    onSuccess: (_data, { at, on }) => { toast.go(on ? 'The kitchen is on hold: new tickets wait' : 'The kitchen is open again'); done(at); },
    onError: (err) => toast.stop(`The kitchen was not changed: ${err.message}`),
  });
  const route = useMutation({
    mutationFn: ({ at, to }) => restaurantOpsApi.setKitchenRouting(to, at),
    onSuccess: (_data, { at }) => { toast.go('Saved'); done(at); },
    onError: (err) => toast.stop(`Not saved: ${err.message}`),
  });

  const now = settings.data?.settings;
  if (!now?.hold) return null;
  const onHold = now.hold.holdActive === true;
  const queued = Number(now.queuedCount) || 0;
  if (!onHold && !canHold && !canRoute) return null;

  return (
    <div className="kc" data-testid="kitchen-controls" data-hold={onHold || undefined}>
      <div className="kc__state">
        {onHold ? <StateMark of="paused" /> : null}
        <span>
          <strong>{onHold ? 'The kitchen is on hold' : 'The kitchen takes tickets'}</strong>
          {onHold ? <small>{queued ? `${tickets(queued)} waiting` : 'New tickets will wait here'}{now.hold.holdSetByName ? `, held by ${now.hold.holdSetByName}` : ''}</small> : null}
        </span>
        {canHold ? (
          <Button size="sm" icon={onHold ? Play : Pause} variant={onHold ? 'primary' : undefined} busy={hold.isPending} onClick={() => hold.mutate({ at: businessId, on: !onHold })}>
            {onHold ? (queued ? `Let ${queued} in` : 'Open the kitchen') : 'Hold'}
          </Button>
        ) : null}
      </div>
      {canRoute ? (
        <div className="kc__route">
          <span>What guests order themselves</span>
          <Segmented label="What guests order themselves" value={now.kitchenRouting} options={ROUTES} onValueChange={(to) => { if (to !== now.kitchenRouting && !route.isPending) route.mutate({ at: businessId, to }); }} />
        </div>
      ) : null}
    </div>
  );
}
