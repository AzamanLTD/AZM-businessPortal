/**
 * What the ground of a place says on a plan, a rack or a calendar, never
 * by a coloured label: taken is the business's own colour, free is the page's
 * own white, booked is light grey,
 * dirty or being worked on is hatched, out of use has a broken edge. The
 * words always stand on it too. `soft` is for a second, quieter line.
 */
const HATCH = 'repeating-linear-gradient(135deg, var(--surface-sunk) 0 5px, var(--surface) 5px 10px)';

export const GROUND = {
  free: { background: 'var(--surface)', color: 'var(--text)', soft: 'var(--text-2)', edge: 'var(--line-firm)', line: 'solid' },
  booked: { background: 'var(--surface-sunk)', color: 'var(--text)', soft: 'var(--text-2)', edge: 'var(--line-firm)', line: 'solid' },
  taken: { background: 'var(--accent)', color: 'var(--accent-text)', soft: 'var(--accent-text)', edge: 'var(--accent)', line: 'solid' },
  work: { background: HATCH, color: 'var(--text)', soft: 'var(--text-2)', edge: 'var(--line-firm)', line: 'solid' },
  out: { background: 'transparent', color: 'var(--text-3)', soft: 'var(--text-3)', edge: 'var(--line-firm)', line: 'dashed' },
};
export const groundOf = (name) => GROUND[name] || GROUND.booked;

/** The same as a style for one element. */
export const groundStyle = (name) => {
  const g = groundOf(name);
  return { background: g.background, color: g.color, border: `1px ${g.line} ${g.edge}` };
};
