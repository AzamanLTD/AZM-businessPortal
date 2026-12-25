/**
 * One invoice in full: who it is for, its lines, taxes and totals in cedis
 * (a cedi invoice as it is; an invoice billed in the app at the server rate,
 * marked ≈), and what can still be done to it.
 *
 * `GET /api/business/invoices/:id` answers { success, invoice } with the lines,
 * taxes, review, customer { id, username, profilePictureUrl } (no AZM ID),
 * location { id, label, address } and table { id, label }.
 *
 * Void asks for no reason (the server neither reads nor stores one). Repeating
 * is turned on and off here (POST /business-os/invoices/:id/enable-recurring
 * and /disable-recurring, both invoices.manage). Two things the server cannot
 * do yet are said instead of offered: a cedi invoice cannot repeat (the copy
 * carries only the dollar columns, which are 0), and an invoice that carries
 * taxes cannot repeat (the copy writes tax columns that do not exist, so every
 * due copy in the business would fail).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarClock, Download, Mail, Repeat, Send, Star } from '@/components/icons';

import { invoices as invoicesApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { Avatar, Button, Card, Dialog, Failed, Select, Skel, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { formatDate, formatDateTime } from '@/lib/utils';
import { fmtUsdcAsCedi, invoiceMoney, showMoney, toNumber } from '@/lib/commerceMoney';
import { RateNote, useCediRate } from '@/lib/CediRate';
import { PaymentLine } from '@/components/payments/PaymentLink';
import QueryFailed from './QueryFailed';
import { EmailForm, VoidConfirm } from './InvoiceActions';
import {
  INTERVALS, READ_RIGHTS, canEmail, canSend, canVoid, intervalWords, lineMoney, statusOf, taxMoney, whyFailed,
} from './invoiceModel';

function Panel({ title, children }) {
  return (
    <div style={{ display: 'grid', gap: 8, alignContent: 'start', padding: '14px 16px', borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)' }}>
      <h3 className="i-caption">{title}</h3>
      {children}
    </div>
  );
}

function SumRow({ name, value, strong, quiet }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, font: `${strong ? 600 : 400} 14px/1.4 var(--font)`, color: quiet ? 'var(--text-3)' : strong ? 'var(--text)' : 'var(--text-2)' }}>
      <span>{name}</span>
      <span className="i-num" style={{ fontWeight: strong ? 600 : 500, color: quiet ? 'var(--text-3)' : 'var(--text)' }}>{value}</span>
    </div>
  );
}

// ── Repeating ───────────────────────────────────────────────────────────────
function RepeatBlock({ invoice, canManage }) {
  const qc = useQueryClient();
  const [interval, setEvery] = useState('MONTHLY');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['biz-invoice'] });
    qc.invalidateQueries({ queryKey: ['biz-invoices'] });
    qc.invalidateQueries({ queryKey: ['recurring-invoices'] });
  };
  const enable = useMutation({
    mutationFn: () => bookingOpsApi.enableRecurring(invoice.id, interval),
    onSuccess: () => { toast.go(`${invoice.invoiceRef} will repeat ${intervalWords(interval).toLowerCase()}.`); refresh(); },
    onError: (e) => toast.stop('Repeating could not be turned on', { description: whyFailed(e) }),
  });
  const disable = useMutation({
    mutationFn: () => bookingOpsApi.disableRecurring(invoice.id),
    onSuccess: () => { toast.go(`${invoice.invoiceRef} will no longer repeat.`); refresh(); },
    onError: (e) => toast.stop('Repeating could not be turned off', { description: whyFailed(e) }),
  });

  if (invoice.isRecurring) {
    return (
      <Panel title="Repeats">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Tag tone="cool">{intervalWords(invoice.recurringInterval)}</Tag>
          {invoice.recurringNextDate && (
            <span className="i-text" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CalendarClock size={16} strokeWidth={1.75} /> Next copy {formatDate(invoice.recurringNextDate)}
            </span>
          )}
          {canManage && (
            <Button size="sm" style={{ marginLeft: 'auto' }} busy={disable.isPending} onClick={() => disable.mutate()}>Stop repeating</Button>
          )}
        </div>
      </Panel>
    );
  }
  if (!canManage || !['SENT', 'PAID'].includes(invoice.status)) return null;

  // What the server cannot do yet is said, not offered.
  if (invoice.currency === 'GHS') {
    return <Panel title="Repeat"><p className="i-text" style={{ margin: 0 }}>A cedi invoice cannot be set to repeat yet: the server cannot copy its cedi amounts.</p></Panel>;
  }
  if ((invoice.taxLines || []).length > 0) {
    return <Panel title="Repeat"><p className="i-text" style={{ margin: 0 }}>An invoice with taxes cannot be set to repeat yet: the server cannot make the copy of its tax lines.</p></Panel>;
  }
  return (
    <Panel title="Repeat">
      <p className="i-text" style={{ margin: 0 }}>Make a new draft of this invoice on a schedule. Copies are made when you choose Process due on the Recurring tab.</p>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 170 }}>
          <Select label="How often" value={interval} onChange={(e) => setEvery(e.target.value)} options={INTERVALS} />
        </div>
        <Button icon={Repeat} busy={enable.isPending} onClick={() => enable.mutate()}>Repeat this invoice</Button>
      </div>
    </Panel>
  );
}

// ── The body ────────────────────────────────────────────────────────────────
function Body({ target, onClose, rights, act, onPdf }) {
  const [mode, setMode] = useState(null); // null | 'email' | 'void'
  const [working, setWorking] = useState(false);
  const { rate } = useCediRate();
  const query = useQuery({
    queryKey: ['biz-invoice', target.id],
    queryFn: () => invoicesApi.get(target.id),
    retry: false,
  });

  if (query.isLoading) {
    return <div style={{ display: 'grid', gap: 12 }}><Skel h={64} /><Skel h={120} /><Skel h={90} /></div>;
  }
  if (query.isError || !query.data?.invoice) {
    // A 404 is "no such invoice"; a 403 names the right; anything else can be tried again.
    const missing = query.error?.statusCode === 404;
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        {missing
          ? <Failed testId="invoice-not-found" title="This invoice could not be found." body="It may have been removed, or it belongs to another business." />
          : <QueryFailed query={query} what="this invoice" right={READ_RIGHTS} />}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="ghost" onClick={onClose}>Close</Button></div>
      </div>
    );
  }

  const inv = query.data.invoice;
  const status = statusOf(inv.status);
  const paid = inv.status === 'PAID';
  const tip = invoiceMoney(inv, 'tip');
  const fee = inv.currency === 'GHS' ? null : toNumber(inv.feeUsdc);
  const total = paid ? (invoiceMoney(inv, 'customerPaid') || invoiceMoney(inv, 'billTotal')) : invoiceMoney(inv, 'billTotal');
  const dates = [
    ['Created', inv.createdAt], ['Sent', inv.sentAt], ['Paid', inv.paidAt], ['Voided', inv.voidedAt],
  ].filter(([, when]) => when);

  const run = async (fn) => { setWorking(true); const result = await fn(); setWorking(false); if (result?.ok) setMode(null); };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'grid', gap: 16, maxHeight: '62vh', overflowY: 'auto', paddingRight: 2 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <Tag tone={status.tone}>{status.label}</Tag>
          <dl style={{ margin: 0, display: 'grid', gap: 2, textAlign: 'right', font: '400 13px/1.45 var(--font)', color: 'var(--text-3)' }}>
            {dates.map(([name, when]) => (
              <div key={name}><dt style={{ display: 'inline' }}>{name} </dt><dd style={{ display: 'inline', margin: 0, color: 'var(--text-2)' }}>{formatDateTime(when)}</dd></div>
            ))}
          </dl>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}>
          <Panel title="Customer">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Avatar name={inv.customer?.username} src={inv.customer?.profilePictureUrl} size={34} />
              <div style={{ font: '500 14px/1.4 var(--font)', color: 'var(--text)', minWidth: 0, overflowWrap: 'anywhere' }}>{inv.customer?.username || 'A customer'}</div>
            </div>
          </Panel>
          {(inv.location || inv.table) && (
            <Panel title="Place">
              {inv.location && <div style={{ font: '500 14px/1.4 var(--font)', color: 'var(--text)' }}>{inv.location.label}</div>}
              {inv.location?.address && <div className="i-text">{inv.location.address}</div>}
              {inv.table && <div className="i-text">{inv.table.label}</div>}
            </Panel>
          )}
        </div>

        <Card>
          <div className="i-table-wrap">
            <table className="i-table">
              <thead>
                <tr><th>Item</th><th data-numeric>Qty</th><th data-numeric>Price</th><th data-numeric>Total</th></tr>
              </thead>
              <tbody>
                {(inv.lineItems || []).map((line) => (
                  <tr key={line.id}>
                    <td style={{ color: 'var(--text)', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{line.description}</td>
                    <td data-numeric>{line.quantity}</td>
                    <td data-numeric>{showMoney(lineMoney(inv, line, 'unitPrice'), rate)}</td>
                    <td data-numeric>{showMoney(lineMoney(inv, line, 'lineTotal'), rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div style={{ display: 'grid', gap: 8, padding: '14px 16px', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
          <SumRow name="Subtotal" value={showMoney(invoiceMoney(inv, 'subtotal'), rate)} />
          {(inv.taxLines || []).map((tax) => (
            <SumRow key={tax.id} name={`${tax.name}${tax.type === 'PERCENTAGE' ? ` (${toNumber(tax.value) ?? ''}%)` : ''}`} value={showMoney(taxMoney(inv, tax), rate)} />
          ))}
          {paid && tip && tip.amount > 0 && <SumRow name="Tip" value={showMoney(tip, rate)} />}
          {paid && fee > 0 && <SumRow quiet name={`Platform fee${inv.customerCoveredFee ? ' (paid by the customer)' : ''}`} value={fmtUsdcAsCedi(fee, rate)} />}
          <div style={{ borderTop: '1px solid var(--line-firm)', paddingTop: 8 }}>
            <SumRow strong name={paid ? 'Total paid' : 'Bill total'} value={showMoney(total, rate)} />
          </div>
          {inv.currency !== 'GHS' && (rate === null
            ? <RateNote />
            : <div className="i-small">Billed in the app: approximate values in cedis at the current rate.</div>)}
        </div>

        {inv.businessNote && <Panel title="Your note"><p className="i-text" style={{ margin: 0 }}>{inv.businessNote}</p></Panel>}
        {inv.customerNote && <Panel title="Customer's note"><p className="i-text" style={{ margin: 0 }}>{inv.customerNote}</p></Panel>}
        {inv.review && (
          <Panel title="Customer review">
            <div role="img" aria-label={`${inv.review.rating} out of 5`} style={{ display: 'flex', gap: 2 }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Star key={n} size={16} strokeWidth={1.75} fill={n <= inv.review.rating ? 'var(--text)' : 'none'} style={{ color: n <= inv.review.rating ? 'var(--text)' : 'var(--text-3)' }} />
              ))}
            </div>
            {inv.review.comment && <p className="i-text" style={{ margin: 0 }}>{inv.review.comment}</p>}
          </Panel>
        )}

        {inv.status !== 'DRAFT' && inv.currency === 'GHS' && <PaymentLine kind="INVOICE" id={inv.id} />}

        <RepeatBlock invoice={inv} canManage={rights.manage} />

        {mode === 'void' && (
          <Panel title="Void this invoice">
            <VoidConfirm refs={[inv.invoiceRef]} busy={working} onCancel={() => setMode(null)} onConfirm={() => run(() => act.void([inv]))} />
          </Panel>
        )}
        {mode === 'email' && (
          <Panel title="Email this invoice">
            <EmailForm busy={working} onCancel={() => setMode(null)} onSend={(email) => run(() => act.email(inv.id, email))} />
          </Panel>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap', paddingTop: 14, borderTop: '1px solid var(--line)' }}>
        <Button icon={Download} onClick={() => onPdf(inv)}>Download PDF</Button>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          {!mode && rights.manage && canEmail(inv) && <Button icon={Mail} onClick={() => setMode('email')}>Email invoice</Button>}
          {!mode && rights.void && canVoid(inv) && <Button variant="danger" icon={Ban} onClick={() => setMode('void')}>Void invoice</Button>}
          {!mode && rights.manage && canSend(inv) && (
            <Button variant="primary" icon={Send} busy={working} onClick={() => run(() => act.send([inv]))}>Send invoice</Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** `target` is { id, ref } of the invoice to show, or null for closed. */
export default function InvoiceDetailDialog({ target, onClose, rights, act, onPdf }) {
  return (
    <Dialog open={Boolean(target)} onClose={onClose} title={target?.ref || 'Invoice'} width={660}>
      {target && <Body key={target.id} target={target} onClose={onClose} rights={rights} act={act} onPdf={onPdf} />}
    </Dialog>
  );
}
