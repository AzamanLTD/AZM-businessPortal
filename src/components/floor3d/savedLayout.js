/**
 * A table's saved place, as the floor plan and every card that draws the floor
 * read it: from the table's own `metadata` the server keeps, in plan pixels.
 * A table with no saved place gets the next free spot on a four-wide grid.
 * Kept here so the Floor page and the Home card can never disagree.
 */
import { asNumber } from '@/lib/restaurantModel';
import { recordedSize, tableDimensions, tileSize } from './floor3dSupport';

const defaultSpot = (index) => ({ positionX: 40 + (index % 4) * 140, positionY: 30 + Math.floor(index / 4) * 130 });

export function savedLayoutOf(table, index) {
  const meta = table.metadata || {};
  const spot = defaultSpot(index);
  const shape = meta.shape === 'round' ? 'round' : 'rectangle';
  const size = recordedSize(meta.size);
  const seats = asNumber(meta.seats);
  // The tile is the table and its chairs: it follows the size, and a long table grows with its seats.
  const { w, h } = tileSize(tableDimensions(shape, size, seats));
  return {
    x: asNumber(meta.positionX) ?? spot.positionX,
    y: asNumber(meta.positionY) ?? spot.positionY,
    rotation: asNumber(meta.rotation) ?? 0,
    shape, size, seats, w, h,
  };
}
