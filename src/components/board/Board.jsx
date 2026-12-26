/**
 * The pieces a morning board is put together from, the same in both portals:
 *
 *   Box         a figure and its drawing: a small name, a very large figure
 *               with its unit small and pale, and one line that says in words
 *               what the figure means
 *   BeforeNow   two lines over each other, before and now, with a point on now
 *   UsualDay    a line of days over the hatched range of a usual one, and a
 *               dark tag on the day looked at
 *   Share       a bar filled so far, with its mark
 *   Ring        the same as a ring
 *   Deck        cards lying over each other, one of them out whole
 *   Linked      one thing, the things it divides into, and what they come to,
 *               joined by thin lines with round corners
 *   DayStrip    the days in a row under a dark window that is dragged
 *
 * Each draws what it is given and asks for nothing. What is not known is "—"
 * and has no drawing. Colours are in styles/board.css.
 */
import { Link } from 'react-router-dom';
import {
  useCallback, useId, useLayoutEffect, useRef, useState,
} from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronRight } from '@/components/icons';
import {
  fit, placed, smooth, thread, usual,
} from './days';

const plain = (n) => n.toLocaleString('en-GB');

// ── Figures ──────────────────────────────────────────────────────────────────

/** A figure with what stands small and pale after it. @param {{ value: string|null, small?: import('react').ReactNode, size?: 'l'|'m' }} props */
export function Big({ value, small, size = 'l' }) {
  return (
    <span className="bd-big" data-size={size} {...(value === null ? { 'data-unknown': '' } : {})}>
      {value === null ? '—' : value}
      {value !== null && small ? <span className="bd-big__small">{small}</span> : null}
    </span>
  );
}

/** Which way, and by how much. @param {{ change: ReturnType<typeof import('./days').compare> }} props */
export function Change({ change }) {
  // No change is said in words under the figure; a sign for it says nothing.
  if (!change || change.way === 'same') return null;
  const Arrow = change.way === 'up' ? ArrowUpRight : change.way === 'down' ? ArrowDownRight : null;
  return (
    <span className="bd-change" data-way={change.way} title={change.words}>
      {Arrow ? <Arrow size={13} strokeWidth={2.2} aria-hidden /> : null}{change.chip}
    </span>
  );
}

/**
 * @param {object} props
 * @param {string} props.name
 * @param {string} [props.tone]                          the subject's colour; without one the box is paper
 * @param {any} [props.icon]
 * @param {import('react').ReactNode} [props.end]        at the right of the name (a change, a count)
 * @param {string} [props.says]                          the line that says what it means
 * @param {string} [props.why]                           instead of the drawing, when the figure is not known
 * @param {() => void} [props.onOpen]                    the box leads to a page
 * @param {string} [props.openName]                      what is said of that
 * @param {string} [props.className]
 * @param {string} [props.testId]
 * @param {import('react').ReactNode} [props.figure]
 * @param {import('react').ReactNode} [props.children]   the drawing
 */
export function Box({
  name, tone, icon: Icon, end, says, why, onOpen, openName, className = '', testId, figure, children,
}) {
  return (
    <section className={`bd-box ${className}`} data-tone={tone} data-testid={testId} aria-label={name}>
      <div className="bd-box__top">
        {Icon ? <span className="bd-box__icon"><Icon size={17} strokeWidth={1.75} aria-hidden /></span> : null}
        <span className="bd-box__name">{name}</span>
        {end}
      </div>
      <div className="bd-box__figure">{figure}</div>
      {why ? <p className="bd-box__says">{why}</p> : (
        <>
          {says ? <p className="bd-box__says">{says}</p> : null}
          {children ? <div className="bd-box__drawing">{children}</div> : null}
        </>
      )}
      {onOpen ? <button type="button" className="bd-box__open" aria-label={openName || `Open ${name}`} onClick={onOpen}><ChevronRight size={16} strokeWidth={2} aria-hidden /></button> : null}
    </section>
  );
}

// ── Drawings ─────────────────────────────────────────────────────────────────

/**
 * Two lines: the days before, pale, and these days, with a point on the last.
 * It reaches both edges of its box.
 * @param {{ now: number[]|null, then: number[]|null }} props
 */
export function BeforeNow({ now, then }) {
  if (!now || now.length < 2) return null;
  const box = { width: 300, top: 8, bottom: 62, most: Math.max(1, ...now, ...(then || [])) };
  const line = placed(now, box);
  const [x, y] = line[line.length - 1];
  return (
    <div className="bd-lines" aria-hidden>
      <svg viewBox="0 0 300 70" preserveAspectRatio="none" focusable="false">
        {then ? <path className="bd-lines__then" d={smooth(placed(then, box))} /> : null}
        <path className="bd-lines__now" d={smooth(line)} />
      </svg>
      <i className="bd-lines__point" style={{ left: `${(x / 300) * 100}%`, top: `${(y / 70) * 100}%` }} />
    </div>
  );
}

/**
 * A line of days over the hatched range of a usual day. What goes over the
 * range is filled. A dark tag stands on the day looked at.
 * @param {object} props
 * @param {number[]|null} props.days
 * @param {string[]} props.names                  each day's name, for its tag
 * @param {{ from: number, to: number }} props.span  the days chosen: the others are pale
 * @param {(n: number) => string} [props.say]
 */
export function UsualDay({ days, names, span, say = plain }) {
  const id = useId();
  const [on, setOn] = useState(/** @type {number|null} */ (null));
  if (!days || days.length < 2) return null;
  const range = usual(days);
  const box = { width: 600, top: 34, bottom: 118, most: Math.max(1, ...days, range ? range.high : 0) };
  const line = placed(days, box);
  const drawn = smooth(line);
  const under = `${drawn}L600,120L0,120Z`;
  const yOf = (v) => box.bottom - (v / box.most) * (box.bottom - box.top);
  // At rest the tag is on the best of the days chosen.
  const chosen = days.slice(span.from, span.to + 1);
  const best = span.from + chosen.indexOf(Math.max(...chosen));
  const at = on ?? best;
  const [x, y] = line[at];
  const left = (line[span.from][0] / 600) * 100;
  const right = (line[span.to][0] / 600) * 100;
  const follow = (e) => {
    const b = e.currentTarget.getBoundingClientRect();
    if (b.width) setOn(Math.min(days.length - 1, Math.max(0, Math.round(((e.clientX - b.left) / b.width) * (days.length - 1)))));
  };
  return (
    <div className="bd-usual" onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setOn(null)} role="img" aria-label={`${names[best]} was the best of these days with ${say(days[best])}${range ? `. A usual day is ${say(range.middle)}` : ''}`}>
      <svg viewBox="0 0 600 120" preserveAspectRatio="none" focusable="false" aria-hidden>
        <defs>
          <pattern id={`${id}h`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" className="bd-usual__hatch" /></pattern>
          <clipPath id={`${id}o`}><rect x="0" y="0" width="600" height={range ? yOf(range.high) : 0} /></clipPath>
        </defs>
        <path className="bd-usual__under" d={under} />
        {range ? <rect className="bd-usual__range" x="0" width="600" y={yOf(range.high)} height={Math.max(3, yOf(range.low) - yOf(range.high))} fill={`url(#${id}h)`} /> : null}
        {range ? <path className="bd-usual__over" d={under} clipPath={`url(#${id}o)`} /> : null}
        <path className="bd-usual__line" d={drawn} />
      </svg>
      <i className="bd-usual__veil" style={{ left: 0, width: `${left}%` }} aria-hidden />
      <i className="bd-usual__veil" style={{ left: `${right}%`, right: 0 }} aria-hidden />
      <span className="bd-usual__stem" style={{ left: `${(x / 600) * 100}%`, top: `${(y / 120) * 100}%` }} aria-hidden />
      <span className="bd-usual__tag" style={{ left: `clamp(76px, ${(x / 600) * 100}%, calc(100% - 76px))` }} aria-hidden>
        <b>{say(days[at])}</b>{names[at]}
      </span>
    </div>
  );
}

/** How much of the whole, as a bar with its mark. @param {{ part: number, whole: number }} props */
export function Share({ part, whole }) {
  const share = whole > 0 ? Math.min(1, part / whole) : 0;
  return <div className="bd-share" aria-hidden><i style={{ width: `${share * 100}%` }} /><b style={{ left: `${share * 100}%` }} /></div>;
}

/** How much of the whole, as a ring around what is given. @param {{ part: number, whole: number, children?: import('react').ReactNode }} props */
export function Ring({ part, whole, children }) {
  const share = whole > 0 ? Math.min(1, part / whole) : 0;
  const round = 2 * Math.PI * 42;
  return (
    <div className="bd-ring">
      <svg viewBox="0 0 100 100" aria-hidden focusable="false">
        <circle className="bd-ring__whole" cx="50" cy="50" r="42" />
        <circle className="bd-ring__part" cx="50" cy="50" r="42" strokeDasharray={`${share * round} ${round}`} transform="rotate(-90 50 50)" />
      </svg>
      <div className="bd-ring__in">{children}</div>
    </div>
  );
}

// ── The deck ─────────────────────────────────────────────────────────────────

/**
 * Cards lying over each other. One is out whole: what it is, its figure, what
 * to do about it. The others show their name and figure; pressing one brings
 * it out. The first comes out by itself. A card with an address (`to`) is a
 * link: once it is out, its head and its button lead there.
 * @param {object} props
 * @param {Array<{ key: string, name: string, icon?: any, count: import('react').ReactNode, says: string, act: string, to?: string, onAct?: () => void, quiet?: boolean, tone?: string|null, tag?: import('react').ReactNode, testId?: string }>} props.cards
 * @param {string} props.label
 */
export function Deck({ cards, label }) {
  const [out, setOut] = useState(/** @type {string|null} */ (null));
  const first = cards.find((c) => !c.quiet)?.key;
  const shown = cards.some((c) => c.key === out) ? out : first;
  return (
    <div className="bd-deck" role="group" aria-label={label}>
      {cards.map((card, i) => {
        const Icon = card.icon;
        const open = card.key === shown;
        const leads = card.quiet || open;
        const Head = /** @type {any} */ (card.to ? Link : 'button');
        const Act = Head;
        const head = card.to
          ? { to: card.to, onClick: (/** @type {any} */ e) => { if (!leads && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); setOut(card.key); } } }
          : { type: 'button', onClick: () => { if (leads) card.onAct?.(); else setOut(card.key); } };
        return (
          <div className="bd-card" key={card.key} data-out={open || undefined} data-quiet={card.quiet || undefined} style={{ zIndex: i + 1 }}>
            <Head {...head} className="bd-card__head" aria-expanded={open} data-tone={card.tone || undefined} data-testid={card.testId}>
              {Icon ? <span className="bd-card__icon"><Icon size={18} strokeWidth={1.75} aria-hidden /></span> : null}
              <span className="bd-card__name">{card.name}{card.tag}</span>
              <span className="bd-card__count">{card.count}</span>
            </Head>
            {open ? (
              <div className="bd-card__body">
                <p className="bd-card__says">{card.says}</p>
                <Act {...(card.to ? { to: card.to } : { type: 'button', onClick: card.onAct })} className="bd-card__act">{card.act}<ChevronRight size={16} strokeWidth={2} aria-hidden /></Act>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

// ── Linked things ────────────────────────────────────────────────────────────

/** One step of the linked rows: a row's height and the space under it. */
const ROW = 52;
const TALL = 44;

/** The lines between one thing and the rows. @param {{ rows: Array<{ key: string, on: boolean }>, mirror?: boolean }} props */
function Threads({ rows, mirror }) {
  const high = rows.length * ROW - (ROW - TALL);
  const middle = high / 2;
  return (
    <svg className="bd-threads" width="64" height={high} viewBox={`0 0 64 ${high}`} aria-hidden focusable="false">
      {/* The ones with nothing on them first, so a live line is never under a dead one. */}
      {[...rows.map((row, i) => ({ ...row, i }))].sort((a, b) => Number(a.on) - Number(b.on)).map((row) => {
        const y = row.i * ROW + TALL / 2;
        return <path key={row.key} data-on={row.on || undefined} d={mirror ? thread(0, y, 64, middle) : thread(0, middle, 64, y)} />;
      })}
    </svg>
  );
}

/**
 * What comes in, the rows it divides into, and what they come to.
 * @param {object} props
 * @param {import('react').ReactNode} props.start
 * @param {Array<{ key: string, name: string, icon: any, on: boolean, count: string, more?: string, onOpen?: () => void, testId?: string }>} props.rows
 * @param {import('react').ReactNode} props.end
 */
export function Linked({ start, rows, end }) {
  return (
    <div className="bd-linked">
      <div className="bd-linked__start">{start}</div>
      <Threads rows={rows} />
      <div className="bd-linked__rows">
        {rows.map((row) => {
          const Icon = row.icon;
          return (
            <button key={row.key} type="button" className="bd-pill" data-on={row.on || undefined} data-testid={row.testId} onClick={row.onOpen}>
              <span className="bd-pill__icon"><Icon size={18} strokeWidth={1.75} aria-hidden /></span>
              <span className="bd-pill__name">{row.name}</span>
              <span className="bd-pill__count">{row.count}</span>
              {row.more ? <span className="bd-pill__more">{row.more}</span> : null}
            </button>
          );
        })}
      </div>
      <Threads rows={rows} mirror />
      <div className="bd-linked__end">{end}</div>
    </div>
  );
}

// ── The strip of days ────────────────────────────────────────────────────────

const LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "26 Dec" from "2026-12-26". */
export const dayName = (day) => `${Number(day.slice(8))} ${MONTH[Number(day.slice(5, 7)) - 1]}`;

/**
 * The days in a row, each with a small bar, under a dark window. Drag the
 * window, or one of its ends; press a day to bring the window to it; or use
 * the arrow keys on either end.
 * @param {object} props
 * @param {string[]} props.days                     "2026-12-26", the oldest first
 * @param {number[]|null} props.bars                what each day's bar stands for
 * @param {{ from: number, to: number }} props.span
 * @param {(span: { from: number, to: number }) => void} props.onSpan
 * @param {(span: { from: number, to: number }) => void} [props.onRest]  the window was let go
 * @param {string} props.label
 */
export function DayStrip({
  days, bars, span, onSpan, onRest = () => {}, label,
}) {
  const track = useRef(/** @type {any} */ (null));
  const held = useRef(/** @type {any} */ (null));
  const most = Math.max(1, ...(bars || [0]));
  const count = days.length;

  const dayAt = (e) => {
    const box = track.current.getBoundingClientRect();
    return Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * count)));
  };
  const take = (part) => (e) => {
    e.preventDefault(); e.stopPropagation();
    held.current = { part, at: dayAt(e), span, last: span };
    track.current.setPointerCapture?.(e.pointerId);
  };
  const follow = (e) => {
    const h = held.current;
    if (!h) return;
    const moved = dayAt(e) - h.at;
    const next = h.part === 'from' ? { from: Math.min(h.span.to, Math.max(0, h.span.from + moved)), to: h.span.to }
      : h.part === 'to' ? { from: h.span.from, to: Math.max(h.span.from, Math.min(count - 1, h.span.to + moved)) }
        : fit({ from: h.span.from + moved, to: h.span.to + moved }, count);
    if (next.from !== h.last.from || next.to !== h.last.to) { h.last = next; onSpan(next); }
  };
  const drop = () => { if (held.current) { const { last } = held.current; held.current = null; onRest(last); } };
  const put = (next) => { onSpan(next); onRest(next); };
  const press = (e) => {
    if (held.current) return;
    const long = span.to - span.from;
    const day = dayAt(e);
    if (day < span.from || day > span.to) put(fit(day > span.to ? { from: day - long, to: day } : { from: day, to: day + long }, count));
  };
  const key = (part) => (e) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    put(part === 'from' ? { from: Math.min(span.to, Math.max(0, span.from + step)), to: span.to } : { from: span.from, to: Math.max(span.from, Math.min(count - 1, span.to + step)) });
  };

  const end = (part, day, least, top) => (
    <span className="bd-strip__end" data-end={part} role="slider" tabIndex={0} aria-label={part === 'from' ? 'First day' : 'Last day'}
      aria-valuemin={least} aria-valuemax={top} aria-valuenow={day} aria-valuetext={dayName(days[day])} onPointerDown={take(part)} onKeyDown={key(part)} />
  );
  return (
    <div className="bd-strip" role="group" aria-label={label} data-testid="day-strip">
      <div className="bd-strip__track" ref={track} onPointerMove={follow} onPointerUp={drop} onPointerCancel={drop} onClick={press} style={/** @type {any} */ ({ '--days': count })}>
        <div className="bd-strip__window" style={{ left: `${(span.from / count) * 100}%`, width: `${((span.to - span.from + 1) / count) * 100}%` }} onPointerDown={take('whole')} onClick={(e) => e.stopPropagation()}>
          {end('from', span.from, 0, span.to)}{end('to', span.to, span.from, count - 1)}
        </div>
        {days.map((day, i) => {
          const first = i === 0 || day.endsWith('-01');
          return (
            <span className="bd-strip__day" key={day} data-on={(i >= span.from && i <= span.to) || undefined} aria-hidden>
              <i style={{ height: bars ? `${Math.max(bars[i] ? 12 : 0, (bars[i] / most) * 100)}%` : 0 }} />
              <b>{Number(day.slice(8))}</b>
              <small>{first ? MONTH[Number(day.slice(5, 7)) - 1] : LETTER[new Date(`${day}T00:00:00Z`).getUTCDay()]}</small>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** How many days have room side by side in a box. @param {number} [each] pixels a day needs */
export function useRoomForDays(each = 26) {
  const box = useRef(/** @type {any} */ (null));
  const [room, setRoom] = useState(30);
  const measure = useCallback((width) => { if (width) setRoom(width / 30 >= each ? 30 : 14); }, [each]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    measure(el.getBoundingClientRect().width);
    const watch = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, [measure]);
  return /** @type {[any, number]} */ ([box, room]);
}
