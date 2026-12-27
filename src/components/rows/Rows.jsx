/**
 * The pieces every list is put together from, the same in both portals:
 *
 *   Rows    the list itself: a table on a wide page, and one thing under the
 *           other where there is no room for columns
 *   Row     one line of it; pressing it anywhere opens it
 *   Face    a picture, or the first letters of a name, with a small mark on
 *           its corner for what it is
 *   Who     a face, a name, and under the name what tells it from another
 *   Pair    a thing and the smaller thing that goes with it, one under the other
 *   Says    what is out of the ordinary, and what to do about it. A row with
 *           nothing to say says nothing
 *   Do      a thing to do, as a button that does it
 *   Dots    everything else that can be done, behind one button
 *   Find    the search field over a list
 *   Narrow  one round button with fields behind it, and beside it what is in use
 *   Sift    the same, for filters one chooses from
 *   Pages   which page of the list this is
 *
 * Colours and sizes are in styles/rows.css. `Rows` marks its table data-rows,
 * so the general rule for tables on a phone (desk/pageParts.js) leaves it be.
 */
import { cloneElement, isValidElement, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check, ChevronLeft, ChevronRight, MoreHorizontal, Search, SlidersHorizontal, X,
} from '@/components/icons';
import { StateMark } from '@/components/instrument/StateMark';

import { Pop } from './Pop';

/** The first letters of a name; "@ama.owusu" is AO. @param {string|null|undefined} name */
export function lettersOf(name) {
  const words = String(name || '').replace(/^@/, '').split(/[\s._-]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (!words.length) return '?';
  const first = [...words[0]][0];
  return (words.length > 1 ? first + [...words[words.length - 1]][0] : [...words[0]].slice(0, 2).join('')).toUpperCase();
}

/**
 * @param {object} props
 * @param {string|null} [props.name]
 * @param {string|null} [props.src]
 * @param {any} [props.mark]        a small picture on the corner
 * @param {string} [props.tone]     the mark's colour, one of styles/desk.css
 * @param {string} [props.markName] what the mark means, for one who hovers it
 */
export function Face({ name, src, mark: Mark, tone, markName }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="rw-face">
      {src && !broken
        ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
        : <span className="rw-face__letters" aria-hidden>{lettersOf(name)}</span>}
      {Mark ? <span className="rw-face__mark" data-tone={tone} title={markName}><Mark size={11} strokeWidth={2.2} aria-hidden /></span> : null}
    </span>
  );
}

/**
 * @param {object} props
 * @param {import('react').ReactNode[]} [props.head]   the names of the columns; the last, for the dots, is left out. None where a row explains itself. One that sorts brings its own <th>
 * @param {boolean} [props.dots]                     every row ends in dots
 * @param {string} props.name                        what the list is, for one who cannot see it
 * @param {boolean} [props.busy]
 * @param {string} [props.testId]
 * @param {import('react').ReactNode} props.children
 */
export function Rows({ head, dots = true, name, busy, testId, children }) {
  return (
    <div className="rw" data-busy={busy || undefined}>
      <table className="rw-table" data-rows data-testid={testId} aria-label={name}>
        {head ? (
          <thead>
            <tr>
              {head.map((h, i) => (isValidElement(h) && h.type === 'th' ? cloneElement(h, { key: i }) : <th key={i} scope="col">{h}</th>))}
              {dots ? <th scope="col" aria-label="More" /> : null}
            </tr>
          </thead>
        ) : null}
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const PRESSED = 'a, button, input, select, textarea, label, [role="menu"], [role="dialog"]';

/** @param {{ onOpen?: () => void, picked?: boolean, quiet?: boolean, testId?: string, code?: string, children: import('react').ReactNode }} props   `quiet`: over or turned off; `code`: its reference */
export function Row({ onOpen, picked, quiet, testId, code, children }) {
  return (
    <tr
      className="rw-row" data-testid={testId} data-ref={code} data-open={onOpen ? '' : undefined} data-picked={picked || undefined} data-quiet={quiet || undefined}
      onClick={onOpen ? (e) => {
        // A button inside the row does its own work, and words being marked are not a press.
        if (/** @type {HTMLElement} */ (e.target).closest(PRESSED) || String(window.getSelection?.() || '')) return;
        onOpen();
      } : undefined}
    >
      {children}
    </tr>
  );
}

/**
 * @param {object} props
 * @param {string} props.name
 * @param {import('react').ReactNode} [props.detail]   under the name: an email, a number
 * @param {import('react').ReactNode} [props.after]    beside the name, out of the ordinary only
 * @param {string} [props.to]                          the name is a link
 * @param {() => void} [props.onOpen]                  the name is a button
 * @param {string} [props.openLabel]                   what that button is called, when the name alone does not say which one
 * @param {import('react').ReactNode} [props.pick]     a box to tick, before the face
 * @param {boolean} [props.noFace]
 * @param {string|null} [props.src] @param {any} [props.mark] @param {string} [props.tone] @param {string} [props.markName]
 * @param {string} [props.letters]                     the name the letters are taken from, if another
 */
export function Who({ name, detail, after, to, onOpen, openLabel, pick, noFace, src, mark, tone, markName, letters }) {
  return (
    <td className="rw-who">
      <div className="rw-who__in">
        {pick}
        {noFace ? null : <Face name={letters || name} src={src} mark={mark} tone={tone} markName={markName} />}
        <span className="rw-who__words">
          <span className="rw-who__line">
            {to ? <Link to={to} className="rw-who__name">{name}</Link>
              : onOpen ? <button type="button" className="rw-who__name" aria-label={openLabel} onClick={onOpen}>{name}</button>
                : <span className="rw-who__name">{name}</span>}
            {after}
          </span>
          {detail ? <span className="rw-who__detail">{detail}</span> : null}
        </span>
      </div>
    </td>
  );
}

/** @param {{ main?: import('react').ReactNode, sub?: import('react').ReactNode, figure?: boolean, title?: string, wide?: boolean }} props   `wide`: only where there is room for columns; the row's own page says it anyway */
export function Pair({ main, sub, figure, title, wide }) {
  return (
    <td className="rw-pair" data-wide={wide || undefined} data-figure={figure || undefined} title={title} data-none={main == null && sub == null ? '' : undefined}>
      {main != null ? <span className="rw-pair__main">{main}</span> : null}
      {sub != null ? <span className="rw-pair__sub">{sub}</span> : null}
    </td>
  );
}

/** How it stands, in one word with its colour; what is over is pale. @param {{ tone?: string, children: import('react').ReactNode }} props */
export const Stands = ({ tone, mark, children }) => <span className="rw-stands" data-on={tone}>{mark ? <StateMark of={mark} /> : null}{children}</span>;

/** @param {{ children?: import('react').ReactNode }} props */
export function Says({ children }) {
  const something = (Array.isArray(children) ? children.flat() : [children]).some(Boolean);
  return <td className="rw-says" data-none={something ? undefined : ''}>{something ? <div className="rw-says__in">{children}</div> : null}</td>;
}

/**
 * @param {object} props
 * @param {any} [props.icon]
 * @param {'go'|'hold'|'stop'|'cool'} [props.tone]  the colour of its picture
 * @param {() => void} [props.onClick]
 * @param {string} [props.to]
 * @param {boolean} [props.disabled]
 * @param {string} [props.label]                    in full, for one who cannot see the row
 * @param {import('react').ReactNode} props.children
 */
export function Do({ icon: Icon, tone = 'cool', onClick, to, disabled, label, children }) {
  const inside = <>{Icon ? <Icon size={16} strokeWidth={1.9} aria-hidden /> : null}<span>{children}</span></>;
  if (to) return <Link className="rw-do" data-on={tone} to={to} aria-label={label}>{inside}</Link>;
  return <button type="button" className="rw-do" data-on={tone} onClick={onClick} disabled={disabled} aria-label={label}>{inside}</button>;
}

/**
 * @typedef {{ label: string, icon?: any, onClick?: () => void, to?: string, danger?: boolean, disabled?: boolean, why?: string }} Item
 * @param {{ of: string, items: Array<Item | false | null | undefined>, label?: string }} props  `of`: whose row it is
 */
export function Dots({ of, items, label = `More for ${of}` }) {
  const shown = /** @type {Item[]} */ (items.filter(Boolean));
  if (!shown.length) return <td className="rw-dots" data-none="" />;
  return (
    <td className="rw-dots">
      <Pop
        kind="menu" name={label} title={of} align="end"
        button={(props) => <button type="button" className="rw-dots__button" aria-label={label} {...props}><MoreHorizontal size={20} strokeWidth={2} aria-hidden /></button>}
      >
        {(close) => shown.map((item) => {
          const inside = (
            <>
              {item.icon ? <item.icon size={17} strokeWidth={1.75} aria-hidden /> : <span className="rw-item__gap" />}
              <span className="rw-item__words">{item.label}{item.why ? <small>{item.why}</small> : null}</span>
            </>
          );
          if (item.to) return <Link key={item.label} role="menuitem" tabIndex={-1} className="rw-item" to={item.to} onClick={() => close()}>{inside}</Link>;
          return (
            <button key={item.label} type="button" role="menuitem" tabIndex={-1} className="rw-item" data-danger={item.danger || undefined} disabled={item.disabled}
              onClick={() => { close(); item.onClick?.(); }}>{inside}</button>
          );
        })}
      </Pop>
    </td>
  );
}

// ── Over a list ──────────────────────────────────────────────────────────────

/** @param {{ value: string, onChange: (v: string) => void, placeholder: string, name: string, testId?: string }} props */
export function Find({ value, onChange, placeholder, name, testId }) {
  return (
    <div className="rw-find">
      <Search size={18} strokeWidth={1.75} aria-hidden />
      <input data-testid={testId} type="search" value={value} placeholder={placeholder} aria-label={name} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
      {value ? <button type="button" aria-label="Clear the search" onClick={() => onChange('')}><X size={16} strokeWidth={2} aria-hidden /></button> : null}
    </div>
  );
}

/**
 * Which of them: all, or one kind, each with how many there are.
 * @param {{ name: string, value: string, onChange: (v: string) => void, options: Array<{ value: string, label: string, count?: number|null, tone?: string }> }} props
 */
export function Which({ name, value, onChange, options }) {
  return (
    <div className="rw-which" role="tablist" aria-label={name}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" className="rw-chip" aria-selected={value === o.value} aria-label={o.label} aria-description={o.count != null ? String(o.count) : undefined} onClick={() => onChange(o.value)}>
          {o.label}{o.count != null ? <b data-tone={o.count ? o.tone : undefined}>{o.count.toLocaleString('en-GB')}</b> : null}
        </button>
      ))}
    </div>
  );
}

/**
 * One round button with what is not needed every day behind it, and beside it
 * what is in use, each to be taken away by a press.
 * @param {object} props
 * @param {string} [props.name]
 * @param {Array<{ key: string, name: string, words: import('react').ReactNode, clear: () => void }>} props.used
 * @param {(close: () => void) => import('react').ReactNode} props.children
 */
export function Narrow({ name = 'Filters', used, children }) {
  return (
    <div className="rw-sift">
      <Pop
        kind="dialog" name={name} title={name}
        button={(props) => (
          <button type="button" className="rw-sift__button" data-used={used.length || undefined} aria-label={used.length ? `${name}, ${used.length} in use` : name} {...props}>
            <SlidersHorizontal size={18} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      >
        {children}
      </Pop>
      {used.map((u) => (
        <button key={u.key} type="button" className="rw-chip" data-in-use="" aria-label={`${u.name}: take it away`} title={u.name} onClick={u.clear}>
          {u.words}<X size={13} strokeWidth={2.4} aria-hidden />
        </button>
      ))}
    </div>
  );
}

/**
 * @typedef {{ key: string, name: string, value: string, onChange: (v: string) => void, options: Array<{ value: string, label: string }> }} Group
 *   `value` '' is "any"
 * @param {{ groups: Group[], name?: string }} props
 */
export function Sift({ groups, name = 'Filters' }) {
  const id = useId();
  const used = groups.filter((g) => g.value).map((g) => {
    const words = g.options.find((o) => o.value === g.value)?.label || g.value;
    return { key: g.key, name: `${g.name}: ${words}`, words, clear: () => g.onChange('') };
  });
  return (
    <Narrow name={name} used={used}>
      {() => groups.map((g) => (
        <div key={g.key} className="rw-sift__group" role="group" aria-labelledby={`${id}${g.key}`}>
          <p id={`${id}${g.key}`}>{g.name}</p>
          <div>
            {g.options.map((o) => (
              <button key={o.value} type="button" className="rw-chip" aria-pressed={g.value === o.value} onClick={() => g.onChange(o.value)}>
                {g.value === o.value ? <Check size={14} strokeWidth={2.4} aria-hidden /> : null}{o.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </Narrow>
  );
}

/** What stands over a list, in one line where there is room. @param {{ children: import('react').ReactNode }} props */
export const Over = ({ children }) => <div className="rw-over" data-part-stays="">{children}</div>;

/**
 * @param {object} props
 * @param {number} props.page @param {number} props.pages
 * @param {string} props.says            "Page 2 of 9 · 171 people"
 * @param {boolean} [props.busy]
 * @param {(page: number) => void} props.onPage
 */
export function Pages({ page, pages, says, busy, onPage }) {
  return (
    <div className="rw-pages">
      <span>{says}</span>
      {pages > 1 ? (
        <span className="rw-pages__buttons">
          <button type="button" aria-label="Previous page" disabled={page <= 1 || busy} onClick={() => onPage(page - 1)}><ChevronLeft size={18} strokeWidth={2} aria-hidden /></button>
          <button type="button" aria-label="Next page" disabled={page >= pages || busy} onClick={() => onPage(page + 1)}><ChevronRight size={18} strokeWidth={2} aria-hidden /></button>
        </span>
      ) : null}
    </div>
  );
}
