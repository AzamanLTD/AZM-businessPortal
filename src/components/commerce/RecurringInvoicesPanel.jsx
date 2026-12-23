/**
 * Invoices set to repeat, and making the copies that are due.
 *
 *   GET  /api/business-os/invoices/recurring          invoices.view; { success, invoices }
 *   POST /api/business-os/invoices/process-recurring  invoices.manage; { success, generated, invoices }
 *   POST /api/business-os/invoices/:id/disable-recurring  invoices.manage
 *
 * The list is broken on the server today: it selects `User.full_name`, which
 * does not exist, so every business gets a 400 (businessOSRoutes.js
 * GET /invoices/recurring). The panel says "This is not available yet." then,
 * not "No recurring invoices". Making the due copies fails for any repeating
 * invoice that carries taxes (the copy writes `label` and `amount` into tax
 * lines), and the failure is said as one.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Eye, RefreshCw, Repeat } from '@/components/icons';

import { bookingOpsApi } from '@/lib/marketplaceApi';
import { Button, Card, CardBody, Empty, Failed, Skel, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { formatDate } from '@/lib/utils';
import { invoiceMoney, showMoney } from '@/lib/commerceMoney';
import { useCediRate } from '@/lib/CediRate';
import QueryFailed, { isRefused } from './QueryFailed';
import { intervalWords, whyFailed } from './invoiceModel';

export default function RecurringInvoicesPanel({ canManage, onOpen }) {
  const { rate } = useCediRate();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['recurring-invoices'], queryFn: () => bookingOpsApi.listRecurring(), retry: false });
  const templates = query.data?.invoices || [];

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['recurring-invoices'] });
    qc.invalidateQueries({ queryKey: ['biz-invoices'] });
    qc.invalidateQueries({ queryKey: ['biz-invoice'] });
    qc.invalidateQueries({ queryKey: ['invoice-stats'] });
  };
  const processDue = useMutation({
    mutationFn: () => bookingOpsApi.processRecurring(),
    onSuccess: (data) => {
      refresh();
      const made = Number(data?.generated) || 0;
      if (made > 0) toast.go(`${made} new draft invoice${made === 1 ? '' : 's'} made from repeating invoices.`);
      else toast.neutral('No repeating invoice is due yet.');
    },
    onError: (e) => toast.stop('The due copies could not be made', {
      description: e?.statusCode === 400
        ? 'The server cannot copy a repeating invoice that carries taxes yet, and stops at the first one.'
        : whyFailed(e),
    }),
  });
  const disable = useMutation({
    mutationFn: (invoice) => bookingOpsApi.disableRecurring(invoice.id),
    onSuccess: (_d, invoice) => { toast.go(`${invoice.invoiceRef} will no longer repeat.`); refresh(); },
    onError: (e) => toast.stop('Repeating could not be turned off', { description: whyFailed(e) }),
  });

  return (
    <section className="i-section" data-testid="recurring-panel">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Repeating invoices</h2>
          <p className="i-section__lede">A repeating invoice is copied into a new draft on its schedule. Turn repeating on from a sent or paid invoice.</p>
        </div>
        {canManage && (
          <Button icon={RefreshCw} busy={processDue.isPending} onClick={() => processDue.mutate()}>Process due</Button>
        )}
      </div>

      {query.isLoading ? (
        <Card><div style={{ display: 'grid', gap: 12, padding: 20 }}><Skel h={56} /><Skel h={56} /></div></Card>
      ) : query.isError ? (
        <Card>
          {isRefused(query.error) ? (
            <QueryFailed query={query} what="the repeating invoices" right="invoices.view" />
          ) : (
            <Failed
              testId="recurring-not-available"
              title="This is not available yet."
              body="The server cannot list repeating invoices yet. An invoice that repeats is marked Repeats in the All tab, and can be stopped from its details."
              onRetry={() => query.refetch()}
            />
          )}
        </Card>
      ) : templates.length === 0 ? (
        <Card><Empty icon={Repeat} title="No repeating invoices" body="Open a sent or paid invoice and choose how often it should repeat." /></Card>
      ) : (
        <Card>
          <CardBody>
            <div className="i-rows">
              {templates.map((inv) => (
                <div key={inv.id} className="i-row" style={{ flexWrap: 'wrap' }}>
                  <div className="i-row__main" style={{ flex: '1 1 200px' }}>
                    <div className="i-row__title"><span className="i-code" style={{ color: 'var(--text-2)' }}>{inv.invoiceRef}</span></div>
                    <div className="i-row__meta" style={{ overflowWrap: 'anywhere' }}>
                      {inv.customer?.username || inv.customer?.email || 'A customer'}
                    </div>
                  </div>
                  <div className="i-row__end" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <Tag tone="cool">{intervalWords(inv.recurringInterval)}</Tag>
                    <div style={{ display: 'grid', gap: 2, textAlign: 'right' }}>
                      <div className="i-num" style={{ font: '500 14px/1.4 var(--font)', color: 'var(--text)' }}>{showMoney(invoiceMoney(inv, 'billTotal'), rate)}</div>
                      {inv.recurringNextDate && (
                        <div className="i-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CalendarClock size={16} strokeWidth={1.75} /> Next {formatDate(inv.recurringNextDate)}
                        </div>
                      )}
                    </div>
                    <Button size="sm" variant="ghost" icon={Eye} aria-label={`View ${inv.invoiceRef}`} onClick={() => onOpen?.(inv)}>View</Button>
                    {canManage && (
                      <Button size="sm" busy={disable.isPending && disable.variables?.id === inv.id} onClick={() => disable.mutate(inv)}>Stop repeating</Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      )}
    </section>
  );
}
