import { AlertTriangle, RefreshCw } from '@/components/icons';
import { Button } from '@/components/instrument';
import { isHeld } from '@/lib/liveRead';
import { formatDateTime } from '@/lib/utils';

/**
 * Said above an answer that could not be refreshed: what it is, when the server
 * gave it, and a way to ask again. Nothing at all while the answer is current.
 *
 * @param {object} props
 * @param {any} props.query   one query, or several shown as one thing (the oldest answer's time is said)
 * @param {string} props.subject   as it starts the sentence: "The fleet"
 * @param {import('react').ReactNode} [props.children]   what cannot be done meanwhile
 * @param {import('react').Ref<HTMLButtonElement>} [props.retryRef]
 * @param {object} [props.style]
 */
export default function OutOfDate({ query, subject, children, style, retryRef }) {
  const held = [query].flat().filter(isHeld);
  if (held.length === 0) return null;
  const at = Math.min(...held.map((q) => q.dataUpdatedAt || 0));
  const checking = held.some((q) => q.isFetching);
  return (
    <div className="i-banner i-banner--hold" role="status" data-testid="out-of-date" style={{ alignItems: 'flex-start', ...style }}>
      <AlertTriangle size={16} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body" style={{ flex: 1, minWidth: 0 }}>
        {subject} may be out of date. Last read {at > 0 ? formatDateTime(at) : 'an earlier check'}.
        {children && <> {children}</>}
        <Button ref={retryRef} style={{ display: 'flex', minHeight: 48 }} type="button" variant="ghost" size="sm" icon={RefreshCw} disabled={checking} onClick={() => held.forEach((q) => q.refetch())}>
          {checking ? 'Checking…' : 'Try again'}
        </Button>
      </div>
    </div>
  );
}
