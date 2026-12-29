import { useRef, useState } from 'react';
import { Button, Input } from '@/components/instrument';
import { canEstimate, estimatedReadyAt, readyTime, validMinutes } from '@/lib/kitchenEstimate';

const tap = { minHeight: 48 };

export default function KitchenEstimate({ ticket, options }) {
  if (!options?.businessId || ticket.businessProfileId !== options.businessId) return null;
  const ready = estimatedReadyAt(ticket);
  const editable = options.manage && canEstimate(ticket, options.businessId);
  if (!ready && !editable) return null;
  return (
    <div style={{ padding: '0 14px 10px', display: 'grid', gap: 6 }}>
      {ready && <span className="i-small">Estimated ready · <time dateTime={ready.toISOString()}>{readyTime(ready)}</time></span>}
      {editable && (
        <EstimateForm key={JSON.stringify([options.businessId, ticket.locationId, ticket.id])}
          ticket={ticket} options={options} />
      )}
    </div>
  );
}

function EstimateForm({ ticket, options }) {
  const [draft, setDraft] = useState(null);
  const submitting = useRef(false);
  const label = ticket.ticketNumber ?? '—';
  const changed = draft && draft.version !== ticket.updatedAt;
  const busy = options.busy;
  if (!draft) {
    return (
      <Button variant="ghost" style={tap} disabled={busy}
        aria-label={`Set ready time, ticket ${label}`}
        onClick={() => setDraft({ version: ticket.updatedAt, minutes: '' })}>
        Set ready time
      </Button>
    );
  }
  const valid = /^\d{1,3}$/.test(draft.minutes) && validMinutes(Number(draft.minutes));
  const submit = async (event) => {
    event.preventDefault();
    if (!valid || changed || busy || submitting.current) return;
    submitting.current = true;
    try {
      await options.send(ticket, Number(draft.minutes));
    } finally {
      submitting.current = false;
      setDraft(null);
    }
  };
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 8 }}>
      {changed ? <span role="alert">This ticket changed. Review it before setting another time.</span> : (
        <>
          <label className="i-small">
            Minutes from now (1–180)
            <Input aria-label={`Minutes from now, ticket ${label}`} style={tap} inputMode="numeric"
              disabled={busy} value={draft.minutes} onChange={(event) => setDraft({ ...draft, minutes: event.target.value })} />
          </label>
          <span className="i-small">The assigned waiter will see this estimate.</span>
          <Button type="submit" style={tap} disabled={!valid || busy}>Send estimate</Button>
        </>
      )}
      <Button type="button" variant="ghost" style={tap} disabled={busy} onClick={() => setDraft(null)}>
        {changed ? 'Review ticket' : 'Cancel'}
      </Button>
    </form>
  );
}
