/**
 * What happened, as a thread: one day after another, and in a day one thing
 * after another, joined by a thin line. What a thing changed hangs under it
 * from a small bent arrow (styles/rows.css).
 */
import { Children } from 'react';
import { Face } from './Rows';

/** "Today", "Yesterday" or "Thursday 24 December". @param {string | null | undefined} iso @param {number} [now] */
export function dayWords(iso, now = Date.now()) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return 'Day not known';
  const start = (/** @type {Date} */ x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((start(new Date(now)) - start(d)) / 86400000);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  const far = d.getFullYear() !== new Date(now).getFullYear();
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(far ? { year: 'numeric' } : {}) });
}

/**
 * Rows in the order they came, gathered under the day they happened on.
 * @template T
 * @param {T[]} rows @param {(row: T) => string | null | undefined} at @param {number} [now]
 * @returns {Array<{ day: string, rows: T[] }>}
 */
export function byDay(rows, at, now) {
  /** @type {Array<{ day: string, rows: T[] }>} */
  const days = [];
  rows.forEach((row) => {
    const day = dayWords(at(row), now);
    if (days[days.length - 1]?.day === day) days[days.length - 1].rows.push(row);
    else days.push({ day, rows: [row] });
  });
  return days;
}

/** @param {{ day: string, count?: number, children: import('react').ReactNode }} props */
export function ThreadDay({ day, count, children }) {
  return (
    <section className="th-day" data-parts="off">
      <h3 className="th-day__name">{day}{count != null ? <span>{count}</span> : null}</h3>
      <ol className="th">{children}</ol>
    </section>
  );
}

/**
 * @param {object} props
 * @param {string} props.who
 * @param {import('react').ReactNode} props.did    what was done
 * @param {import('react').ReactNode} [props.to]   after the name of who did it: to what, from where
 * @param {import('react').ReactNode} [props.at]   when, at the right
 * @param {any} [props.mark] @param {string} [props.tone] @param {string | null} [props.src]
 * @param {import('react').ReactNode} [props.children]   what it changed
 */
export function Did({ who, did, to, at, mark, tone, src, children }) {
  return (
    <li className="th-did">
      <Face name={who} src={src} mark={mark} tone={tone} />
      <div className="th-did__body">
        <p className="th-did__says"><b>{did}</b></p>
        {at ? <span className="th-did__at">{at}</span> : null}
        <p className="th-did__who">{who}{to ? <> · {to}</> : null}</p>
        {Children.toArray(children).length ? <div className="th-did__changed">{children}</div> : null}
      </div>
    </li>
  );
}
