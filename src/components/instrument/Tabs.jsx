/**
 * Tabs: a track with the chosen tab lifted out of it. The lift slides from
 * tab to tab.
 *
 * Three ways pages use it, all drawn the same:
 *
 *   <Tabs value={v} onValueChange={setV} options={[{ value, label, count? }]} />
 *       the bar only; the page draws the chosen tab's content.
 *   <Tabs tabs={[{ label, icon?, content }]} />
 *       the bar and the chosen tab's content; it keeps which tab is chosen
 *       itself (or follows `value` / `onValueChange` by index when given).
 *   <Tabs value={i} onChange={setI} items={['Week', 'Requests']} />
 *       the bar only, chosen by index.
 *
 * Settings, its roles, and scheduling used the second and third forms
 * before Tabs knew them, and drew no tabs and no content at all.
 */
import { useId, useState } from 'react';
import { m } from 'motion/react';

/** Where the arrow keys go: along the track and round its ends, Home and End to the first and last. */
function nextIndex(key, at, count) {
  if (key === 'ArrowRight' || key === 'ArrowDown') return (at + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (at - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return -1;
}

function Track({ entries, chosen, onChoose, label }) {
  const id = useId();
  const hasChosen = entries.some((entry) => entry.value === chosen);
  const move = (event, at) => {
    const to = nextIndex(event.key, at, entries.length);
    if (to < 0) return;
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll('[role="tab"]')[to]?.focus();
    onChoose(entries[to].value);
  };
  return (
    <div className="i-tabs" role="tablist" aria-label={label}>
      {entries.map((entry, at) => {
        const on = chosen === entry.value;
        const Icon = entry.icon;
        return (
          <button
            key={String(entry.value)}
            type="button"
            role="tab"
            aria-selected={on}
            // One stop for the Tab key; the arrows move along the track.
            tabIndex={on || (!hasChosen && at === 0) ? 0 : -1}
            onKeyDown={(event) => move(event, at)}
            data-on={on || undefined}
            className="i-tabs__tab"
            onClick={() => onChoose(entry.value)}
          >
            {on && <m.span layoutId={`tabs-lift-${id}`} className="i-tabs__lift" transition={{ type: 'spring', stiffness: 480, damping: 38 }} />}
            <span className="i-tabs__words">
              {Icon && <Icon size={14} strokeWidth={2} />}
              {entry.label}
              {entry.count != null && entry.count > 0 && <span className="i-tabs__count">{entry.count}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * @param {object} props
 * @param {any} [props.value]
 * @param {(value: any) => void} [props.onValueChange]
 * @param {(value: any) => void} [props.onChange]
 * @param {Array<{ value: any, label: import('react').ReactNode, count?: number, icon?: any }>} [props.options]
 * @param {Array<{ label: import('react').ReactNode, icon?: any, content: import('react').ReactNode, count?: number }>} [props.tabs]
 * @param {Array<import('react').ReactNode>} [props.items]
 * @param {string} [props.label]   what the tabs choose between, for a screen reader
 * @param {import('react').ReactNode} [props.children]
 */
export function Tabs({
  value, onValueChange, onChange, options, tabs, items, label, children,
}) {
  const [own, setOwn] = useState(0);
  const choose = (v) => { onValueChange?.(v); onChange?.(v); if (value === undefined) setOwn(v); };

  if (tabs) {
    const chosen = value !== undefined ? value : own;
    const entries = tabs.map((t, i) => ({ value: i, label: t.label, icon: t.icon, count: t.count }));
    return (
      <div className="i-tabs-block">
        <Track entries={entries} chosen={chosen} onChoose={choose} label={label} />
        <div className="i-tabs-block__panel" role="tabpanel">{tabs[chosen]?.content}</div>
      </div>
    );
  }
  if (items) {
    const chosen = value !== undefined ? value : own;
    return <Track entries={items.map((l, i) => ({ value: i, label: l }))} chosen={chosen} onChoose={choose} label={label} />;
  }
  if (options) {
    return <Track entries={options} chosen={value} onChoose={choose} label={label} />;
  }
  return <div className="i-tabs" role="group" aria-label={label}>{children}</div>;
}
