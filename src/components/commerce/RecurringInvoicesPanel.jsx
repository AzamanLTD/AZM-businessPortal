/**
 * Invoices set to repeat. The server makes each copy by itself when its day
 * comes, as a draft, and tells whoever may send it.
 *
 *   GET  /api/business-os/invoices/recurring              invoices.view; { success, invoices }
 *   POST /api/business-os/invoices/:id/disable-recurring  invoices.manage
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Eye, Repeat } from '@/components/icons';

import { bookingOpsApi } from '@/lib/marketplaceApi';
import { Button, Card, CardBody, Empty, Skel, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { formatDate } from '@/lib/utils';
import { invoiceMoney, showMoney } from '@/lib/commerceMoney';
import { useCediRate } from '@/lib/CediRate';
import QueryFailed from './QueryFailed';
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
          <p className="i-section__lede">The next copy is made by itself on its day, as a draft for you to look at and send. Turn repeating on from a sent or paid invoice.</p>
        </div>
      </div>

      {query.isLoading ? (
        <Card><div style={{ display: 'grid', gap: 12, padding: 20 }}><Skel h={56} /><Skel h={56} /></div></Card>
      ) : query.isError ? (
        <Card>
          <QueryFailed testId="recurring-failed" query={query} what="the repeating invoices" right="invoices.view" />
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
                      {inv.customer?.displayName || inv.customer?.username || 'A customer'}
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
