// src/components/transit/PhoneCounter.jsx
// The station counter on a phone: one step on the screen at a time. These parts
// only draw. What may be sold, and every request, stays in pages/TransitCounter.jsx.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronLeft } from '@/components/icons';
import { clock, ghs, sortCells } from '@/lib/transitView';
import { coachPlan, seatFare } from '@/lib/phoneCounterModel';
import './phoneCounter.css';

const PHONE = '(max-width: 767px)';
const phoneQuery = () => {
  try { return window.matchMedia?.(PHONE) || null; } catch { return null; }
};
const watchPhone = (tell) => {
  const mq = phoneQuery();
  mq?.addEventListener?.('change', tell);
  return () => mq?.removeEventListener?.('change', tell);
};
const isPhone = () => phoneQuery()?.matches === true;

/** Whether the screen is a phone's; it follows a turn of the phone or a resize. */
export const usePhone = () => useSyncExternalStore(watchPhone, isPhone, () => false);

/**
 * One step: a head, a part that scrolls, and a foot that stays in reach.
 * Moving to a step puts the focus on its title, so a screen reader says where it is.
 */
export function PhoneStep({ name, title, lede, onBack, backLabel, action, band = false, foot, children }) {
  const heading = useRef(null);
  const last = useRef(name);
  useEffect(() => {
    if (last.current === name) return;
    last.current = name;
    heading.current?.focus({ preventScroll: true });
  }, [name]);
  return (
    <div className="pc" data-testid={`phone-step-${name}`} data-step={name}>
      <div className={band ? 'pc__head pc__head--band' : 'pc__head'}>
        {onBack && (
          <button type="button" className="pc__back" onClick={onBack} aria-label={backLabel}>
            <ChevronLeft size={22} strokeWidth={2} aria-hidden />
          </button>
        )}
        <div className="pc__title">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {lede && <p>{lede}</p>}
        </div>
        {action}
      </div>
      {/* Keyed, so each step starts at its top. */}
      <div className="pc__body" key={name}>{children}</div>
      {foot && <div className="pc__foot">{foot}</div>}
    </div>
  );
}

/** What the trip on sale is, in the band over the seats and over the buyer. */
export const tripLine = (trip) => [clock(trip.departureAt), trip.vehicle?.licensePlate, trip.sellable ? ghs(trip.fareGhs).replace(/\s/g, '\u00a0') : 'No cedi fare'].filter(Boolean).join(' · ');

/** The colours of the seats, in words. */
export function CoachLegend() {
  return (
    <ul className="pc-legend" aria-label="What the seats show">
      <li data-seat="free">Free</li>
      <li data-seat="chosen">Yours</li>
      <li data-seat="sold">Sold</li>
      <li data-seat="held">Held or blocked</li>
    </ul>
  );
}

/**
 * The coach from above, windscreen at the top: the server's cells at the
 * server's rows and columns. `look(cell)` answers { kind, word } for a seat.
 */
export function Coach({ desktop, cells, look, locked, onToggle }) {
  const plan = coachPlan(cells);
  const box = useRef(null);
  const [span, setSpan] = useState(null);

  const measure = useCallback(() => {
    const el = box.current;
    if (!el || !el.clientHeight || el.scrollHeight <= el.clientHeight + 1) { setSpan(null); return; }
    const each = el.scrollHeight / plan.rows;
    const from = Math.min(plan.rows, Math.floor((el.scrollTop + each / 2) / each) + 1);
    const to = Math.max(from, Math.min(plan.rows, Math.round((el.scrollTop + el.clientHeight) / each)));
    setSpan((was) => (was?.from === from && was?.to === to ? was : { from, to }));
  }, [plan.rows]);
  useLayoutEffect(() => {
    measure();
    // The seats also gain and lose room when a notice, or the line under them, comes and goes.
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (watch && box.current) watch.observe(box.current);
    window.addEventListener('resize', measure);
    return () => { watch?.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure]);

  return (
    <div className="pc-coach" role="group" aria-label="Seats, front of the vehicle first">
      <div className="pc-coach__glass">
        <svg className="pc-coach__wheel" viewBox="0 0 24 24" width="24" height="24" role="img" aria-label="Driver">
          <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /><path d="M3.5 10.5 9.6 11.4M20.5 10.5 14.4 11.4M12 14.5V21" />
        </svg>
        <span>Front</span>
      </div>
      <div className="pc-coach__seats" ref={box} onScroll={measure} data-testid="coach-seats">
        <div className="pc-coach__grid" style={{ gridTemplateColumns: plan.template }}>
          {plan.aisleTrack && plan.rowNumbers.map((row) => (
            <span key={`row-${row}`} className="pc-coach__row" aria-hidden style={{ gridRow: row, gridColumn: plan.aisleTrack }}>{row}</span>
          ))}
          {sortCells(cells).filter((cell) => cell.status !== 'SPACE').map((cell) => {
            const { kind, word } = look(cell);
            const open = kind === 'free' || kind === 'chosen';
            const Seat = desktop && !open ? 'span' : 'button';
            return (
              <Seat
                key={cell.seatId}
                {...(Seat === 'button' ? { type: 'button', disabled: !open || locked } : { role: 'img' })}
                className="pc-seat"
                data-seat={kind}
                style={{ gridRow: cell.row, gridColumn: plan.track(cell.col) }}
                title={`Seat ${cell.seatId}: ${word}`}
                aria-label={`Seat ${cell.seatId}: ${word}`}
                aria-pressed={open ? kind === 'chosen' : undefined}
                onClick={() => onToggle(cell.seatId)}
              >
                <span>{cell.seatId}</span>
                <small>{open ? seatFare(cell.fareGhs) : kind === 'sold' ? 'Sold' : cell.status === 'HELD' ? 'Held' : 'Blocked'}</small>
              </Seat>
            );
          })}
        </div>
      </div>
      {span && <p className="pc-coach__span">Rows {span.from}–{span.to} of {plan.rows}</p>}
    </div>
  );
}
