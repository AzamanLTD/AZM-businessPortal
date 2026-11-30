/**
 * Invoices: bill a customer through their Azaman app, and keep track of what
 * is sent, paid and voided.
 *
 * Built only on what the server sends:
 *   GET  /api/business/invoices            { success, invoices, hasMore, nextCursor }; 50 at most an
 *                                          answer, newest first, `status` honoured. Each row is the
 *                                          invoice with customer { id, username, profilePictureUrl }
 *                                          (no AZM ID), location { label }, table { label }, no lines.
 *                                          invoices.view or invoices.manage.
 *   GET  /api/business-os/invoices/stats   { success, stats: { draft, sent, paid, voided,
 *                                          totalRevenueUsdc } }; invoices.view. The revenue is paid
 *                                          USDC invoices only, so it is labelled as that.
 *   POST .../:id/send, .../:id/email       invoices.manage
 *   POST .../:id/void                      invoices.void; no reason is read or kept
 *
 * The states are InvoiceStatus: DRAFT, SENT, PAID, VOIDED. A cedi invoice
 * (`currency: 'GHS'`, from a cash-closed dine-in tab) is shown in cedis.
 *
 * In admin view the invoice feed is the owner's and is never asked for; the
 * figures are open to an admin and are shown.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban, CheckCircle2, Download, Eye, FileText, Mail, Percent, Plus, Receipt, Search, Send,
} from 'lucide-react';

import { useAuth } from '@/lib/AuthContext';
import { invoices as invoicesApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { generateInvoicePDF } from '@/lib/invoicePdf';
import {
  BulkBar, Button, Card, Dialog, Empty, Input, PageHead, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { formatDate, formatDateTime } from '@/lib/utils';
import { fmtCount, fmtDollar, invoiceMoney, showMoney } from '@/lib/commerceMoney';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import QueryFailed, { isRefused } from '@/components/commerce/QueryFailed';
import CreateInvoiceDialog from '@/components/commerce/CreateInvoiceDialog';
import InvoiceDetailDialog from '@/components/commerce/InvoiceDetailDialog';
import TaxPresetsPanel from '@/components/commerce/TaxPresetsPanel';
import RecurringInvoicesPanel from '@/components/commerce/RecurringInvoicesPanel';
import { EmailForm, VoidConfirm } from '@/components/commerce/InvoiceActions';
import { useInvoiceRights } from '@/components/commerce/useInvoiceRights';
import {
  READ_RIGHTS, TABS, canEmail, canSend, canVoid, statusOf, wholeInvoiceList, whyFailed,
} from '@/components/commerce/invoiceModel';

const REFUSED = { statusCode: 403 };

const EMPTY_TAB = {
  DRAFT: 'Invoices saved without being sent wait here.',
  SENT: 'Invoices waiting for the customer to pay show here.',
  PAID: 'Invoices the customer has paid show here.',
  VOIDED: 'Invoices you void show here.',
};

/** One request after another, so a refusal stops nothing else and every result is known. */
async function runEach(list, work) {
  const done = [];
  const failed = [];
  for (const invoice of list) {
    try { await work(invoice); done.push(invoice); } catch (error) { failed.push({ invoice, error }); }
  }
  return { done, failed };
}

function tell({ done, failed }, past, verb) {
  const total = done.length + failed.length;
  if (failed.length === 0) {
    toast.go(total === 1 ? `${done[0].invoiceRef} ${past}.` : `${total} invoices ${past}.`);
    return;
  }
  toast.stop(
    total === 1 ? `${failed[0].invoice.invoiceRef} was not ${verb}` : `${failed.length} of ${total} invoices were not ${verb}`,
    { description: whyFailed(failed[0].error) },
  );
}

/** The one date that says most about where the invoice is. */
function whenLine(inv) {
  if (inv.status === 'PAID' && inv.paidAt) return { words: `Paid ${formatDate(inv.paidAt)}`, color: 'var(--go)' };
  if (inv.status === 'VOIDED' && inv.voidedAt) return { words: `Voided ${formatDate(inv.voidedAt)}`, color: 'var(--text-3)' };
  if (inv.status === 'SENT' && inv.sentAt) return { words: `Sent ${formatDate(inv.sentAt)}`, color: 'var(--text-2)' };
  return { words: `Created ${formatDate(inv.createdAt)}`, color: 'var(--text-3)' };
}

function ListSkeleton() {
  return (
    <Card flush glow={false}>
      <div style={{ display: 'grid', gap: 10, padding: 14 }} data-testid="invoices-loading">
        {[0, 1, 2, 3, 4].map((i) => <Skel key={i} h={36} />)}
      </div>
    </Card>
  );
}

export default function Invoices() {
  const qc = useQueryClient();
  const { bizProfile } = useAuth() || {};
  const can = useInvoiceRights();

  const [tab, setTab] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [creating, setCreating] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [detail, setDetail] = useState(null); // { id, ref }
  const [voiding, setVoiding] = useState(null); // invoices about to be voided from the list
  const [emailing, setEmailing] = useState(null); // the invoice about to be emailed from the list

  // ── What the server holds ────────────────────────────────────────────────
  const listQuery = useQuery({
    queryKey: ['biz-invoices', tab],
    queryFn: () => wholeInvoiceList(invoicesApi, tab === 'ALL' ? undefined : tab),
    enabled: can.ready && can.read && tab !== 'RECURRING',
  });
  const statsQuery = useQuery({
    queryKey: ['invoice-stats'],
    queryFn: () => bookingOpsApi.invoiceStats(),
    enabled: can.ready && can.stats,
  });

  const rows = listQuery.data?.invoices || [];
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((inv) => String(inv.invoiceRef || '').toLowerCase().includes(q)
      || String(inv.customer?.username || '').toLowerCase().includes(q));
  }, [rows, search]);

  const selectable = can.manage || can.void;
  const selected = rows.filter((inv) => selectedIds.includes(inv.id));
  const selectedDrafts = can.manage ? selected.filter(canSend) : [];
  const selectedVoidable = can.void ? selected.filter(canVoid) : [];
  const allVisibleSelected = visible.length > 0 && visible.every((inv) => selectedIds.includes(inv.id));

  // ── Changes ──────────────────────────────────────────────────────────────
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['biz-invoices'] });
    qc.invalidateQueries({ queryKey: ['biz-invoice'] });
    qc.invalidateQueries({ queryKey: ['invoice-stats'] });
    qc.invalidateQueries({ queryKey: ['recurring-invoices'] });
  };
  const sendMut = useMutation({ mutationFn: (list) => runEach(list, (inv) => invoicesApi.send(inv.id)), onSettled: refresh });
  const voidMut = useMutation({ mutationFn: (list) => runEach(list, (inv) => invoicesApi.void(inv.id)), onSettled: refresh });
  const emailMut = useMutation({ mutationFn: ({ id, email }) => invoicesApi.email(id, email) });

  // Each answers { ok } and never throws; it tells the person what happened.
  const act = {
    send: async (list) => {
      const result = await sendMut.mutateAsync(list);
      tell(result, 'sent to the customer', 'sent');
      return { ok: result.failed.length === 0 };
    },
    void: async (list) => {
      const result = await voidMut.mutateAsync(list);
      tell(result, 'voided', 'voided');
      return { ok: result.failed.length === 0 };
    },
    email: async (id, email) => {
      try {
        const answer = await emailMut.mutateAsync({ id, email });
        toast.go(answer?.message || 'The invoice was emailed.');
        return { ok: true };
      } catch (error) {
        toast.stop('The invoice was not emailed', { description: whyFailed(error) });
        return { ok: false };
      }
    },
  };

  // The PDF is made here, from the invoice in full (the list has no lines).
  const printInvoice = async (invoice) => {
    try {
      const full = invoice.lineItems ? invoice : (await invoicesApi.get(invoice.id))?.invoice;
      if (!full) throw new Error('The invoice could not be loaded.');
      if (generateInvoicePDF(full, bizProfile || {}) === false) {
        toast.stop('The PDF window was blocked', { description: 'Allow pop-ups for this site, then try again.' });
      }
    } catch (error) {
      toast.stop('The PDF could not be made', { description: whyFailed(error) });
    }
  };

  const toggle = (id, on) => setSelectedIds((ids) => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
  const toggleAll = (on) => setSelectedIds(on ? visible.map((inv) => inv.id) : []);
  const open = (inv) => setDetail({ id: inv.id, ref: inv.invoiceRef });

  // ── Figures ──────────────────────────────────────────────────────────────
  const stats = statsQuery.data?.stats;
  const figure = { loading: !can.ready || statsQuery.isLoading, failed: statsQuery.isError };
  const figures = !can.stats ? null : statsQuery.isError && isRefused(statsQuery.error) ? (
    <QueryFailed inline query={statsQuery} what="the invoice totals" right="invoices.view" />
  ) : (
    <div className="i-stat-row" data-testid="invoice-figures">
      <StatCard testId="invoice-stat-draft" label="Drafts" icon={FileText} value={fmtCount(stats?.draft)} hint="Not sent yet" {...figure} />
      <StatCard testId="invoice-stat-sent" label="Sent" icon={Send} tone="hold" value={fmtCount(stats?.sent)} hint="Waiting to be paid" {...figure} />
      <StatCard testId="invoice-stat-paid" label="Paid" icon={CheckCircle2} tone="go" value={fmtCount(stats?.paid)} {...figure} />
      <StatCard testId="invoice-stat-voided" label="Voided" icon={Ban} value={fmtCount(stats?.voided)} {...figure} />
      <StatCard
        testId="invoice-stat-revenue" label="USDC revenue" icon={Receipt} value={fmtDollar(stats?.totalRevenueUsdc)}
        hint="Paid invoices billed in USDC. Cedi invoices are not counted here." {...figure}
      />
    </div>
  );

  // ── The list, or why there is none ───────────────────────────────────────
  let body;
  if (can.isAdminView) {
    body = <OwnerOnlyRefusal label="The invoice feed" testId="invoices-owner-only" />;
  } else if (!can.ready) {
    body = <ListSkeleton />;
  } else if (!can.read) {
    body = <QueryFailed testId="invoices-refused" error={REFUSED} what="the invoices" right={READ_RIGHTS} />;
  } else if (tab === 'RECURRING') {
    body = <RecurringInvoicesPanel canManage={can.manage} onOpen={open} />;
  } else if (listQuery.isLoading) {
    body = <ListSkeleton />;
  } else if (listQuery.isError) {
    body = <Card glow={false}><QueryFailed testId="invoices-failed" query={listQuery} what="the invoices" right={READ_RIGHTS} /></Card>;
  } else if (rows.length === 0) {
    const label = statusOf(tab).label.toLowerCase();
    body = (
      <Card glow={false}>
        <Empty
          icon={Receipt}
          title={tab === 'ALL' ? 'No invoices yet' : `No ${label} invoices`}
          body={tab === 'ALL' ? 'Bill a customer by their AZM ID. They get the invoice in their Azaman app.' : EMPTY_TAB[tab]}
          action={tab === 'ALL' && can.manage ? <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New invoice</Button> : null}
        />
      </Card>
    );
  } else if (visible.length === 0) {
    body = (
      <Card glow={false}>
        <Empty icon={Search} title={`No invoice matches "${search.trim()}"`} body="The search looks at the invoice reference and the customer's username." />
      </Card>
    );
  } else {
    body = (
      <Card flush glow={false}>
        <div style={{ overflowX: 'auto' }}>
          <table className="i-table" data-testid="invoice-table">
            <thead>
              <tr>
                {selectable && (
                  <th style={{ width: 36 }}>
                    <input type="checkbox" aria-label="Select every invoice shown" checked={allVisibleSelected} onChange={(e) => toggleAll(e.target.checked)} />
                  </th>
                )}
                <th>Invoice</th>
                <th>Status</th>
                <th data-numeric>Bill total</th>
                <th>When</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((inv) => {
                const status = statusOf(inv.status);
                const voided = inv.status === 'VOIDED';
                const when = whenLine(inv);
                const place = [inv.location?.label, inv.table?.label].filter(Boolean).join(', ');
                const isSelected = selectedIds.includes(inv.id);
                return (
                  <tr key={inv.id} data-selected={isSelected || undefined} data-testid="invoice-row">
                    {selectable && (
                      <td><input type="checkbox" aria-label={`Select ${inv.invoiceRef}`} checked={isSelected} onChange={(e) => toggle(inv.id, e.target.checked)} /></td>
                    )}
                    <td style={{ paddingTop: 8, paddingBottom: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ font: '620 13px/1.3 var(--mono)', color: voided ? 'var(--text-3)' : 'var(--text)' }}>{inv.invoiceRef}</span>
                        {inv.isRecurring && <Tag tone="cool">Repeats</Tag>}
                      </div>
                      <div style={{ font: '400 12px/1.35 var(--font)', color: 'var(--text-3)', overflowWrap: 'anywhere' }}>
                        {inv.customer?.username || 'A customer'}{place ? ` · ${place}` : ''}
                      </div>
                    </td>
                    <td><Tag tone={status.tone}>{status.label}</Tag></td>
                    <td data-numeric style={voided ? { color: 'var(--text-3)', textDecoration: 'line-through' } : undefined}>
                      {showMoney(invoiceMoney(inv, 'billTotal'))}
                    </td>
                    <td style={{ font: '400 12px/1.35 var(--font)', color: when.color, whiteSpace: 'nowrap' }} title={`Created ${formatDateTime(inv.createdAt)}`}>{when.words}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                        <Button size="xs" variant="ghost" icon={Eye} aria-label={`View ${inv.invoiceRef}`} onClick={() => open(inv)}>View</Button>
                        <Button size="xs" variant="ghost" iconOnly icon={Download} aria-label={`Download the PDF of ${inv.invoiceRef}`} title="Download PDF" onClick={() => printInvoice(inv)} />
                        {can.manage && canEmail(inv) && (
                          <Button size="xs" variant="ghost" iconOnly icon={Mail} aria-label={`Email ${inv.invoiceRef}`} title="Email" onClick={() => setEmailing(inv)} />
                        )}
                        {can.void && canVoid(inv) && (
                          <Button size="xs" variant="ghost" iconOnly icon={Ban} aria-label={`Void ${inv.invoiceRef}`} title="Void" style={{ color: 'var(--stop)' }} onClick={() => setVoiding([inv])} />
                        )}
                        {can.manage && canSend(inv) && (
                          <Button size="xs" icon={Send} aria-label={`Send ${inv.invoiceRef}`} busy={sendMut.isPending && sendMut.variables?.length === 1 && sendMut.variables[0].id === inv.id} onClick={() => act.send([inv])}>Send</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {listQuery.data && !listQuery.data.complete && (
          <div style={{ padding: '10px 14px', borderTop: '1px solid var(--line)', font: '400 12.5px/1.45 var(--font)', color: 'var(--text-3)' }}>
            Showing the newest {rows.length} invoices. Older ones are not loaded here, and the search does not reach them.
          </div>
        )}
        <BulkBar
          count={selected.length}
          onClear={() => setSelectedIds([])}
          actions={(
            <>
              {selectedDrafts.length > 0 && (
                <Button size="xs" icon={Send} busy={sendMut.isPending} onClick={async () => { await act.send(selectedDrafts); setSelectedIds([]); }}>
                  Send {selectedDrafts.length} draft{selectedDrafts.length === 1 ? '' : 's'}
                </Button>
              )}
              {selectedVoidable.length > 0 && (
                <Button size="xs" variant="danger" icon={Ban} onClick={() => setVoiding(selectedVoidable)}>
                  Void {selectedVoidable.length}
                </Button>
              )}
            </>
          )}
        />
      </Card>
    );
  }

  const headActions = (can.presets || can.manage) ? (
    <>
      {can.presets && (
        <Button variant="outline" icon={Percent} aria-expanded={presetsOpen} onClick={() => setPresetsOpen((v) => !v)}>Tax presets</Button>
      )}
      {can.manage && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New invoice</Button>}
    </>
  ) : null;

  return (
    <div data-testid="invoices-page" style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
      <PageHead
        title="Invoices"
        lede="Bill customers through their Azaman app, and keep track of what is sent, paid and voided."
        actions={headActions}
      />

      {figures}

      {presetsOpen && can.presets && <TaxPresetsPanel canWrite={can.presets} />}

      {!can.isAdminView && can.ready && can.read && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <Tabs label="Which invoices" value={tab} onValueChange={(v) => { setTab(v); setSelectedIds([]); }} options={TABS} />
          {tab !== 'RECURRING' && (
            <div style={{ flex: '0 1 300px', minWidth: 200 }}>
              <Input icon={Search} aria-label="Search invoices" placeholder="Search by reference or customer" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          )}
        </div>
      )}

      {body}

      {creating && (
        <CreateInvoiceDialog
          onClose={() => setCreating(false)}
          onSaved={(invoice) => { setCreating(false); refresh(); setDetail({ id: invoice.id, ref: invoice.invoiceRef }); }}
        />
      )}

      <InvoiceDetailDialog target={detail} onClose={() => setDetail(null)} rights={can} act={act} onPdf={printInvoice} />

      <Dialog open={Boolean(voiding)} onClose={() => { if (!voidMut.isPending) setVoiding(null); }} title={voiding && voiding.length > 1 ? 'Void these invoices?' : 'Void this invoice?'} width={440}>
        {voiding && (
          <VoidConfirm
            refs={voiding.map((inv) => inv.invoiceRef)}
            busy={voidMut.isPending}
            onCancel={() => setVoiding(null)}
            onConfirm={async () => { await act.void(voiding); setVoiding(null); setSelectedIds([]); }}
          />
        )}
      </Dialog>

      <Dialog open={Boolean(emailing)} onClose={() => { if (!emailMut.isPending) setEmailing(null); }} title={emailing ? `Email ${emailing.invoiceRef}` : 'Email invoice'} width={460}>
        {emailing && (
          <EmailForm
            busy={emailMut.isPending}
            onCancel={() => setEmailing(null)}
            onSend={async (email) => { const result = await act.email(emailing.id, email); if (result.ok) setEmailing(null); }}
          />
        )}
      </Dialog>
    </div>
  );
}
