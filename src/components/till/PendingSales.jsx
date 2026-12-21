/**
 * Sales an older version of the till captured while offline and never sent.
 *
 * They live in this device's storage. The till no longer queues sales and
 * never sends these by itself: each is a record of something that happened
 * at a past price on a past day, and sending it now would record it as a
 * sale made today. They stay here, visible, until a person closes each one
 * with a note. Nothing is ever deleted.
 */
import {
  openOutboxItems, resolveOutboxItem, resolvedOutboxHistory,
} from '@/lib/posSaleOutcome';

export const OUTBOX_KEY = 'az_pos_outbox';
export const readOutbox = () => { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; } };
export const writeOutbox = (items) => localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));

/**
 * Every queued sale still open is parked for a person to resolve. An older
 * till only parked a sale after it had failed to send three times; with no
 * sending any more, they are all parked. Returns the items as stored after.
 */
export function parkQueuedSales() {
  const items = readOutbox();
  let changed = false;
  const parked = items.map((item) => {
    if (!openOutboxItems([item]).length || item.status === 'NEEDS_ATTENTION') return item;
    changed = true;
    return { ...item, status: 'NEEDS_ATTENTION', lastError: item.lastError || 'never sent' };
  });
  if (changed) writeOutbox(parked);
  return parked;
}

export function closeQueuedSale(id, note) {
  const next = resolveOutboxItem(readOutbox(), id, { note });
  writeOutbox(next);
  return next;
}

export function queuedSales(items) {
  return { open: openOutboxItems(items).filter((i) => i.status === 'NEEDS_ATTENTION'), history: resolvedOutboxHistory(items) };
}

// Unresolved queued sales stay visible and are resolved explicitly.
export function PendingSalesPanel({ items, onResolve, history }) {
  if ((!items || items.length === 0) && (!history || history.length === 0)) return null;
  const stuck = (items || []).filter((i) => i.status === 'NEEDS_ATTENTION');
  return (
    <div data-testid="pending-sales" role="region" aria-label="Queued sales that were never recorded"
      style={{ borderRadius: 'var(--r4)', border: '1px solid color-mix(in oklch, var(--hold) 45%, transparent)', background: 'var(--surface)', padding: 14 }}>
      <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--text)' }}>{stuck.length} queued sale(s) Azaman did not record</div>
      <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2, lineHeight: 1.45 }}>
        An older till saved these on this device while it was offline. They were never sent and are not sent now. Each is kept until you close it with a note.
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {stuck.map((i) => (
          <li key={i.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 12.5, color: 'var(--text-2)' }}>
            <span>
              {new Date(i.ts).toLocaleString('en-GH')} · {i.payload?.items?.length || 0} item(s) ·{' '}
              {i.lastError || 'not synced'}
            </span>
            <button type="button"
              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textDecoration: 'underline', color: 'var(--text)', fontSize: 12.5 }}
              onClick={() => {
                const note = window.prompt(
                  'Record why this queued sale is being closed. The sale and this note are kept.',
                  'Not an Azaman order — cash handled at the counter.',
                );
                if (note && note.trim()) onResolve(i.id, note.trim());
              }}>
              Resolve…
            </button>
          </li>
        ))}
      </ul>
      {history && history.length > 0 && (
        <details style={{ marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
          <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--text-2)' }}>
            Resolved history ({history.length}) — kept, never deleted
          </summary>
          <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {history.map((i) => (
              <li key={i.id} style={{ fontSize: 12, color: 'var(--text-3)' }}>
                {new Date(i.ts).toLocaleString('en-GH')} · {i.payload?.items?.length || 0} item(s) · resolved{' '}
                {new Date(i.resolvedAt).toLocaleString('en-GH')} — {i.resolvedNote}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
