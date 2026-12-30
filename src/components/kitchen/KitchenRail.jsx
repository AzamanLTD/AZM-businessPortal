/**
 * The kitchen rail: tickets hung on four rails, New, Cooking, Ready and Handed
 * over. A ticket is paper: white when it is fresh, cream once it is past half
 * its target time, amber when it is at or past it. Nothing flashes, nothing
 * moves by itself (so there is no motion to switch off).
 *
 * Tickets that are not in the kitchen yet (waiting for a waiter, or queued by
 * a hold) hang on a Waiting rail of their own, shown only when there are any.
 * Each says why it waits and has no button: the server refuses to move it on.
 *
 * The rail draws what the server answered and nothing else. A button asks the
 * server to move the ticket on; the ticket changes column when the answer
 * comes back and the board is read again, not before. A time the server did not
 * give shows as a dash.
 */
import { useEffect, useState } from 'react';
import KitchenEstimate from './KitchenEstimate';
import KitchenInstructions from './KitchenInstructions';
import { awaitingInstructions } from '@/lib/kitchenInstructions';
import { AlertTriangle, Clock } from '@/components/icons';

import { Button, Skel, Tag } from '@/components/instrument';
import { HANDED_OVER_MAX, moreHandedOver, railColumns, ticketAge, waitingTickets, WAITING } from '@/lib/kitchenBoard';

const PAPER = {
  fresh: { background: 'var(--surface)', border: 'var(--line)' },
  cream: { background: 'var(--surface-sunk)', border: 'var(--line-firm)' },
  // Late: the whole ticket takes the orange that says "waits" on the first page, and its words the dark ink that reads on it.
  amber: { background: '#ff9d73', border: '#ff9d73', '--surface': '#ffffff', '--surface-sunk': '#ffffff66', '--text': '#17181a', '--text-2': '#3a241a', '--text-3': '#4d3125', '--stop': '#17181a' },
};
const TONE_WORD = { cream: 'Past half its target time', amber: 'Over target time' };
const asWords = (s) => (typeof s === 'string' && s && !/[a-z]/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : s);

/** What can be done with a ticket that is not in the kitchen yet. */
export function WaitingSteps({ ticket, act, moving }) {
  const [sure, setSure] = useState(false);
  if (!act) return null;
  const wide = { width: '100%' };
  if (ticket.status === 'HELD') return act.release ? <Button size="lg" variant="primary" busy={moving} style={wide} onClick={() => act.release(ticket)}>Let it in</Button> : null;
  if (ticket.status !== 'PENDING' || !act.confirm) return null;
  if (sure) {
    return (
      <div style={{ display: 'grid', gap: 8 }}>
        <p className="i-small" style={{ margin: 0 }}>Say no? The dish comes off the tab and the guest sees it.</p>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button style={{ flex: 1 }} onClick={() => setSure(false)}>Back</Button>
          <Button variant="danger" busy={moving} style={{ flex: 1 }} onClick={() => act.decline(ticket)}>Take it off</Button>
        </div>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <Button size="lg" variant="primary" busy={moving} style={{ flex: '1 1 auto' }} onClick={() => act.confirm(ticket)} aria-label={`Send to kitchen, ticket ${ticket.ticketNumber}`}>Send to kitchen</Button>
      <Button size="lg" disabled={moving} style={{ flex: '1 0 auto' }} onClick={() => setSure(true)} aria-label={`Say no to ticket ${ticket.ticketNumber}`}>No</Button>
    </div>
  );
}

function RailTicket({ ticket, estimateOptions, instructionOptions, step, canMove, moving, onMove, now, isNew, act }) {
  const paused = awaitingInstructions(ticket, instructionOptions);
  const age = ticketAge(ticket, now);
  const { background, border, ...inks } = PAPER[age.tone];
  const items = ticket.items || [];
  const waiting = WAITING[ticket.status];
  const cooking = ticket.status === 'NEW' || ticket.status === 'PREPARING';
  return (
    <li
      data-testid={`rail-ticket-${ticket.id}`} data-tone={age.tone} data-new={isNew || undefined}
      style={{ ...(isNew ? { outline: '3px solid var(--accent)' } : {}), listStyle: 'none', borderRadius: 'var(--r4)', border: `1px solid ${border}`, background, ...inks, overflow: 'hidden' }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, padding: '12px 14px 8px' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <span className="i-num" style={{ font: '600 16px/1.2 var(--font)', color: 'var(--text-2)' }}>#{ticket.ticketNumber ?? '—'}</span>
            <span style={{ font: '600 16px/1.2 var(--font)', color: 'var(--text)' }}>{ticket.tableNumber || 'Bar / counter'}</span>
            {ticket.isRush && <Tag tone="stop">Rush</Tag>}
            {waiting && <Tag tone={waiting.tone} mark={waiting.mark}>{waiting.word}</Tag>}
          </div>
          {ticket.serverName && <div className="i-small" style={{ marginTop: 2 }}>{ticket.serverName}</div>}
        </div>
        <span className="i-num" title="Counted from a time Azaman gave" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flex: 'none', font: '600 14px/1 var(--font)', color: age.tone === 'amber' ? 'var(--hold)' : 'var(--text-2)' }}>
          <Clock size={14} strokeWidth={1.75} aria-hidden />
          {age.minutes == null ? '—' : `${age.minutes} min`}
          {cooking && <span data-testid={`rail-target-${ticket.id}`} style={{ color: 'var(--text-3)', fontWeight: 500 }}>/ {age.target ?? '—'}</span>}
        </span>
      </div>
      {waiting && <div className="i-small" data-testid={`rail-reason-${ticket.id}`} style={{ padding: '0 14px 6px' }}>{waiting.reason}</div>}
      {TONE_WORD[age.tone] && (
        <div className="i-small" data-testid={`rail-over-${ticket.id}`} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '0 14px 6px', fontWeight: age.over ? 600 : 400, color: age.over ? 'var(--hold)' : 'var(--text-2)' }}>
          {age.over && <AlertTriangle size={13} strokeWidth={1.75} aria-hidden />}
          {TONE_WORD[age.tone]}
        </div>
      )}
      {(cooking || ticket.status === 'READY') && (
        <div className="i-small" data-testid={`rail-stage-${ticket.id}`} style={{ padding: '0 14px 6px' }}>
          {ticket.status === 'READY' ? 'Ready for' : 'In this stage'} <span className="i-num">{age.stageMinutes == null ? '—' : `${age.stageMinutes} min`}</span>
        </div>
      )}
      {ticket.allergyAlerts?.length > 0 && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: 'var(--danger-fill)', color: '#fff', font: '600 13px/1.35 var(--font)' }}>
          <AlertTriangle size={14} strokeWidth={1.75} aria-hidden style={{ flex: 'none' }} />
          Allergy: {ticket.allergyAlerts.map(asWords).join(', ')}
        </div>
      )}
      <ul style={{ margin: 0, padding: '4px 14px 10px', display: 'grid', gap: 4 }}>
        {items.length === 0 && <li style={{ listStyle: 'none' }} className="i-small">No items listed</li>}
        {items.map((item) => (
          <li key={item.id} style={{ listStyle: 'none', font: '500 15px/1.35 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' }}>
            <span className="i-num" style={{ fontWeight: 600 }}>{item.quantity ?? '—'}×</span> {item.name}
            {(item.modifiers || []).length > 0 && <span className="i-small"> · {(item.modifiers || []).map(asWords).join(', ')}</span>}
          </li>
        ))}
      </ul>
      <KitchenInstructions ticket={ticket} options={instructionOptions} />
      <KitchenEstimate ticket={ticket} options={paused ? { ...estimateOptions, manage: false } : estimateOptions} />
      {waiting && act && <div style={{ padding: '0 14px 14px' }}><WaitingSteps ticket={ticket} act={act} moving={moving} /></div>}
      {canMove && !paused && step && (
        <div style={{ padding: '0 14px 14px' }}>
          <Button size="lg" busy={moving} onClick={() => onMove(ticket)} style={{ width: '100%' }} aria-label={`${step}, ticket ${ticket.ticketNumber}`}>{step}</Button>
        </div>
      )}
    </li>
  );
}

/**
 * `sources` is { cooking, ready, served }: each { tickets, loading, failed } or
 * omitted. A rail whose answer failed says so instead of looking empty.
 */
export default function KitchenRail({ sources, estimateOptions, instructionOptions, canMove, movingId, onMove, servedShown, onShowMore, newIds, act }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const columns = railColumns({ cooking: sources.cooking?.tickets, ready: sources.ready?.tickets, served: sources.served?.tickets }, servedShown);
  // Beside the rails the kitchen works from, before the handed-over list.
  const waiting = sources.cooking?.failed ? [] : waitingTickets(sources.cooking?.tickets);
  if (waiting.length > 0) columns.splice(-1, 0, { status: 'WAITING', label: 'Waiting', step: null, tickets: waiting });
  // Which answer feeds which column.
  const sourceOf = { WAITING: sources.cooking, NEW: sources.cooking, PREPARING: sources.cooking, READY: sources.ready, SERVED: sources.served };

  return (
    <div
      data-testid="kitchen-rail"
      style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(230px, 100%), 1fr))', gap: 12, alignItems: 'start' }}
    >
      {columns.map((column) => {
        const source = sourceOf[column.status] || {};
        const headId = `rail-${column.status}`;
        return (
          <section key={column.status} aria-labelledby={headId} data-testid={`rail-${column.status}`} style={{ minWidth: 0, display: 'grid', gap: 8, padding: 10, borderRadius: 'var(--r5)', background: 'var(--surface-sunk)' }}>
            <h3 id={headId} style={{ margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '4px 4px 0', font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>
              {column.label}
              <span className="i-count">{source.failed || source.loading ? '—' : column.tickets.length}</span>
            </h3>
            {source.loading ? (
              <><Skel h={120} style={{ borderRadius: 'var(--r4)' }} /><Skel h={120} style={{ borderRadius: 'var(--r4)' }} /></>
            ) : source.failed ? (
              <div role="status" className="i-small" style={{ padding: 8 }}>
                This rail could not be loaded just now.
                {source.onRetry && <div style={{ marginTop: 8 }}><Button size="sm" onClick={source.onRetry}>Try again</Button></div>}
              </div>
            ) : column.tickets.length === 0 ? (
              <div className="i-small" style={{ padding: 8 }}>{column.status === 'SERVED' ? 'Nothing handed over yet.' : 'No tickets.'}</div>
            ) : (
              <ul style={{ margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                {column.tickets.map((ticket) => (
                  <RailTicket
                    key={ticket.id} ticket={ticket} estimateOptions={estimateOptions} instructionOptions={instructionOptions}
                    now={now} step={column.step} canMove={canMove}
                    moving={movingId === ticket.id} onMove={onMove} act={act} isNew={newIds?.has(ticket.id)}
                  />
                ))}
              </ul>
            )}
            {column.status === 'SERVED' && !source.loading && !source.failed && onShowMore && servedShown < HANDED_OVER_MAX && (sources.served?.tickets || []).length >= servedShown && (
              <Button size="sm" onClick={() => onShowMore(moreHandedOver(servedShown))} data-testid="rail-served-more">Show more</Button>
            )}
          </section>
        );
      })}
    </div>
  );
}
