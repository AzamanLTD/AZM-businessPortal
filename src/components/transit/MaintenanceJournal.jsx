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
 * A quote or a completion can carry one private receipt picture, attached after the entry is written
 * and never overwritten, so the picture is shown and confirmed before it is sent
 * (.../journal/:revision/receipt, the same right; the server refuses an admin looking in).
 *   - a receipt attached to the wrong entry is corrected by the owner (.../receipt/correction): the
 *     right picture and a reason are added, bound to the version that was open on the screen. The
 *     earlier pictures stay, for the owner to open, and no amount, decision or journal version moves
 *   - the picture lives only in this dialog's state while it is on the screen: never in the query
 *     cache, storage, a log or a web address
 *   - "attached" is said only on the server's word; when its answer is lost the journal is read again
 * Every amount is cedis exactly as typed or as sent. A missing amount is a dash, never 0.
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { transitOpsApi } from '@/lib/marketplaceApi';
import { Button, Dialog, Input, Skel, Tag, Textarea } from '@/components/instrument';
import { ReceiptText, Upload } from '@/components/icons';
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
const RECEIPT_TYPES = ['image/jpeg', 'image/png'];
const RECEIPT_MAX = 3 * 1024 * 1024;
const PICTURE = { display: 'block', maxWidth: '100%', height: 'auto', borderRadius: 12, border: '1px solid var(--line)' };
const FOOT = { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 };

/** The journal in an answer, or an error when it is not this record's journal in the known shape. */
function readJournal(answer, recordId) {
  const j = answer?.journal;
  const known = j && j.recordId === recordId && Number.isInteger(j.version) && typeof j.owner === 'boolean'
    && Object.hasOwn(STATUS, j.status) && Array.isArray(j.events);
  if (!known) throw new Error('The server answered the journal in a shape this page does not know.');
  return j;
}

/** The picture in an answer as a data address, or an error when it is not this entry's receipt. */
function readReceipt(answer, revision) {
  const known = answer?.success === true && answer.revision === revision && RECEIPT_TYPES.includes(answer.mime)
    && typeof answer.image === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(answer.image);
  if (!known) throw new Error('unknown receipt shape');
  return {
    revision, src: `data:${answer.mime};base64,${answer.image}`,
    version: Number.isInteger(answer.version) && answer.version > 0 ? answer.version : null, // null: a server without corrections
  };
}
const mayCarryReceipt = (ev) => (ev.action === 'QUOTE' || ev.action === 'COMPLETE') && Number.isInteger(ev.revision) && ev.revision > 0;

export default function MaintenanceJournal({ record, onClose, onChanged }) {
  const qc = useQueryClient();
  const queryKey = ['transit-maintenance-journal', record.id];
  const [step, setStep] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const { isAdminView } = useAuth() || {};
  const picker = useRef(null);
  const pickFor = useRef(null);                               // { revision, corrects } the file picker was opened for
  const [picked, setPicked] = useState(null);                 // { revision, corrects, file, src }: chosen, not sent. corrects: the version that was open, or null for a first receipt
  const [reason, setReason] = useState('');                   // why the receipt is corrected
  const [opening, setOpening] = useState(null);               // { revision, version } being fetched, version null for the current one
  const [shown, setShown] = useState(null);                   // { revision, version, src }: the receipt on the screen
  const [receiptProblem, setReceiptProblem] = useState(null); // { revision, text }
  useEffect(() => () => { if (picked) URL.revokeObjectURL(picked.src); }, [picked]);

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

  // A picture waiting to be sent, unless someone else attached or corrected the receipt by now.
  const draft = picked && journal?.events.some((e) => e.revision === picked.revision
    && (picked.corrects === null ? e.hasReceipt === false : journal.owner && e.receiptVersion === picked.corrects)) ? picked : null;

  const choose = (next) => { setStep(next); setForm(BLANK); setProblem(''); setReceiptProblem(null); };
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

  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be chosen again
    if (!file || pickFor.current === null) return;
    const { revision, corrects } = pickFor.current;
    const refuse = (text) => { setPicked(null); setReceiptProblem({ revision, text }); };
    if (!RECEIPT_TYPES.includes(file.type)) { refuse('Choose a JPEG or PNG picture of the receipt.'); return; }
    if (file.size === 0) { refuse('This file is empty.'); return; }
    if (file.size > RECEIPT_MAX) { refuse('This picture is larger than 3 MB. Choose a smaller one.'); return; }
    setReceiptProblem(null);
    setReason('');
    setPicked({ revision, corrects, file, src: URL.createObjectURL(file) });
  };
  const askForPicture = (revision, corrects) => { pickFor.current = { revision, corrects }; picker.current?.click(); };

  const attach = async () => {
    if (busy || !draft) return;
    const { revision, corrects, file } = draft;
    const correcting = corrects !== null;
    if (correcting && !reason.trim()) { setReceiptProblem({ revision, text: 'Say why this receipt is being corrected.' }); return; }
    setBusy(true);
    setReceiptProblem(null);
    let refusal = null;
    let confirmed = false;
    try {
      const answer = correcting
        ? await transitOpsApi.correctMaintenanceReceipt(record.id, revision, { file, expectedVersion: corrects, reason: reason.trim() })
        : await transitOpsApi.attachMaintenanceReceipt(record.id, revision, file);
      confirmed = answer?.success === true && answer.revision === revision && answer.hasReceipt === true
        && (!correcting || answer.version === corrects + 1);
    } catch (err) {
      // Only a 4xx is a decision. After anything else the receipt may or may not have been kept.
      if (err?.statusCode >= 400 && err.statusCode < 500) refusal = serverSaid(err, 'The receipt was refused.');
    }
    if (confirmed) {
      toast.go(correcting ? 'Receipt corrected' : 'Receipt attached');
      setPicked(null);
      if (correcting) setShown(null); // what was open is no longer the current receipt
    }
    const read = await journalQ.refetch();
    if (!confirmed) {
      const there = read.data?.events.some((e) => e.revision === revision
        && (correcting ? e.receiptVersion > corrects : e.hasReceipt === true));
      let text = correcting
        ? 'The correction could not be confirmed, and the journal does not show it. You can try again.'
        : 'The receipt could not be confirmed, and the journal does not show one here. You can try again.';
      if (refusal) text = refusal;
      else if (read.isError) text = `It is not known whether the receipt was ${correcting ? 'corrected' : 'attached'}. Read the journal again before you try once more.`;
      else if (there) {
        text = correcting
          ? 'The answer was lost, but this receipt has been corrected now. View it to check that it is the right one.'
          : 'The answer was lost, but this entry has a receipt now. View it to check that it is the right one.';
      }
      setReceiptProblem({ revision, text });
    }
    setBusy(false);
  };

  const view = async (ev, version = null) => {
    const { revision } = ev;
    setShown(null);
    setReceiptProblem(null);
    setOpening({ revision, version });
    try {
      const receipt = readReceipt(await transitOpsApi.maintenanceReceipt(record.id, revision, version), revision);
      if (version !== null && receipt.version !== version) throw new Error('another version was answered');
      // Corrected since the journal was read: read it again, so the picture stands beside its own history.
      if (version === null && receipt.version !== null && receipt.version !== ev.receiptVersion) await journalQ.refetch();
      setShown(receipt);
    } catch (err) {
      setReceiptProblem({ revision, text: err?.statusCode ? serverSaid(err, 'The receipt could not be opened.') : 'The receipt could not be opened just now.' });
    }
    setOpening(null);
  };

  const receiptOf = (ev) => {
    if (isAdminView || !mayCarryReceipt(ev)) return null;
    const { revision } = ev;
    const what = `${EVENT[ev.action].toLowerCase()} ${when(ev.at)}, ${ghs(ev.amountGhs)}`;
    const onScreen = ev.hasReceipt === true && shown?.revision === revision ? shown : null;
    const earlier = onScreen !== null && onScreen.version !== null && onScreen.version < ev.receiptVersion;
    const isShown = onScreen !== null && !earlier;
    const corrections = Array.isArray(ev.receiptCorrections) ? ev.receiptCorrections : [];
    const correcting = draft?.revision === revision && draft.corrects !== null;
    return (
      <div style={{ display: 'grid', justifyItems: 'start', gap: 8, marginTop: 8 }}>
        {ev.hasReceipt === true && (
          <Button
            size="sm" variant="ghost" icon={ReceiptText} busy={opening?.revision === revision && opening.version === null} disabled={busy || opening !== null}
            aria-expanded={isShown} aria-label={`${isShown ? 'Hide' : 'View'} receipt: ${what}`}
            onClick={() => (isShown ? setShown(null) : view(ev))}
          >
            {isShown ? 'Hide receipt' : 'View receipt'}
          </Button>
        )}
        {ev.hasReceipt === false && !open && !draft && (
          <Button
            size="sm" variant="ghost" icon={Upload} disabled={busy || journalQ.isFetching} aria-label={`Attach receipt: ${what}`}
            onClick={() => askForPicture(revision, null)}
          >
            Attach receipt
          </Button>
        )}
        {receiptProblem?.revision === revision && <FormProblem>{receiptProblem.text}</FormProblem>}
        {onScreen && (
          <img
            src={shown.src} alt={`${earlier ? `Earlier receipt ${shown.version}` : 'Receipt'}: ${what}`} style={PICTURE}
            onError={() => { setShown(null); setReceiptProblem({ revision, text: 'The receipt was received but this browser could not show it.' }); }}
          />
        )}
        {/* Offered only beside the current receipt itself, and bound to the version of that picture. */}
        {isShown && journal.owner && shown.version !== null && shown.version === ev.receiptVersion && !open && !draft && (
          <Button
            size="sm" variant="ghost" icon={Upload} disabled={busy || journalQ.isFetching} aria-label={`Correct receipt: ${what}`}
            onClick={() => askForPicture(revision, shown.version)}
          >
            Correct this receipt
          </Button>
        )}
        {corrections.map((c) => (
          <div key={c.version} style={{ display: 'grid', justifyItems: 'start', gap: 4 }}>
            <div className="i-row__meta">Receipt corrected by {c.actor || 'Unknown person'}, {when(c.at)}</div>
            <div className="i-text" style={{ overflowWrap: 'anywhere' }}>{c.reason}</div>
            {journal.owner && (
              <Button
                size="sm" variant="ghost" icon={ReceiptText} disabled={busy || opening !== null}
                busy={opening?.revision === revision && opening.version === c.version - 1}
                aria-expanded={earlier && shown.version === c.version - 1}
                aria-label={`${earlier && shown.version === c.version - 1 ? 'Hide' : 'View'} earlier receipt ${c.version - 1}: ${what}`}
                onClick={() => (earlier && shown.version === c.version - 1 ? setShown(null) : view(ev, c.version - 1))}
              >
                {earlier && shown.version === c.version - 1 ? 'Hide earlier receipt' : 'View earlier receipt'}
              </Button>
            )}
          </div>
        ))}
        {draft?.revision === revision && (
          <>
            <img
              src={draft.src} alt="The receipt you chose" style={{ ...PICTURE, maxHeight: 320 }}
              onError={() => { setPicked(null); setReceiptProblem({ revision, text: 'This file could not be read as a picture. Choose another.' }); }}
            />
            <p className="i-small" style={{ margin: 0 }}>
              {correcting
                ? 'Check that it can be read. The earlier receipt, your name and the reason stay in the journal. The amount and any approval do not change.'
                : 'Check that it can be read. Once attached, a receipt cannot be replaced or removed. If it is the wrong one, only the owner can add a correction.'}
            </p>
            {correcting && <Textarea label="Reason for the correction" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
            <div style={{ ...FOOT, justifyContent: 'flex-start' }}>
              <Button size="sm" variant="primary" busy={busy} disabled={journalQ.isFetching} onClick={attach}>{correcting ? 'Save correction' : 'Attach this receipt'}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setPicked(null); setReceiptProblem(null); }}>Discard</Button>
            </div>
          </>
        )}
      </div>
    );
  };

  const content = () => {
    if (journalQ.isLoading) return <Skel style={{ height: 160 }} />;
    // Nothing is decided on a journal that could not be read again.
    if (journalQ.isError) {
      return (
        <>
          {receiptProblem && <FormProblem>{receiptProblem.text}</FormProblem>}
          <LoadFailed query={journalQ} subject="the journal" inline unavailable />
        </>
      );
    }
    const status = STATUS[journal.status];
    return (
      <>
        <dl className="i-kv" style={{ gridTemplateColumns: 'minmax(96px, max-content) 1fr', gap: '8px 16px' }}>
          <dt>State</dt>
          <dd><Tag tone={status.tone} mark={status.mark}>{status.label}</Tag></dd>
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
                    {receiptOf(ev)}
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
        ) : !draft && (
          <div style={FOOT}>
            {steps.map((k) => (
              <Button key={k} variant={k === 'APPROVE' ? 'primary' : undefined} disabled={busy || journalQ.isFetching} onClick={() => choose(k)}>{STEPS[k].label}</Button>
            ))}
          </div>
        )}
      </>
    );
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} title="Service journal" width={shown ? 860 : 520}>
      <div style={{ display: 'grid', gap: 16, maxHeight: '72vh', overflowY: 'auto' }}>
        <div>
          <div className="i-row__title">{record.description}</div>
          <div className="i-row__meta">{[vehicleName(record.vehicle), record.vehicle?.licensePlate].filter(Boolean).join(', ')}</div>
        </div>
        {content()}
        <input ref={picker} type="file" accept={RECEIPT_TYPES.join(',')} onChange={pick} aria-label="Receipt picture" hidden />
        <div style={FOOT}><Button variant="ghost" disabled={busy} onClick={onClose}>Close</Button></div>
      </div>
    </Dialog>
  );
}
