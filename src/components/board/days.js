/**
 * The sums and the shapes of the board. Pure functions: a component hands in
 * the days it was given and gets back figures, words and lines to draw.
 *
 * A row of days is a list of numbers, the oldest first. `null` instead of a
 * list means the days are not known: nothing is drawn and nothing is said of
 * them, and never a 0.
 */

/** @typedef {{ from: number, to: number }} Span  the first and the last day chosen, both in it */

export const sum = (list) => list.reduce((a, b) => a + b, 0);

/** The days chosen. */
export const within = (list, { from, to }) => (list ? list.slice(from, to + 1) : null);

/** As many days as were chosen, right before them; null when that far back is not known. */
export function before(list, { from, to }) {
  const long = to - from + 1;
  return list && from - long >= 0 ? list.slice(from - long, from) : null;
}

/** "the day before", "the 7 days before". */
export const beforeWords = ({ from, to }) => (to === from ? 'the day before' : `the ${to - from + 1} days before`);

/**
 * How these days compare with as many before them, in words, and which way.
 * @param {number|null} now
 * @param {number|null} then
 * @param {Span} span
 * @param {(n: number) => string} [say]  how an amount is written
 * @returns {{ way: 'up'|'down'|'same', chip: string, words: string } | null}
 */
export function compare(now, then, span, say = (n) => n.toLocaleString('en-GB')) {
  if (now === null || then === null) return null;
  const than = beforeWords(span);
  if (now === then) return { way: 'same', chip: '=', words: now ? `The same as ${than}` : `None, as in ${than}` };
  const more = now > then;
  const by = Math.abs(now - then);
  // A share of a small number says little: "up 300%" from one order.
  const chip = then >= 10 ? `${more ? '+' : '−'}${Math.round((by / then) * 100)}%` : `${more ? '+' : '−'}${say(by)}`;
  return { way: more ? 'up' : 'down', chip, words: `${say(by)} ${more ? 'more' : 'less'} than ${than}` };
}

/**
 * The usual range of a day: the middle half of the days before the last one.
 * Too few days, or days that are mostly empty, have no usual.
 * @param {number[]|null} list
 * @returns {{ low: number, high: number, middle: number } | null}
 */
export function usual(list) {
  if (!list || list.length < 8) return null;
  const old = list.slice(0, -1).sort((a, b) => a - b);
  const at = (q) => { const i = (old.length - 1) * q; const lo = Math.floor(i); return old[lo] + (old[Math.min(lo + 1, old.length - 1)] - old[lo]) * (i - lo); };
  const [low, middle, high] = [at(0.25), at(0.5), at(0.75)];
  return high > 0 && middle > 0 ? { low, high, middle } : null;
}

const r = (n) => Math.round(n * 100) / 100;

/**
 * A smooth line through points that never goes past them (monotone cubic), so
 * a day of 0 is drawn at 0 and not under it.
 * @param {Array<[number, number]>} points
 */
export function smooth(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M${r(points[0][0])},${r(points[0][1])}`;
  const n = points.length;
  const slope = [];
  for (let i = 0; i < n - 1; i += 1) slope.push((points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0]));
  const lean = points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    if (slope[i - 1] * slope[i] <= 0) return 0;
    return (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i]);
  });
  let d = `M${r(points[0][0])},${r(points[0][1])}`;
  for (let i = 0; i < n - 1; i += 1) {
    const [x0, y0] = points[i]; const [x1, y1] = points[i + 1]; const third = (x1 - x0) / 3;
    d += `C${r(x0 + third)},${r(y0 + lean[i] * third)} ${r(x1 - third)},${r(y1 - lean[i + 1] * third)} ${r(x1)},${r(y1)}`;
  }
  return d;
}

/** Where each of `list` stands in a box, its highest being `most`. @returns {Array<[number, number]>} */
export function placed(list, { width, top, bottom, most }) {
  const step = list.length > 1 ? width / (list.length - 1) : 0;
  return list.map((v, i) => [list.length > 1 ? i * step : width / 2, most > 0 ? bottom - (v / most) * (bottom - top) : bottom]);
}

/**
 * A line that leaves one thing level, turns with a round corner, and reaches
 * another level: the thread between two linked things.
 */
export function thread(x0, y0, x1, y1, round = 14) {
  if (Math.abs(y1 - y0) < 1) return `M${x0},${y0}H${x1}`;
  const mid = (x0 + x1) / 2;
  const c = Math.min(round, Math.abs(y1 - y0) / 2, Math.abs(x1 - x0) / 2);
  const down = y1 > y0 ? 1 : -1;
  return `M${x0},${y0}H${r(mid - c)}Q${mid},${y0} ${mid},${r(y0 + down * c)}V${r(y1 - down * c)}Q${mid},${y1} ${r(mid + c)},${y1}H${x1}`;
}

/** Keep a span inside the days there are, at least one day long. @param {Span} span @param {number} days */
export function fit({ from, to }, days) {
  const long = Math.min(days, Math.max(1, to - from + 1));
  const start = Math.min(days - long, Math.max(0, from));
  return { from: start, to: start + long - 1 };
}
