import { useRef, useState } from 'react';
import { Button, Input } from '@/components/instrument';
import { amendedNote, canReviewInstructions, instructionLimit, singleLine } from '@/lib/kitchenInstructions';

const tap = { minHeight: 48 };

// The full ticket note stays visible in both views, including for read-only staff.
export default function KitchenInstructions({ ticket, options }) {
  const pending = ticket.needsInstructionReview === true;
  const note = typeof ticket.specialInstructions === 'string' ? ticket.specialInstructions : '';
  const canChange = options?.enabled && options.manage && canReviewInstructions(ticket, options.businessId);
  const canAdd = canChange && ticket.needsInstructionReview === false;
  const canRead = canChange && pending && note.trim() && note.length <= instructionLimit;
  if (!pending && !canAdd && !note) return null;
  return (
    <div style={{ display: 'grid', gap: 8, padding: '0 14px 10px', overflowWrap: 'anywhere' }}>
      {pending && <strong role="alert">Instructions changed. Pause and read the update.</strong>}
      {note && <div style={{ whiteSpace: 'pre-wrap', font: 'italic 400 14px/1.45 var(--font)', color: 'var(--text)' }}>“{note}”</div>}
      {pending && !canRead && <span className="i-small">Ask the kitchen lead to check this ticket.</span>}
      {(canRead || canAdd) && (
        <InstructionForm key={JSON.stringify([options.businessId, ticket.locationId, ticket.id, pending])}
          ticket={ticket} options={options} pending={pending} />
      )}
    </div>
  );
}

function InstructionForm({ ticket, options, pending }) {
  const [draft, setDraft] = useState(null);
  const submitting = useRef(false);
  const label = ticket.ticketNumber ?? '—';
  const changed = draft && draft.version !== ticket.updatedAt;
  const remaining = instructionLimit - amendedNote(ticket, draft?.note || '').length;
  const valid = pending || (draft?.note.trim() && !changed && remaining >= 0 && singleLine(draft.note));
  const submit = async (event) => {
    event.preventDefault();
    if (!valid || options.busy || submitting.current) return;
    submitting.current = true;
    try {
      await options.change(ticket, pending, draft?.note);
    } finally {
      submitting.current = false;
      setDraft(null);
    }
  };
  if (pending) return (
    <Button style={tap} disabled={options.busy} aria-label={`I have read the update, ticket ${label}`} onClick={submit}>
      I have read the update
    </Button>
  );
  if (!draft) return remaining < 1
    ? <span className="i-small">Note full. Tell the kitchen directly about any changes.</span>
    : <Button variant="ghost" style={tap} disabled={options.busy} aria-label={`Add instruction, ticket ${label}`}
        onClick={() => setDraft({ version: ticket.updatedAt, note: '' })}>Add instruction</Button>;
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 8 }}>
      {changed ? <span role="alert">This ticket changed. Read it before adding a note.</span> : (
        <>
          <span className="i-small">Tell the kitchen directly about urgent changes, especially allergies.</span>
          <Input label="Additional instruction" aria-label={`Additional instruction, ticket ${label}`}
            autoComplete="off" style={tap} disabled={options.busy} value={draft.note}
            onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
          <span className="i-small">{!singleLine(draft.note) ? 'Use a single line without tabs.'
            : remaining < 0 ? `Remove ${-remaining} characters` : `${remaining} characters left`}</span>
          <Button type="submit" style={tap} disabled={!valid || options.busy}>Send update</Button>
        </>
      )}
      <Button type="button" variant="ghost" style={tap} disabled={options.busy} onClick={() => setDraft(null)}>
        {changed ? 'Review ticket' : 'Cancel'}
      </Button>
    </form>
  );
}
