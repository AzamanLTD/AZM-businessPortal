/**
 * The weave: a thin woven band in the business's colours.
 *
 * Each page has its own pattern, worked out from the page's address, so a
 * spine can be recognised before its title is read. The pattern is the same
 * every time for the same page; only its colours follow the look.
 */

const TONES = ['var(--accent)', 'var(--accent-2)', 'var(--accent-3)', 'var(--accent-edge)', 'var(--accent-ink)'];

function seeded(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}

/** The band for `seed` as a CSS background-image. */
export function weaveOf(seed, { vertical = false } = {}) {
  const next = seeded(String(seed));
  const blocks = 5 + (next() % 3);
  const stops = [];
  let at = 0;
  let last = -1;
  for (let i = 0; i < blocks; i += 1) {
    const width = 3 + (next() % 7);
    let tone = next() % TONES.length;
    if (tone === last) tone = (tone + 1) % TONES.length; // two neighbours never match
    last = tone;
    stops.push(`${TONES[tone]} ${at}px ${at + width}px`);
    at += width;
  }
  return `repeating-linear-gradient(${vertical ? '180deg' : '90deg'}, ${stops.join(', ')})`;
}

export function Weave({ seed, vertical = false, className = '', style = undefined }) {
  return (
    <span
      aria-hidden
      className={`az-weave ${className}`}
      style={{ backgroundImage: weaveOf(seed, { vertical }), ...style }}
    />
  );
}
