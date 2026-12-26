/**
 * How something stands, as a small drawing in the colour of the words beside
 * it. Never a coloured dot.
 *
 *   live      it is happening now: three bars that rise and fall
 *   paused    it is on hold: two bars standing still
 *   waiting   somebody has to act: a ring, a quarter of it drawn
 *   done      a tick
 *   stopped   a cross
 *
 * Only `live` moves, and only while the server says it is going on. With less
 * movement asked for, the bars stand at three heights, so it still reads.
 * The words beside it say the state; the drawing is silent to a screen reader.
 */
const SHAPES = {
  paused: <path d="M4.5 3v8M9.5 3v8" />,
  waiting: <><circle cx="7" cy="7" r="5" opacity="0.32" /><path d="M7 2a5 5 0 0 1 5 5" /></>,
  done: <path d="m2.8 7.4 2.9 2.9 5.6-6.4" />,
  stopped: <path d="m3.6 3.6 6.8 6.8M10.4 3.6l-6.8 6.8" />,
};

/** @param {{ of: 'live'|'paused'|'waiting'|'done'|'stopped' }} props */
export function StateMark({ of }) {
  if (of === 'live') return <span className="st-bars" data-mark="live" aria-hidden><b /><b /><b /></span>;
  if (!SHAPES[of]) return null;
  return (
    <svg className="st-mark" data-mark={of} viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {SHAPES[of]}
    </svg>
  );
}

/** A broken line that runs slowly round a house-shaped picture: this person is at work now. */
export function LiveRing({ on = true, children }) {
  if (!on) return children;
  return (
    <span className="st-ring">
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
        <rect x="1.5" y="1.5" width="45" height="45" rx="16.5" pathLength="100" strokeDasharray="38 12" />
      </svg>
      {children}
    </span>
  );
}
