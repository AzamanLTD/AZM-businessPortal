// src/components/transit/TransitBits.jsx
// The small parts the five transit pages share: a failure said as one, "you
// may not see this" said as that, a confirm step, and the seat grid.

import { ShieldAlert } from 'lucide-react';
import { Button, Dialog, Empty, Failed } from '@/components/instrument';
import { capital, isDenied, sortCells } from '@/lib/transitView';

/** The person does not hold the right: a fact about them, not a failure of the server. */
export function NoRight({ what, right }) {
  return (
    <Empty
      icon={ShieldAlert}
      title={`You do not have the right to see ${what}.`}
      body={right ? `Ask the owner for "${right}".` : undefined}
    />
  );
}

/**
 * A query that failed, said as a failure: the server's refusal when it was
 * one (403), "not available yet" when the server has no such answer (404 and
 * `unavailable`), otherwise "could not be loaded just now" with a retry.
 */
export function LoadFailed({ query, subject, inline = false, unavailable = false, testId }) {
  const err = query?.error;
  if (isDenied(err)) {
    return <Failed inline={inline} testId={testId} title={`You do not have the right to see ${subject}.`} body={err.message} />;
  }
  if (unavailable && err?.statusCode === 404) {
    return (
      <Failed
        inline={inline}
        testId={testId}
        title={`${capital(subject)} is not available yet.`}
        body={err.message ? `The server said: ${err.message}` : undefined}
        onRetry={() => query.refetch()}
      />
    );
  }
  return (
    <Failed
      inline={inline}
      testId={testId}
      title={`${capital(subject)} could not be loaded just now.`}
      body={err?.message}
      onRetry={() => query.refetch()}
    />
  );
}

/** A step before something that cannot be taken back. */
export function ConfirmDialog({
  open, title, children, confirmLabel = 'Confirm', cancelLabel = 'Go back', danger = false, busy = false, onConfirm, onClose, width = 440,
}) {
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} title={title} width={width}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div style={{ font: '400 var(--t-sm)/1.55 var(--font)', color: 'var(--text-2)', display: 'grid', gap: 8 }}>{children}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{cancelLabel}</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} busy={busy}>{confirmLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ── the seat grid ───────────────────────────────────────────────────────────

/** Colours for one seat, by what it is. Tokens only. */
export function seatPaint(kind) {
  switch (kind) {
    case 'VIP': return { background: 'var(--accent)', color: 'var(--accent-text)', borderColor: 'var(--accent)' };
    case 'STANDARD': return { background: 'var(--accent-soft)', color: 'var(--accent-ink)', borderColor: 'var(--accent-edge)' };
    case 'BOOKED': return { background: 'var(--hold-bg)', color: 'var(--hold)', borderColor: 'var(--hold-edge)' };
    case 'BLOCKED': return { background: 'var(--stop-bg)', color: 'var(--stop)', borderColor: 'var(--stop-edge)' };
    case 'WINDOW': return { background: 'var(--accent-soft)', color: 'var(--accent-ink)', borderColor: 'var(--accent-edge)' };
    case 'AISLE': return { background: 'var(--cool-bg)', color: 'var(--cool)', borderColor: 'var(--cool-edge)' };
    case 'EMPTY': return { background: 'transparent', color: 'var(--text-3)', borderColor: 'var(--line)', borderStyle: 'dashed' };
    default: return { background: 'var(--surface-sunk)', color: 'var(--text)', borderColor: 'var(--line-firm)' };
  }
}

/** The cell that is not a seat: a walkway or a door. */
export function SpaceCell() {
  return <div aria-hidden style={{ width: 40, height: 40, borderRadius: 'var(--r2)', border: '1px dashed var(--line)' }} />;
}

/**
 * The bus, front at the top: the cells laid out by their row and column.
 * `renderCell(cell)` draws one cell; a gap is left down the middle of a grid
 * of four or more even columns, where the aisle runs.
 */
export function SeatGrid({ cells, cols, renderCell }) {
  const aisleAfter = cols >= 4 && cols % 2 === 0 ? cols / 2 : 0;
  return (
    <div
      style={{
        border: '1px solid var(--line-firm)', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)',
        padding: 16, margin: '0 auto', width: 'fit-content', maxWidth: '100%', overflowX: 'auto',
      }}
    >
      <div style={{
        display: 'flex', justifyContent: 'space-between', marginBottom: 10, paddingBottom: 8, borderBottom: '1px solid var(--line)',
        font: '600 var(--t-xs)/1 var(--font)', color: 'var(--text-3)', letterSpacing: '0.04em', textTransform: 'uppercase', gap: 24,
      }}
      >
        <span>Front</span>
        <span>Driver</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 40px)`, gap: 6 }}>
        {sortCells(cells).map((cell) => (
          <div
            key={cell.seatId}
            style={{ gridRow: cell.row, gridColumn: cell.col, marginLeft: aisleAfter && cell.col === aisleAfter + 1 ? 14 : 0 }}
          >
            {renderCell(cell)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One seat as a button (or a still seat when `onClick` is absent). */
export function SeatButton({ cell, paint, onClick, disabled, title, children }) {
  const style = {
    width: 40, height: 40, borderRadius: 'var(--r2)', border: '1px solid', display: 'grid', placeItems: 'center',
    font: '650 var(--t-xs)/1 var(--font)', cursor: onClick && !disabled ? 'pointer' : 'default', ...seatPaint(paint),
  };
  if (!onClick || disabled) {
    return <div style={style} title={title}>{children ?? cell.seatId}</div>;
  }
  return <button type="button" style={style} title={title} onClick={onClick}>{children ?? cell.seatId}</button>;
}
