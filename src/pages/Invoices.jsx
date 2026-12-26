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
 *                                          totalRevenueUsdc, totalRevenueGhs } }; invoices.view. Paid
 *                                          invoices as one cedi figure: the cedi invoices' total as it
 *                                          is, the others' at the server rate, marked ≈ when any is.
 *                                          `waiting` { count, ghs, late, lateGhs }: still to be paid.
 *   POST .../:id/send, /email, /remind     invoices.manage
 *   POST .../:id/void                      invoices.void; no reason is read or kept
 *
 * The states are InvoiceStatus: DRAFT, SENT, PAID, VOIDED. A cedi invoice
 * (`currency: 'GHS'`) is shown in cedis as it is; every other amount is
 * shown as its cedi value at the server rate, marked ≈ (src/lib/cedi.js).
 *
 * In admin view the invoice feed is the owner's and is never asked for; the
 * figures are open to an admin and are shown.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban, Download, FileText, Mail, Percent, Plus, Receipt, Search, Send,
} from '@/components/icons';

import { useAuth } from '@/lib/AuthContext';
import { invoices as invoicesApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { generateInvoicePDF } from '@/lib/invoicePdf';
import {
  BulkBar, Button, Card, Dialog, Empty, PageHead, Skel, StatCard, Tag,
} from '@/components/instrument';
import { Do, Dots, Find, Over, Pair, Row, Rows, Says, Stands, Which, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import { formatDateTime, shortDay } from '@/lib/utils';
import { fmtCedi, fmtCount, invoiceMoney, showMoney } from '@/lib/commerceMoney';
import { useCediRate } from '@/lib/CediRate';
import { RATE_UNAVAILABLE, cediFigure, showCedi } from '@/lib/cedi';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import QueryFailed, { isRefused } from '@/components/commerce/QueryFailed';
import CreateInvoiceDialog from '@/components/commerce/CreateInvoiceDialog';
import InvoiceDetailDialog from '@/components/commerce/InvoiceDetailDialog';
import TaxPresetsPanel from '@/components/commerce/TaxPresetsPanel';
import RecurringInvoicesPanel from '@/components/commerce/RecurringInvoicesPanel';
import { EmailForm, VoidConfirm } from '@/components/commerce/InvoiceActions';
import { useInvoiceRights } from '@/components/commerce/useInvoiceRights';
import {
  READ_RIGHTS, TABS, canEmail, canSend, canVoid, dueOf, statusOf, wholeInvoiceList, whyFailed,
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

/** The word for how it stands, when its status alone does not say it, and the day that goes with it. */
function standsOf(inv) {
  if (inv.status === 'PAID') return [null, inv.paidAt ? shortDay(inv.paidAt) : null];
  if (inv.status === 'VOIDED') return [null, inv.voidedAt ? shortDay(inv.voidedAt) : null];
  const due = dueOf(inv);
  if (due) return [due.late ? 'Late' : null, `${due.late ? 'Was due' : 'Pay by'} ${shortDay(due.day)}`];
  return [null, inv.status === 'SENT' && inv.sentAt ? shortDay(inv.sentAt) : `Made ${shortDay(inv.createdAt)}`];
}

function ListSkeleton() {
  return (
    <Card>
      <div style={{ display: 'grid', gap: 12, padding: 20 }} data-testid="invoices-loading">
        {[0, 1, 2, 3, 4].map((i) => <Skel key={i} h={40} />)}
      </div>
    </Card>
  );
}

export default function Invoices() {
  const qc = useQueryClient();
  const { bizProfile } = useAuth() || {};
  const can = useInvoiceRights();
  const { rate } = useCediRate();

  const [tab, setTab] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [creating, setCreating] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [detail, setDetail] = useState(null); // { id, ref }
  // Opened from somewhere else (a payment, a notice): /invoices?invoice=<id>.
  const [params, setParams] = useSearchParams();
  const asked = params.get('invoice');
  useEffect(() => { if (asked) setDetail({ id: asked, ref: null }); }, [asked]);
  const closeDetail = () => { setDetail(null); if (asked) setParams({}, { replace: true }); };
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

  // Paid to the shop directly, taking that back, and asking once more. The page
  // waits for the invoice to be read again before it says so: the stamp follows
  // the server.
  const settlePaid = async (call, done, failed) => {
    try {
      await call();
      await qc.invalidateQueries({ queryKey: ['biz-invoice'] });
      toast.go(done);
      return { ok: true };
    } catch (error) {
      toast.stop(failed, { description: whyFailed(error) });
      return { ok: false };
    } finally { refresh(); }
  };
  act.markPaid = (inv, paid) => settlePaid(() => invoicesApi.markPaid(inv.id, paid), `${inv.invoiceRef} is marked as paid.`, 'The invoice was not marked as paid');
  act.remind = (inv) => settlePaid(() => invoicesApi.remind(inv.id), `${inv.customer?.username || 'The customer'} is reminded of ${inv.invoiceRef}.`, 'No reminder was sent');
  act.undoPaid = (inv) => settlePaid(() => invoicesApi.undoPaid(inv.id), `${inv.invoiceRef} is waiting to be paid again.`, 'The paid mark was not taken back');

  // The PDF is made here, from the invoice in full (the list has no lines).
  const printInvoice = async (invoice) => {
    try {
      const full = invoice.lineItems ? invoice : (await invoicesApi.get(invoice.id))?.invoice;
      if (!full) throw new Error('The invoice could not be loaded.');
      if (generateInvoicePDF(full, bizProfile || {}, { rate }) === false) {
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
  const waiting = stats?.waiting?.count > 0 ? stats.waiting : null;
  const paidFigure = cediFigure({ ghs: stats?.totalRevenueGhs ?? null, usdc: stats?.totalRevenueUsdc ?? null }, rate);
  // How many of each, beside its name; nothing where the server did not say.
  const countOf = { DRAFT: stats?.draft, SENT: stats?.sent, PAID: stats?.paid, VOIDED: stats?.voided };
  const figures = !can.stats ? null : statsQuery.isError && isRefused(statsQuery.error) ? (
    <QueryFailed inline query={statsQuery} what="the invoice totals" right="invoices.view" />
  ) : (
    <div className="i-stat-row" data-testid="invoice-figures">
      <StatCard
        testId="invoice-stat-revenue" label="Paid invoices" icon={Receipt} subject="money" value={showCedi(paidFigure)}
        hint={paidFigure.unavailable ? `${RATE_UNAVAILABLE}. Shown once the rate is back.` : 'Every paid invoice, in cedis'} {...figure}
      />
      <StatCard testId="invoice-stat-sent" label="Waiting to be paid" icon={Send} subject="wait" value={fmtCount(stats?.sent)}
        hint={waiting ? `${fmtCedi(waiting.ghs)} to be paid${waiting.late ? `, ${waiting.late} late` : ''}` : stats?.sent === 0 ? 'Nobody owes you on an invoice' : 'Sent, and not paid yet'} {...figure} />
      <StatCard testId="invoice-stat-draft" label="Drafts" icon={FileText} value={fmtCount(stats?.draft)} hint="Not sent yet" {...figure} />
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
    body = <Card><QueryFailed testId="invoices-failed" query={listQuery} what="the invoices" right={READ_RIGHTS} /></Card>;
  } else if (rows.length === 0) {
    const label = statusOf(tab).label.toLowerCase();
    body = (
      <Card>
        <Empty
          icon={Receipt}
          title={tab === 'ALL' ? 'No invoices yet' : `No ${label} invoices`}
          body={tab === 'ALL' ? 'Bill somebody you have dealt with, or anybody by their AZM ID. They get the invoice in their Azaman app.' : EMPTY_TAB[tab]}
          action={tab === 'ALL' && can.manage ? <Button icon={Plus} onClick={() => setCreating(true)}>Create an invoice</Button> : null}
        />
      </Card>
    );
  } else if (visible.length === 0) {
    body = (
      <Card>
        <Empty icon={Search} title={`No invoice matches "${search.trim()}"`} body="The search looks at the invoice reference and the customer's username." />
      </Card>
    );
  } else {
    body = (
      <div className="i-stack" style={{ gap: 10 }}>
        <Rows name="Invoices" testId="invoice-table" head={[
          selectable ? <label key="all" className="rw-all"><input type="checkbox" aria-label="Select every invoice shown" checked={allVisibleSelected} onChange={(e) => toggleAll(e.target.checked)} />Customer</label> : 'Customer',
          'Bill total', 'How it stands', '',
        ]}>
          {visible.map((inv) => {
            const status = statusOf(inv.status);
            const [stands, day] = standsOf(inv);
            const place = [inv.location?.label, inv.table?.label].filter(Boolean).join(', ');
            const picked = selectedIds.includes(inv.id);
            return (
              <Row key={inv.id} testId="invoice-row" picked={picked} quiet={inv.status === 'VOIDED'} onOpen={() => open(inv)}>
                <Who
                  name={inv.customer?.username || 'A customer'} onOpen={() => open(inv)} openLabel={`View ${inv.invoiceRef}, ${inv.customer?.username || 'a customer'}`} detail={[inv.invoiceRef, place].filter(Boolean).join(' · ')}
                  after={inv.isRecurring ? <Tag tone="cool">Repeats</Tag> : null}
                  pick={selectable ? <label className="rw-pick"><input type="checkbox" aria-label={`Select ${inv.invoiceRef}`} checked={picked} onChange={(e) => toggle(inv.id, e.target.checked)} /></label> : null}
                />
                <Pair figure main={showMoney(invoiceMoney(inv, 'billTotal'), rate)} />
                <Pair main={<Stands tone={stands ? 'stop' : inv.status === 'VOIDED' ? undefined : status.tone}>{stands || status.label}</Stands>} sub={day} title={`Created ${formatDateTime(inv.createdAt)}`} />
                <Says>
                  {can.manage && canSend(inv) && (
                    <Do icon={Send} label={`Send ${inv.invoiceRef}`} disabled={sendMut.isPending} onClick={() => act.send([inv])}>Send</Do>
                  )}
                </Says>
                <Dots of={inv.invoiceRef} items={[
                  { label: 'Download the PDF', icon: Download, onClick: () => printInvoice(inv) },
                  can.manage && canEmail(inv) && { label: 'Email it', icon: Mail, onClick: () => setEmailing(inv) },
                  can.void && canVoid(inv) && { label: 'Void it', icon: Ban, danger: true, onClick: () => setVoiding([inv]) },
                ]} />
              </Row>
            );
          })}
        </Rows>
        {listQuery.data && !listQuery.data.complete && (
          <div className="i-small" style={{ padding: '0 6px' }}>
            Showing the newest {rows.length} invoices. Older ones are not loaded here, and the search does not reach them.
          </div>
        )}
        <BulkBar
          count={selected.length}
          onClear={() => setSelectedIds([])}
          actions={(
            <>
              {selectedDrafts.length > 0 && (
                <Button size="sm" icon={Send} busy={sendMut.isPending} onClick={async () => { await act.send(selectedDrafts); setSelectedIds([]); }}>
                  Send {selectedDrafts.length} draft{selectedDrafts.length === 1 ? '' : 's'}
                </Button>
              )}
              {selectedVoidable.length > 0 && (
                <Button size="sm" variant="danger" icon={Ban} onClick={() => setVoiding(selectedVoidable)}>
                  Void {selectedVoidable.length}
                </Button>
              )}
            </>
          )}
        />
      </div>
    );
  }

  const headActions = (can.presets || can.manage) ? (
    <>
      {can.presets && (
        <Button icon={Percent} aria-expanded={presetsOpen} onClick={() => setPresetsOpen((v) => !v)}>Tax presets</Button>
      )}
      {can.manage && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Create an invoice</Button>}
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
        <Over>
          <Which name="Which invoices" value={tab} onChange={(v) => { setTab(v); setSelectedIds([]); }} options={TABS.map((t) => ({ ...t, count: countOf[t.value], tone: t.value === 'SENT' ? 'wait' : undefined }))} />
          {tab !== 'RECURRING' && <Find name="Search invoices" placeholder="Reference or customer" value={search} onChange={setSearch} />}
        </Over>
      )}

      {body}

      {creating && (
        <CreateInvoiceDialog
          onClose={() => setCreating(false)}
          onSaved={(invoice) => { setCreating(false); refresh(); setDetail({ id: invoice.id, ref: invoice.invoiceRef }); }}
        />
      )}

      <InvoiceDetailDialog target={detail} onClose={closeDetail} rights={can} act={act} onPdf={printInvoice} />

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
