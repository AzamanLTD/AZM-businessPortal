// src/components/transit/TransitBits.jsx
// The small parts the five transit pages share: a failure said as one, "you
// may not see this" said as that, a confirm step, a notice, a code, and the
// seat grid.

import { AlertCircle, ShieldAlert } from '@/components/icons';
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
  open, title, children, confirmLabel = 'Confirm', cancelLabel = 'Go back', danger = false, busy = false, disabled = false, onConfirm, onClose, focusAfter, width = 440,
}) {
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} focusAfter={focusAfter} title={title} width={width}>
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="i-text" style={{ display: 'grid', gap: 8 }}>{children}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button style={{ minHeight: 48 }} variant="ghost" onClick={onClose} disabled={busy}>{cancelLabel}</Button>
          <Button style={{ minHeight: 48 }} variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={disabled} busy={busy}>{confirmLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * A notice: a still icon and the words, on a thin tint of its status.
 * `role` is passed through (a form's problem is an alert).
 */
export function Notice({ tone = 'stop', icon: Icon = AlertCircle, title, role, children }) {
  return (
    <div role={role} className={`i-banner i-banner--${tone}`}>
      <Icon size={16} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body">
        {title && <div className="i-banner__title">{title}</div>}
        {children}
      </div>
    </div>
  );
}

/** What went wrong with a form, said above it. */
export function FormProblem({ children }) {
  return <Notice role="alert" tone="stop">{children}</Notice>;
}

/** A code or an ID (a plate, a booking reference, an AZM-ID): the one place for monospace. */
export function Code({ children }) {
  return <span className="i-code" style={{ color: 'var(--text-2)' }}>{children}</span>;
}

// ── the seat grid ───────────────────────────────────────────────────────────

/**
 * How one seat is drawn, by what it is: flat, with a hairline. A tier or a
 * seat's place (window, aisle) is drawn in neutrals; what is not free is
 * hatched (booked) or has a broken edge (blocked). Tokens only.
 */
export function seatPaint(kind) {
  switch (kind) {
    case 'STANDARD': return { background: 'var(--surface-sunk)', color: 'var(--text)', borderColor: 'var(--line-firm)' };
    case 'VIP': return { background: 'var(--surface)', color: 'var(--text)', borderColor: 'var(--text-2)', fontWeight: 600 };
    case 'WINDOW': return { background: 'var(--surface)', color: 'var(--text)', borderColor: 'var(--line-firm)' };
    case 'AISLE': return { background: 'var(--surface-sunk)', color: 'var(--text)', borderColor: 'var(--line-firm)' };
    case 'BOOKED': return { background: 'repeating-linear-gradient(135deg, var(--surface-sunk) 0 4px, var(--line-firm) 4px 6px)', color: 'var(--text-2)', borderColor: 'var(--text-3)' };
    case 'BLOCKED': return { background: 'transparent', color: 'var(--text-3)', borderColor: 'var(--text-3)', borderStyle: 'dashed' };
    case 'CHOSEN': return { background: 'var(--text)', color: 'var(--surface)', borderColor: 'var(--text)', fontWeight: 600 };
    case 'EMPTY': return { background: 'transparent', color: 'var(--text-3)', borderColor: 'var(--line)', borderStyle: 'dashed' };
    default: return { background: 'var(--surface)', color: 'var(--text)', borderColor: 'var(--line-firm)' };
  }
}

/**
 * What the seat colours mean, in words. `groups` is a list of
 * { caption, items: [[kind, label], ...] }.
 */
export function SeatLegend({ groups }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 24px' }}>
      {groups.map((g) => (
        <div key={g.caption} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px' }}>
          <span className="i-caption">{g.caption}</span>
          {g.items.map(([kind, label]) => (
            <span key={kind} className="i-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-2)' }}>
              <span aria-hidden style={{ width: 16, height: 16, flex: 'none', borderRadius: 'var(--r1)', border: '1px solid', ...seatPaint(kind) }} />
              {label}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The cell that is not a seat: a walkway or a door. */
export function SpaceCell() {
  return <div aria-hidden style={{ width: 40, height: 40, borderRadius: 'var(--r2)', border: '1px dashed var(--line)' }} />;
}

/**
 * The bus, front at the top: the cells laid out by their row and column.
 * `renderCell(cell)` draws one cell; a gap is left down the middle of a grid
 * of four or more even columns, where the aisle runs (a narrow track of its
 * own, so no seat is pushed over its neighbour).
 */
export function SeatGrid({ cells, cols, renderCell, size = 40 }) {
  const aisleAfter = cols >= 4 && cols % 2 === 0 ? cols / 2 : 0;
  const template = aisleAfter
    ? `repeat(${aisleAfter}, ${size}px) 8px repeat(${cols - aisleAfter}, ${size}px)`
    : `repeat(${cols}, ${size}px)`;
  const track = (col) => (aisleAfter && col > aisleAfter ? col + 1 : col);
  return (
    <div
      style={{
        border: '1px solid var(--line)', borderRadius: 'var(--r4)', background: 'var(--surface)',
        padding: 16, margin: '0 auto', width: 'fit-content', maxWidth: '100%', overflowX: 'auto',
      }}
    >
      <div className="i-caption" style={{ display: 'flex', justifyContent: 'space-between', gap: 24, marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--line)' }}>
        <span>Front</span>
        <span>Driver</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: template, gap: 6 }}>
        {sortCells(cells).map((cell) => (
          <div key={cell.seatId} style={{ gridRow: cell.row, gridColumn: track(cell.col) }}>
            {renderCell(cell)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One seat as a button (or a still seat when `onClick` is absent). */
export function SeatButton({ cell, paint, onClick, disabled, title, children, size = 40, pressed }) {
  const style = {
    width: size, height: size, padding: 0, borderRadius: 'var(--r2)', border: '1px solid', display: 'grid', placeItems: 'center',
    font: '500 13px/1 var(--font)', fontVariantNumeric: 'tabular-nums', cursor: onClick && !disabled ? 'pointer' : 'default',
    transition: 'border-color var(--t-hover) var(--ease), background-color var(--t-hover) var(--ease)',
    ...seatPaint(paint),
  };
  if (!onClick || disabled) {
    return <div style={style} title={title}>{children ?? cell.seatId}</div>;
  }
  return <button type="button" style={style} title={title} aria-label={pressed !== undefined ? title : undefined} aria-pressed={pressed} onClick={onClick}>{children ?? cell.seatId}</button>;
}
