/**
 * The journal of one service record: what a workshop quoted, what the owner said to it, and what
 * the work cost in the end.
 *
 * GET and POST /api/business-os/transit/fleet/maintenance/:id/journal (transit.maintenance.manage)
 * answer { success, journal: { recordId, version, owner, status, events, actualGhs } }.
 *   - a quote can be recorded while the record is open, quoted or declined
 *   - only the owner (`owner`, said by the server) approves or declines, and only a quote
 *   - it is completed from open or approved, with the actual cost (0 is a real answer)
 *   - every step carries the version that was on the screen; if someone else moved first the server
 *     refuses, and the journal is read again before anything more can be decided
 * Every amount is cedis exactly as typed or as sent. A missing amount is a dash, never 0.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { transitOpsApi } from '@/lib/marketplaceApi';
import { Button, Dialog, Input, Skel, Tag, Textarea } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { FormProblem, LoadFailed } from '@/components/transit/TransitBits';
import { cediAmount, ghs, humanize, serverSaid, vehicleName, when } from '@/lib/transitView';

const STATUS = {
  OPEN: { label: 'Open', tone: 'neutral' },
  QUOTED: { label: 'Waiting for approval', tone: 'hold' },
  APPROVED: { label: 'Quote approved', tone: 'go' },
  DECLINED: { label: 'Quote declined', tone: 'stop' },
  COMPLETED: { label: 'Completed', tone: 'go' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};
const EVENT = { QUOTE: 'Quote recorded', APPROVE: 'Quote approved', DECLINE: 'Quote declined', COMPLETE: 'Completed' };

const STEPS = {
  QUOTE: { label: 'Record a quote', submit: 'Save quote', done: 'Quote recorded', from: ['OPEN', 'QUOTED', 'DECLINED'] },
  APPROVE: { label: 'Approve quote', submit: 'Confirm approval', done: 'Quote approved', from: ['QUOTED'], ownerOnly: true },
  DECLINE: { label: 'Decline quote', submit: 'Confirm decline', done: 'Quote declined', from: ['QUOTED'], ownerOnly: true },
  COMPLETE: { label: 'Complete service', submit: 'Save and complete', done: 'Service completed', from: ['OPEN', 'APPROVED'] },
};
const stepsFor = (journal) => Object.keys(STEPS)
  .filter((k) => STEPS[k].from.includes(journal.status) && (!STEPS[k].ownerOnly || journal.owner));

const BLANK = { amountGhs: '', workshop: '', note: '' };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 };

/** The journal in an answer, or an error when it is not this record's journal in the known shape. */
function readJournal(answer, recordId) {
  const j = answer?.journal;
  const known = j && j.recordId === recordId && Number.isInteger(j.version) && typeof j.owner === 'boolean'
    && Object.hasOwn(STATUS, j.status) && Array.isArray(j.events);
  if (!known) throw new Error('The server answered the journal in a shape this page does not know.');
  return j;
}

export default function MaintenanceJournal({ record, onClose, onChanged }) {
  const qc = useQueryClient();
  const queryKey = ['transit-maintenance-journal', record.id];
  const [step, setStep] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const journalQ = useQuery({
    queryKey,
    queryFn: async () => readJournal(await transitOpsApi.maintenanceJournal(record.id), record.id),
    staleTime: 0,
    gcTime: 0,
  });
  const journal = journalQ.data;
  const steps = journal ? stepsFor(journal) : [];
  // A step the journal no longer allows (someone else moved first) is put away.
  const open = steps.includes(step) ? step : null;
  const lastQuote = journal?.events.findLast((e) => e.action === 'QUOTE');

  const choose = (next) => { setStep(next); setForm(BLANK); setProblem(''); };
  const type = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const body = { version: journal.version, action: open };
    if (open === 'QUOTE' || open === 'COMPLETE') {
      const allowZero = open === 'COMPLETE';
      body.amountGhs = cediAmount(form.amountGhs, { allowZero });
      if (body.amountGhs === null) {
        setProblem(allowZero
          ? 'The actual cost is an amount in cedis with at most two decimals. Enter 0 if nothing was charged.'
          : 'The quote is an amount in cedis, more than 0, with at most two decimals.');
        return;
      }
    }
    if (open === 'QUOTE') {
      body.workshop = form.workshop.trim();
      if (!body.workshop) { setProblem('Name the workshop that gave the quote.'); return; }
    }
    if (form.note.trim()) body.note = form.note.trim();

    setBusy(true);
    setProblem('');
    try {
      const saved = readJournal(await transitOpsApi.addToMaintenanceJournal(record.id, body), record.id);
      await qc.cancelQueries({ queryKey });
      qc.setQueryData(queryKey, saved);
      toast.go(STEPS[open].done);
      choose(null);
    } catch (err) {
      setProblem(serverSaid(err, 'The journal could not be updated.'));
      // Refused as out of date, or the outcome is not known: read what the server holds now.
      await journalQ.refetch();
    }
    onChanged?.();
    setBusy(false);
  };

  const content = () => {
    if (journalQ.isLoading) return <Skel style={{ height: 160 }} />;
    // Nothing is decided on a journal that could not be read again.
    if (journalQ.isError) return <LoadFailed query={journalQ} subject="the journal" inline unavailable />;
    const status = STATUS[journal.status];
    return (
      <>
        <dl className="i-kv" style={{ gridTemplateColumns: 'minmax(96px, max-content) 1fr', gap: '8px 16px' }}>
          <dt>State</dt>
          <dd><Tag tone={status.tone}>{status.label}</Tag></dd>
          <dt>Latest quote</dt>
          <dd>{lastQuote ? `${ghs(lastQuote.amountGhs)}${lastQuote.workshop ? `, ${lastQuote.workshop}` : ''}` : '—'}</dd>
          <dt>Actual cost</dt>
          <dd className="i-num">{ghs(journal.actualGhs)}</dd>
        </dl>

        {journal.events.length === 0
          ? <p className="i-muted" style={{ margin: 0 }}>Nothing is written in this journal.</p>
          : (
            <div className="i-rows">
              {journal.events.map((ev, i) => (
                <div key={`${ev.at}-${i}`} className="i-row" style={{ alignItems: 'flex-start' }}>
                  <div className="i-row__main">
                    <div className="i-row__title">{EVENT[ev.action] || humanize(ev.action)}</div>
                    <div className="i-row__meta">{ev.actor || 'Unknown person'}, {when(ev.at)}</div>
                    {ev.workshop && <div className="i-row__meta">{ev.workshop}</div>}
                    {ev.note && <div className="i-text" style={{ overflowWrap: 'anywhere' }}>{ev.note}</div>}
                  </div>
                  {(ev.action === 'QUOTE' || ev.action === 'COMPLETE') && <div className="i-row__end i-num">{ghs(ev.amountGhs)}</div>}
                </div>
              ))}
            </div>
          )}

        {journal.status === 'QUOTED' && !journal.owner && (
          <p className="i-small" style={{ margin: 0 }}>Only the owner can approve or decline this quote.</p>
        )}
        {problem && <FormProblem>{problem}</FormProblem>}

        {open ? (
          <form onSubmit={submit} style={{ display: 'grid', gap: 14 }} aria-label={STEPS[open].label}>
            {open === 'QUOTE' && (
              <>
                <Input label="Quote (GH₵)" inputMode="decimal" value={form.amountGhs} onChange={type('amountGhs')} />
                <Input label="Workshop" maxLength={120} value={form.workshop} onChange={type('workshop')} />
              </>
            )}
            {open === 'COMPLETE' && (
              <Input label="Actual cost (GH₵)" inputMode="decimal" hint="Enter 0 if nothing was charged." value={form.amountGhs} onChange={type('amountGhs')} />
            )}
            <Textarea label="Note (optional)" maxLength={300} value={form.note} onChange={type('note')} />
            <div style={FOOT}>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => choose(null)}>Back</Button>
              <Button type="submit" variant={open === 'DECLINE' ? 'danger' : 'primary'} busy={busy}>{STEPS[open].submit}</Button>
            </div>
          </form>
        ) : (
          <div style={FOOT}>
            {steps.map((k) => (
              <Button key={k} variant={k === 'APPROVE' ? 'primary' : undefined} disabled={journalQ.isFetching} onClick={() => choose(k)}>{STEPS[k].label}</Button>
            ))}
          </div>
        )}
      </>
    );
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} title="Service journal" width={520}>
      <div style={{ display: 'grid', gap: 16, maxHeight: '72vh', overflowY: 'auto' }}>
        <div>
          <div className="i-row__title">{record.description}</div>
          <div className="i-row__meta">{[vehicleName(record.vehicle), record.vehicle?.licensePlate].filter(Boolean).join(', ')}</div>
        </div>
        {content()}
        <div style={FOOT}><Button variant="ghost" disabled={busy} onClick={onClose}>Close</Button></div>
      </div>
    </Dialog>
  );
}
