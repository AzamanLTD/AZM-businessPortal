// src/pages/settings/NotificationPrefs.jsx
// Settings, Notifications: for each event, whether it reaches the portal and
// whether it is emailed.
//
// GET /api/business-os/notification-preferences (notifications.view) answers
// { preferences: { <event>: { portal, email } } }: the stored row as it is, or
// the defaults when there is none. PATCH (settings.manage) REPLACES the row, so
// the whole object is sent back, other keys included.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellRing } from 'lucide-react';
import { businessOS } from '@/lib/api';
import { Card, Switch, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { Problem, NoRight } from '@/components/growth/Problem';
import { useMay, plainError } from '@/lib/growthShared';

const EVENTS = [
  { key: 'new_order', label: 'New order', desc: 'A customer places an order' },
  { key: 'low_inventory', label: 'Low stock', desc: 'Stock falls below its minimum' },
  { key: 'shift_no_show', label: 'Shift no-show', desc: 'An employee does not turn up for a shift' },
  { key: 'negative_review', label: 'Negative review', desc: 'A customer leaves a 1 or 2 star review' },
  { key: 'kyb_status_change', label: 'Verification update', desc: 'Your verification status changes' },
  { key: 'large_transaction', label: 'Large transaction', desc: 'A transaction is above your threshold' },
  { key: 'payroll_due', label: 'Payroll due', desc: 'A payroll run is close to its due date' },
  { key: 'maintenance_due', label: 'Maintenance due', desc: 'Vehicle or equipment maintenance is overdue' },
];

export default function NotificationPrefs() {
  const { ready, may } = useMay();
  const qc = useQueryClient();
  const canView = may('notifications.view');
  const canManage = may('settings.manage');

  const q = useQuery({ queryKey: ['notification-prefs'], queryFn: businessOS.getNotificationPrefs, enabled: ready && canView });
  const prefs = q.data?.preferences || {};

  const update = useMutation({
    mutationFn: (preferences) => businessOS.updateNotificationPrefs(preferences),
    onSuccess: () => { toast.go('Notification preferences saved'); qc.invalidateQueries({ queryKey: ['notification-prefs'] }); },
    onError: (e) => toast.stop(plainError(e, 'The preferences could not be saved.')),
  });
  const toggle = (event, channel) => {
    const current = prefs[event] || { portal: true, email: false };
    update.mutate({ ...prefs, [event]: { ...current, [channel]: !current[channel] } });
  };

  if (ready && !canView) return <NoRight what="notification preferences" right="notifications.view" inline={false} testId="notifications-no-right" />;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="i-section__head">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Bell size={18} color="var(--accent-ink)" />
          <div><h2 className="i-h2">Notifications</h2><p className="i-section__lede">Choose which events reach you, and where</p></div>
        </div>
      </div>
      {q.isLoading || !ready ? <Skel h={200} />
        : q.isError ? <Problem error={q.error} what="your notification preferences" right="notifications.view" onRetry={() => q.refetch()} testId="notifications-failed" />
          : (
            <Card flush>
              <table className="i-table">
                <thead><tr><th>Event</th><th data-numeric>In the portal</th><th data-numeric>By email</th></tr></thead>
                <tbody>
                  {EVENTS.map((evt) => {
                    const pref = prefs[evt.key] || { portal: true, email: false };
                    return (
                      <tr key={evt.key}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}><BellRing size={14} color="var(--text-3)" />{evt.label}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-3)', marginLeft: 22 }}>{evt.desc}</div>
                        </td>
                        <td data-numeric><Switch checked={Boolean(pref.portal)} onChange={() => toggle(evt.key, 'portal')} disabled={!canManage || update.isPending} /></td>
                        <td data-numeric><Switch checked={Boolean(pref.email)} onChange={() => toggle(evt.key, 'email')} disabled={!canManage || update.isPending} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
      {!canManage && ready && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>Changing these needs the settings.manage right.</p>}
    </div>
  );
}
