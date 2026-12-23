// The 3D scene needs a GPU to draw, so its drawing is checked by eye and by the
// build (every import must resolve); this checks that each piece a room can
// show fits inside its room.
import { describe, expect, it } from 'vitest';
import { ROOM_D, ROOM_W, STATE_KEYS, roomVisual } from './stayTwinModel';
import { STAY_MODEL_KINDS, stayModel } from './stayModelRegistry';

describe('the objects in a room', () => {
  it('ask the registry only for kinds it has, and every one stands inside its room', () => {
    const palette = new Proxy({}, { get: () => '#888888' });
    ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'DIRTY', 'CLEANING', 'MAINTENANCE'].forEach((status) => {
      roomVisual({ status }).props.forEach((kind) => {
        expect(STAY_MODEL_KINDS).toContain(kind);
        const g = stayModel(kind).build({ palette });
        g.computeBoundingBox();
        const { min, max } = g.boundingBox;
        expect(min.x, `${kind} x`).toBeGreaterThanOrEqual(-ROOM_W / 2 - 1e-6);
        expect(max.x, `${kind} x`).toBeLessThanOrEqual(ROOM_W / 2 + 1e-6);
        expect(min.z, `${kind} z`).toBeGreaterThanOrEqual(-ROOM_D / 2 - 1e-6);
        expect(max.z, `${kind} z`).toBeLessThanOrEqual(ROOM_D / 2 + 1e-6);
        expect(min.y, `${kind} y`).toBeGreaterThanOrEqual(0);
      });
    });
    expect(STATE_KEYS).toHaveLength(6);
  });
});
