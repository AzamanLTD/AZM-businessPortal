/**
 * One invoice in full, as the sheet of paper the customer gets (InvoicePaper):
 * who it is for, its lines, taxes and totals in cedis (a cedi invoice as it is;
 * an invoice billed in the app at the server rate, marked ≈), and below it what
 * can still be done to it.
 *
 * `GET /api/business/invoices/:id` answers { success, invoice } with the lines,
 * taxes, review, customer { id, username, profilePictureUrl } (no AZM ID),
 * location { id, label, address } and table { id, label }.
 *
 * A server that can record a payment made to the shop directly also answers
 * `outsidePayment`: { methods, canMark, canUndo, undoUntil, recorded }. Without
 * it "Mark as paid" and its undo are not offered.
 *
 * Whoever may write invoices is also told, as `reminder` { can, lastAt, toCheck },
 * whether the customer may be asked once more: at most once a day, and never
 * while a payment they say they made waits to be looked at.
 *
 * Void asks for no reason (the server neither reads nor stores one). Repeating
 * is turned on and off here (POST /business-os/invoices/:id/enable-recurring
 * and /disable-recurring, both invoices.manage); the server makes each copy by
 * itself, as a draft, and tells whoever may send it.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Bell, CalendarClock, CheckCircle2, Download, Mail, Repeat, Send, Star, Undo2 } from '@/components/icons';

import { invoices as invoicesApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { Button, Dialog, Failed, Select, Skel, Tag } from '@/components/instrument';
import { useAuth } from '@/lib/AuthContext';
import { toast } from '@/lib/toast';
import { formatDate, formatDateTime } from '@/lib/utils';
import { fmtUsdcAsCedi, invoiceMoney, showMoney, toNumber } from '@/lib/commerceMoney';
import { RateNote, useCediRate } from '@/lib/CediRate';
import { PaymentLine } from '@/components/payments/PaymentLink';
import QueryFailed from './QueryFailed';
import { EmailForm, MarkPaidForm, VoidConfirm } from './InvoiceActions';
import InvoicePaper from './InvoicePaper';
import { shopColour } from './invoicePaperLook';
import {
  INTERVALS, PAID_BY, READ_RIGHTS, canEmail, canSend, canVoid, dueOf, intervalWords, lineMoney, statusOf, taxMoney, whyFailed,
} from './invoiceModel';

function Panel({ title, children }) {
  return (
    <div style={{ display: 'grid', gap: 8, alignContent: 'start', padding: '14px 16px', borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)' }}>
      <h3 className="i-caption">{title}</h3>
      {children}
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

  return (
    <Panel title="Repeat">
      <p className="i-text" style={{ margin: 0 }}>The next copy is made by itself, as a draft. You are told, look at it and send it.</p>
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
  const { bizProfile } = useAuth() || {};
  const [mode, setMode] = useState(null); // null | 'email' | 'void' | 'paid'
  const question = useRef(null);
  useEffect(() => { if (mode) question.current?.scrollIntoView?.({ block: 'nearest' }); }, [mode]);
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
  const outside = query.data.outsidePayment || null;
  const recorded = outside?.recorded;
  const text = (money) => showMoney(money, rate);
  const place = [inv.location?.label, inv.table?.label].filter(Boolean).join(', ');
  const due = dueOf(inv);
  const reminder = query.data.reminder || null;
  const paper = {
    shop: {
      name: inv.businessProfile?.businessName || bizProfile?.businessName || 'Your business',
      logoUrl: inv.businessProfile?.logoUrl || bizProfile?.logoUrl, place, colour: shopColour(inv, bizProfile),
    },
    reference: inv.invoiceRef,
    billedTo: inv.customer?.username || 'A customer',
    date: inv.sentAt ? ['Sent', formatDate(inv.sentAt)] : ['Written', formatDate(inv.createdAt)],
    due: inv.dueDate && inv.status !== 'VOIDED' ? formatDate(inv.dueDate) : null,
    lines: (inv.lineItems || []).map((line, i) => {
      const each = lineMoney(inv, line, 'unitPrice');
      return { key: line.id ?? i, quantity: line.quantity, description: line.description, each: each && text(each), amount: text(lineMoney(inv, line, 'lineTotal')) };
    }),
    sums: [
      { key: 'subtotal', name: 'Subtotal', value: text(invoiceMoney(inv, 'subtotal')) },
      ...(inv.taxLines || []).map((tax, i) => ({
        key: tax.id ?? `tax-${i}`, name: `${tax.name}${tax.type === 'PERCENTAGE' ? ` ${toNumber(tax.value) ?? ''}%` : ''}`, value: text(taxMoney(inv, tax)),
      })),
      ...(paid && tip && tip.amount > 0 ? [{ key: 'tip', name: 'Tip', value: text(tip) }] : []),
      ...(paid && fee > 0 ? [{ key: 'fee', name: `Platform fee${inv.customerCoveredFee ? ' (paid by the customer)' : ''}`, value: fmtUsdcAsCedi(fee, rate) }] : []),
    ],
    total: { label: paid ? 'Total paid' : inv.status === 'VOIDED' ? 'Total' : 'Total to pay', value: text(total) },
    note: inv.businessNote,
    status: inv.status,
    stampedAt: paid ? inv.paidAt : inv.voidedAt,
  };
  const dates = [
    ['Created', inv.createdAt], ['Sent', inv.sentAt], ['Paid', inv.paidAt], ['Voided', inv.voidedAt],
  ].filter(([, when]) => when);

  const run = async (fn) => { setWorking(true); const result = await fn(); setWorking(false); if (result?.ok) setMode(null); };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'grid', gap: 16, maxHeight: '62vh', overflowY: 'auto', paddingRight: 2 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Tag tone={status.tone} mark={status.mark}>{status.label}</Tag>
            {due?.late && <Tag tone="stop">Late</Tag>}
          </div>
          <dl style={{ margin: 0, display: 'grid', gap: 2, textAlign: 'right', font: '400 13px/1.45 var(--font)', color: 'var(--text-3)' }}>
            {dates.map(([name, when]) => (
              <div key={name}><dt style={{ display: 'inline' }}>{name} </dt><dd style={{ display: 'inline', margin: 0, color: 'var(--text-2)' }}>{formatDateTime(when)}</dd></div>
            ))}
          </dl>
        </div>

        <InvoicePaper {...paper} />
        {inv.currency !== 'GHS' && (rate === null
          ? <RateNote />
          : <div className="i-small">Billed in the app: approximate values in cedis at the current rate.</div>)}

        {paid && recorded && (
          <Panel title="Paid to you directly">
            <div data-testid="paid-outside" className="i-text" style={{ overflowWrap: 'anywhere' }}>
              {PAID_BY[recorded.method] || 'Method not known'}{recorded.by ? `, marked by ${recorded.by}` : ''}.
              {recorded.note ? ` Your note: ${recorded.note}` : ''}
              {outside.canUndo && outside.undoUntil && <div className="i-small">You can take this back until {formatDateTime(outside.undoUntil)}. Your customer is told.</div>}
            </div>
          </Panel>
        )}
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

        {reminder?.lastAt && <div className="i-small" data-testid="invoice-reminded">Reminded {formatDateTime(reminder.lastAt)}. You can ask once a day.</div>}

        <RepeatBlock invoice={inv} canManage={rights.manage} />

        <div ref={question} style={{ display: mode ? 'grid' : 'none' }}>
        {mode === 'paid' && (
          <Panel title="Mark as paid">
            <MarkPaidForm amount={text(total)} methods={outside?.methods} busy={working} onCancel={() => setMode(null)} onPaid={(how) => run(() => act.markPaid(inv, how))} />
          </Panel>
        )}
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
      </div>

      <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap', paddingTop: 14, borderTop: '1px solid var(--line)' }}>
        <Button icon={Download} onClick={() => onPdf(inv)}>Download PDF</Button>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', marginLeft: 'auto' }}>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          {!mode && rights.manage && outside?.canUndo && (
            <Button icon={Undo2} busy={working} onClick={() => run(() => act.undoPaid(inv))}>Mark as not paid</Button>
          )}
          {!mode && rights.manage && reminder?.can && (
            <Button icon={Bell} busy={working} onClick={() => run(() => act.remind(inv))}>Remind</Button>
          )}
          {!mode && rights.manage && canEmail(inv) && <Button icon={Mail} onClick={() => setMode('email')}>Email invoice</Button>}
          {!mode && rights.void && canVoid(inv) && <Button variant="danger" icon={Ban} onClick={() => setMode('void')}>Void invoice</Button>}
          {!mode && rights.manage && outside?.canMark && (
            <Button variant="primary" icon={CheckCircle2} onClick={() => setMode('paid')}>Mark as paid</Button>
          )}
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
