// src/pages/settings/ActivityLog.jsx
// Settings, Activity log: what was done in the business, newest first, by whom.
//
// GET /api/business-os/audit-log (audit.view) answers { entries, pagination:
// { page, limit, total, pages } }. An entry carries actorName (null for the
// system), action, targetType, targetId and a metadata object that also holds
// the business's own id and an internal tag, which are not shown. actorId must
// be a number.
import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, History } from '@/components/icons';
import { businessOS } from '@/lib/api';
import { Card, CardBody, Button, Input, Tag, Empty, Skel } from '@/components/instrument';
import { Problem, NoRight } from '@/components/growth/Problem';
import { useMay } from '@/lib/growthShared';

const ACTION_LABELS = {
  BUSINESS_PAUSED: 'Paused the business', BUSINESS_UNPAUSED: 'Resumed the business', EMPLOYEE_TERMINATED: 'Removed an employee',
  EMPLOYEE_CREATED: 'Added an employee', EMPLOYEE_UPDATED: 'Updated an employee', EMPLOYEE_STATUS_CHANGED: 'Changed an employee\'s status',
  EMPLOYEE_ROLE_CHANGED: 'Changed an employee\'s role', PERMISSION_CHANGED: 'Changed an employee\'s rights',
  SETTINGS_UPDATED: 'Updated the business settings', INVOICE_VOIDED: 'Voided an invoice', INVOICE_SENT: 'Sent an invoice',
  RESERVATION_CANCELLED: 'Cancelled a reservation', RESERVATION_OVERRIDE: 'Overrode a reservation price', PAYROLL_DISBURSED: 'Paid out payroll',
  PAYROLL_PROCESSED: 'Processed payroll', PAYOUT_DESTINATION_CHANGED: 'Changed the payout destination', LOCATION_CREATED: 'Added a location',
  LOCATION_UPDATED: 'Updated a location', LOCATION_DEACTIVATED: 'Deactivated a location', ORDER_REFUNDED: 'Refunded an order',
  PROMOTION_PUBLISHED: 'Published a promotion', AD_PUBLISHED: 'Published an ad', REVIEW_RESPONDED: 'Replied to a review',
  SHIFT_PUBLISHED: 'Published a shift schedule', EWA_APPROVED: 'Approved an early-pay request', KYB_SUBMITTED: 'Sent verification documents',
  OVERBOOKING_ENABLED: 'Allowed overbooking', OVERBOOKING_DISABLED: 'Stopped allowing overbooking',
};
const HIDDEN = new Set(['_bizAudit', 'businessProfileId']);
// An action the page has no words for, said as words rather than as its code.
const sentence = (s) => { const t = String(s || '').replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const FIELD = { flex: '1 1 160px', minWidth: 0 };
// A server code (MANAGER, BUSINESS_PROFILE) said as words; anything else as it came.
// Short capitals (GH, USDC) are codes a person reads as they are, so they stay.
const words = (v) => {
  const s = v == null ? '' : String(v);
  return /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(s) && (s.includes('_') || s.length >= 5) ? sentence(s) : s;
};

function timeAgo(iso) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ActivityLog() {
  const { ready, may } = useMay();
  const canView = may('audit.view');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ actorId: '', action: '', startDate: '', endDate: '' });
  const change = (k) => (e) => { setFilters((f) => ({ ...f, [k]: e.target.value })); setPage(1); };

  const query = {
    page, limit: 25,
    ...(filters.actorId ? { actorId: filters.actorId } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.startDate ? { startDate: new Date(`${filters.startDate}T00:00:00`).toISOString() } : {}),
    ...(filters.endDate ? { endDate: new Date(`${filters.endDate}T23:59:59`).toISOString() } : {}),
  };
  const q = useQuery({
    queryKey: ['audit-log', page, filters], queryFn: () => businessOS.getAuditLog(query), enabled: ready && canView, placeholderData: keepPreviousData,
  });
  const entries = q.data?.entries || [];
  const pagination = q.data?.pagination || { page: 1, pages: 1, total: 0 };

  if (ready && !canView) return <NoRight what="the activity log" right="audit.view" inline={false} testId="activity-no-right" />;

  return (
    <div className="i-stack">
      <div className="i-section__head">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <History size={18} strokeWidth={1.75} color="var(--text-3)" />
          <div><h2 className="i-h2">Activity log</h2><p className="i-section__lede">Every important action in the business, and who did it</p></div>
        </div>
      </div>

      <div className="i-toolbar">
        <div style={FIELD}><Input label="Person's number" type="number" min="1" placeholder="User number" value={filters.actorId} onChange={change('actorId')} /></div>
        <div style={FIELD}><Input label="Action contains" placeholder="EMPLOYEE" value={filters.action} onChange={change('action')} /></div>
        <div style={FIELD}><Input label="From" type="date" value={filters.startDate} onChange={change('startDate')} /></div>
        <div style={FIELD}><Input label="To" type="date" value={filters.endDate} onChange={change('endDate')} /></div>
      </div>

      {q.isLoading || !ready ? <Skel h={320} style={{ borderRadius: 'var(--r5)' }} />
        : q.isError ? <Problem error={q.error} what="the activity log" right="audit.view" onRetry={() => q.refetch()} testId="activity-failed" />
          : entries.length === 0 ? <Card><Empty icon={History} title="No activity found" body="Actions such as changing settings, removing an employee or voiding an invoice appear here." /></Card>
            : (
              <Card>
                <CardBody>
                  <div className="i-rows">
                    {entries.map((entry) => {
                      const meta = Object.entries(entry.metadata || {}).filter(([k]) => !HIDDEN.has(k)).slice(0, 4);
                      return (
                        <div className="i-row" key={entry.id} style={{ alignItems: 'flex-start' }}>
                          <div className="i-row__main">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span className="i-row__title">{entry.actorName || 'System'}</span>
                              <Tag>{ACTION_LABELS[entry.action] || sentence(entry.action)}</Tag>
                            </div>
                            {meta.length > 0 && (
                              <div className="i-row__meta" style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 14px' }}>
                                {meta.map(([k, v]) => <span key={k}>{k}: <span style={{ color: 'var(--text-2)' }}>{words(v).slice(0, 60)}</span></span>)}
                              </div>
                            )}
                            <div className="i-row__meta">
                              {words(entry.targetType)}
                              {entry.targetId ? <> · <span className="i-code" style={{ color: 'var(--text-2)', fontSize: 13 }}>{String(entry.targetId).slice(0, 8)}</span></> : null}
                            </div>
                          </div>
                          <div className="i-row__end"><span className="i-small">{timeAgo(entry.createdAt)}</span></div>
                        </div>
                      );
                    })}
                  </div>
                </CardBody>
              </Card>
            )}

      {pagination.pages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span className="i-small">Page {pagination.page} of {pagination.pages} ({pagination.total} entries)</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <Button size="sm" iconOnly icon={ChevronLeft} aria-label="Previous page" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} />
            <Button size="sm" iconOnly icon={ChevronRight} aria-label="Next page" onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))} disabled={page >= pagination.pages} />
          </div>
        </div>
      )}
    </div>
  );
}
