/**
 * A stat tile: one figure, what it is, and (when it is known) how it moved.
 *
 * `failed` says the figure could not be loaded, and the tile says so. A
 * failed figure is never drawn as 0: a 0 is a fact about the business, and a
 * failed request is not.
 */
import { ArrowDownRight, ArrowUpRight, Minus } from '@/components/icons';

const TONES = new Set(['go', 'hold', 'stop']);

/** Nothing waits: a 0, in any way it is written. The colour of waiting is for what does wait. */
const nothing = (value) => ['string', 'number'].includes(typeof value) && /0/.test(value) && !/[1-9]/.test(value);

/**
 * @param {object} props
 * @param {import('react').ReactNode} props.label
 * @param {import('react').ReactNode} [props.value]
 * @param {number|null} [props.delta]       percent change; its sign picks up or down
 * @param {import('react').ReactNode} [props.deltaLabel]   what the change is measured against
 * @param {'neutral'|'go'|'hold'|'stop'} [props.tone]       colours the figure (status only)
 * @param {any} [props.icon]
 * @param {import('react').ReactNode} [props.hint]
 * @param {boolean} [props.loading]
 * @param {boolean} [props.failed]
 * @param {string} [props.testId]
 * @param {string} [props.subject]   the colour of what it is about (styles/desk.css): money, wait, people, trade, system, growth, ink; a figure that waits (`hold`) has the colour of waiting by itself
 * @param {import('react').ReactNode} [props.children]   the figure as a drawing (components/board), only when it is known
 * @param {'sm'} [props.size]   the small figure, for a page of many (kit.css .i-stat--sm)
 */
export function StatCard({
  label, value, delta, deltaLabel, tone = 'neutral', icon: Icon, hint, loading, failed, testId, size, subject, children,
}) {
  const way = delta == null ? null : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const Arrow = way === 'up' ? ArrowUpRight : way === 'down' ? ArrowDownRight : Minus;
  // A long amount is set as large as its box allows, on one line.
  const long = typeof value === 'string' && value.length > 9;
  const about = subject || (tone === 'hold' && !failed && !loading ? 'wait' : undefined);
  return (
    <div className={size === 'sm' ? 'i-stat i-stat--sm' : 'i-stat'} data-subject={about === 'wait' && nothing(value) ? undefined : about} data-testid={testId} data-state={failed ? 'failed' : loading ? 'loading' : 'ready'}>
      <div className="i-stat__top">
        <span className="i-stat__label">{label}</span>
        {Icon && <span className="i-stat__icon"><Icon size={16} strokeWidth={1.75} /></span>}
      </div>
      {loading ? (
        <div className="i-skel" style={{ height: 28, width: 86, marginTop: 2 }} />
      ) : failed ? (
        <div className="i-stat__failed" role="status">Could not be loaded just now.</div>
      ) : (
        <>
          <div className="i-stat__value" data-tone={TONES.has(tone) ? tone : undefined} data-long={long ? '' : undefined} style={long ? { '--letters': value.length } : undefined}>{value}</div>
          {hint && <div className="i-stat__hint">{hint}</div>}
          {way && (
            <span className="i-stat__delta" data-way={way}>
              <Arrow size={12} strokeWidth={2.4} />
              {Math.abs(delta).toLocaleString(undefined, { maximumFractionDigits: 1 })}%
              {deltaLabel && <span style={{ fontWeight: 500, opacity: 0.8 }}>{deltaLabel}</span>}
            </span>
          )}
          {children ? <div className="i-stat__drawing">{children}</div> : null}
        </>
      )}
    </div>
  );
}
