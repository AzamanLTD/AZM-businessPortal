/**
 * Tabs: a track with the chosen tab lifted out of it. The lift slides from
 * tab to tab.
 *
 *   <Tabs value={tab} onValueChange={setTab} options={[{ value, label, count? }]} />
 *
 * Children-based use (buttons of the page's own) keeps working: they are laid
 * in the same track.
 */
import { useId } from 'react';
import { m } from 'motion/react';

/**
 * @param {object} props
 * @param {string} [props.value]
 * @param {(value: string) => void} [props.onValueChange]
 * @param {Array<{ value: string, label: import('react').ReactNode, count?: number }>} [props.options]
 * @param {string} [props.label]   what the tabs choose between, for a screen reader
 * @param {import('react').ReactNode} [props.children]
 */
export function Tabs({ value, onValueChange, options, label, children }) {
  const id = useId();
  if (!options) {
    return <div className="i-tabs" role="group" aria-label={label}>{children}</div>;
  }
  return (
    <div className="i-tabs" role="tablist" aria-label={label}>
      {options.map((opt) => {
        const on = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={on}
            data-on={on || undefined}
            className="i-tabs__tab"
            onClick={() => onValueChange?.(opt.value)}
          >
            {on && <m.span layoutId={`tabs-lift-${id}`} className="i-tabs__lift" transition={{ type: 'spring', stiffness: 480, damping: 38 }} />}
            <span className="i-tabs__words">
              {opt.label}
              {opt.count != null && opt.count > 0 && <span className="i-tabs__count">{opt.count}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
