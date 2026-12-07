/**
 * Kitchen routing: where a dish added to a dine-in tab goes.
 *
 *   AUTO     straight to the kitchen
 *   CONFIRM  a waiter confirms it first (the default: nothing reaches the
 *            kitchen without staff)
 *
 * GET /api/business-os/restaurant/kitchen/settings  { success, settings: { kitchenRouting, hold, queuedCount, pendingCount, stations } }
 * PUT /api/business-os/restaurant/kitchen/settings  { kitchenRouting }  (settings.manage) -> { success, settings }
 *
 * It applies to dishes added from now on, by guests in the app and by staff
 * alike. Tickets already waiting for a waiter stay waiting until confirmed.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChefHat, UserCheck } from 'lucide-react';

import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { useAuth } from '@/lib/AuthContext';
import { toast } from '@/lib/toast';
import { failureText, useRight } from '@/lib/restaurantModel';
import { Card, CardBody, CardHead, Failed, PageHead, Skel } from '@/components/instrument';

const CHOICES = [
  { value: 'AUTO', label: 'Straight to the kitchen', icon: ChefHat,
    body: 'A dish added to a tab, by a guest in the app or by your staff, shows on the kitchen screen at once.' },
  { value: 'CONFIRM', label: 'Waiter confirms first', icon: UserCheck,
    body: 'A dish waits at the counter until a waiter confirms it. Nothing reaches the kitchen without your staff.' },
];

export default function KitchenRouting() {
  const qc = useQueryClient();
  const { isAdminView } = useAuth() || {};
  const settingsRight = useRight('settings.manage');
  const canEdit = settingsRight.can && !isAdminView;

  const query = useQuery({
    queryKey: ['kitchenSettings', null],
    queryFn: () => restaurantOpsApi.getKitchenSettings({}),
    enabled: !isAdminView && !settingsRight.pending,
    retry: false,
  });
  const routing = query.data?.settings?.kitchenRouting;

  const save = useMutation({
    mutationFn: (kitchenRouting) => restaurantOpsApi.updateKitchenSettings({ kitchenRouting }),
    onSuccess: (res, kitchenRouting) => {
      if (res?.settings) qc.setQueryData(['kitchenSettings', null], (old) => ({ ...(old || {}), success: true, settings: res.settings }));
      qc.invalidateQueries({ queryKey: ['kitchenSettings'] });
      toast.go(kitchenRouting === 'AUTO' ? 'Saved. New dishes go straight to the kitchen.' : 'Saved. New dishes wait for a waiter to confirm them.');
    },
    onError: (e) => toast.stop(e?.statusCode === 403 ? `You do not have the right to change this. ${e.message}` : `Could not save: ${e?.message || 'the server did not take it.'}`),
  });

  const failure = query.isError ? failureText(query.error, 'the kitchen settings') : null;

  return (
    <div data-testid="kitchen-routing">
      <PageHead
        title="Kitchen routing"
        lede="Where a dish added to a table's tab goes: straight to the cooks, or to a waiter to confirm first."
      />
      <div className="i-stack">
        {isAdminView ? (
          <Card><CardBody><Failed title="Kitchen routing is not available in admin view." body="Open the portal as the restaurant to read or change it." /></CardBody></Card>
        ) : (
          <Card>
            <CardHead>New dishes on a tab</CardHead>
            <CardBody>
              {settingsRight.pending || query.isLoading ? <Skel h={96} /> : failure ? (
                <Failed inline title={failure.title} body={failure.body} onRetry={() => query.refetch()} />
              ) : (
                <div style={{ display: 'grid', gap: 16, maxWidth: 620 }}>
                  <div role="radiogroup" aria-label="Kitchen routing" style={{ display: 'grid', gap: 10 }}>
                    {CHOICES.map((c) => {
                      const on = routing === c.value;
                      const Icon = c.icon;
                      return (
                        <label
                          key={c.value}
                          data-testid={`routing-${c.value}`}
                          style={{
                            display: 'flex', gap: 12, alignItems: 'flex-start', padding: '14px 16px', borderRadius: 'var(--r4, 14px)',
                            border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
                            background: on ? 'var(--accent-soft)' : 'var(--surface)',
                            cursor: canEdit ? 'pointer' : 'default', opacity: !canEdit && !on ? 0.7 : 1,
                          }}
                        >
                          <input
                            type="radio" name="kitchenRouting" value={c.value} checked={on}
                            disabled={!canEdit || save.isPending}
                            onChange={() => { if (!on) save.mutate(c.value); }}
                            style={{ marginTop: 3, accentColor: 'var(--accent)' }}
                          />
                          <Icon size={18} strokeWidth={1.75} style={{ flex: 'none', marginTop: 1, color: on ? 'var(--accent-ink)' : 'var(--text-3)' }} />
                          <span style={{ display: 'grid', gap: 4 }}>
                            <span style={{ font: '600 15px/1.3 var(--font)', color: 'var(--text)' }}>{c.label}</span>
                            <span className="i-small">{c.body}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="i-small">
                    Applies to dishes added from now on. Tickets already waiting for a waiter stay on the counter until someone confirms or declines them.
                  </p>
                  {!canEdit && <p className="i-small">Only the owner or a manager with settings rights can change this.</p>}
                </div>
              )}
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
