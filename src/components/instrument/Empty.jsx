import clsx from 'clsx';
import { CloudOff, RotateCcw } from '@/components/icons';

/**
 * Nothing here yet: a fact about the business, said plainly, with the next
 * step when there is one.
 *
 * @param {object} props
 * @param {import('react').ReactNode} props.title
 * @param {import('react').ReactNode} [props.body]
 * @param {import('react').ReactNode} [props.action]
 * @param {any} [props.icon]
 * @param {string} [props.className]
 */
export function Empty({ title, body, action, icon: Icon, className }) {
  return (
    <div className={clsx('i-empty', className)} style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      padding: '40px 20px', gap: 8, textAlign: 'center',
    }}>
      {Icon && <span className="i-empty__icon"><Icon size={22} strokeWidth={1.8} /></span>}
      <div style={{ font: '600 15px/1.4 var(--font)', color: 'var(--text)' }}>{title}</div>
      {body && <div style={{ font: '400 14px/1.5 var(--font)', color: 'var(--text-3)', maxWidth: 380 }}>{body}</div>}
      {action && <div style={{ marginTop: 6 }}>{action}</div>}
    </div>
  );
}

/**
 * Something could not be loaded: a failure, said as one, never dressed up as
 * "nothing here". With a way to try again when the page has one.
 *
 * @param {object} props
 * @param {import('react').ReactNode} [props.title]
 * @param {import('react').ReactNode} [props.body]
 * @param {() => void} [props.onRetry]
 * @param {boolean} [props.inline]   the short form, inside a card or a tile
 * @param {string} [props.testId]
 * @param {string} [props.className]
 */
export function Failed({
  title = 'This could not be loaded just now.', body, onRetry, inline = false, testId, className,
}) {
  if (inline) {
    return (
      <div className={clsx('i-failed i-failed--inline', className)} role="status" data-testid={testId}>
        <CloudOff size={15} style={{ flex: 'none' }} />
        <span style={{ flex: 1, minWidth: 0 }}>{title}</span>
        {onRetry && (
          <button type="button" className="i-btn i-btn--ghost i-btn--sm" style={{ minHeight: 48 }} onClick={onRetry}>
            <RotateCcw size={14} strokeWidth={1.75} /> Try again
          </button>
        )}
      </div>
    );
  }
  return (
    <div className={clsx('i-failed', className)} role="status" data-testid={testId}>
      <span className="i-failed__icon"><CloudOff size={22} strokeWidth={1.8} /></span>
      <div className="i-failed__title">{title}</div>
      {body && <div className="i-failed__body">{body}</div>}
      {onRetry && (
        <button type="button" className="i-btn i-btn--sm" style={{ marginTop: 6, minHeight: 48 }} onClick={onRetry}>
          <RotateCcw size={14} strokeWidth={1.75} /> Try again
        </button>
      )}
    </div>
  );
}
