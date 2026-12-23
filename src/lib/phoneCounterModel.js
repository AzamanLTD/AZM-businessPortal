// src/lib/phoneCounterModel.js
// Where the server's seat cells go on the phone's drawing of the coach.
// Pure functions: no requests, no React.

import { gridCols, toPesewas } from '@/lib/transitCounterModel';

const SEAT = 'minmax(48px, 60px)';
const AISLE = '24px';

/**
 * The tracks of the drawing. The walkway is a column inside the coach that the
 * operator left without a seat in any row. A map with no such column gets a gap
 * down the middle of four or more even columns, as the wider seat grid does.
 * `track(col)` is the track of a server column; `aisleTrack` is null when there is no aisle.
 */
export function coachPlan(cells) {
  const list = cells || [];
  const cols = gridCols(list);
  const seats = list.filter((c) => c.status !== 'SPACE');
  const taken = new Set(seats.map((c) => c.col));
  const walkways = [];
  for (let col = Math.min(...taken) + 1; col < Math.max(...taken); col += 1) if (!taken.has(col)) walkways.push(col);
  const gapAfter = walkways.length === 0 && cols >= 4 && cols % 2 === 0 ? cols / 2 : 0;

  const tracks = [];
  for (let col = 1; col <= cols; col += 1) {
    tracks.push(walkways.includes(col) ? AISLE : SEAT);
    if (col === gapAfter) tracks.push(AISLE);
  }
  return {
    template: tracks.join(' '),
    track: (col) => (gapAfter && col > gapAfter ? col + 1 : col),
    aisleTrack: gapAfter ? gapAfter + 1 : walkways[0] ?? null,
    rowNumbers: [...new Set(seats.map((c) => c.row))].sort((a, b) => a - b),
    rows: list.reduce((most, c) => Math.max(most, Number(c.row) || 0), 0),
  };
}

/** A seat's own fare, short enough for the seat: "30", or "30.50". */
export function seatFare(fareGhs) {
  const p = toPesewas(fareGhs);
  if (p === null) return '—';
  return p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2);
}
