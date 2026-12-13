import { useCallback, useRef, useState } from 'react';
import { Plane, Vector3 } from 'three';
import { dragTo, snapRotation } from './gridMath';

const FLOOR = new Plane(new Vector3(0, 1, 0), 0);

/**
 * Select, drag and rotate for one item on the floor, written once for every twin.
 * Spread the returned `bind` onto a <mesh> or <group>.
 *
 *   const { bind, selected, dragging } = usePickDrag({
 *     position: [x, z], onSelect, onMove([x, z]), onDrop([x, z]), onRotate(rad),
 *   });
 *
 * Moves snap to the 10 cm grid, turns (hold Shift while dragging) to 15 degrees.
 * Nothing is committed to the server here: the caller decides, and shows the
 * 'pending' state until the server confirms.
 */
export function usePickDrag({ position = [0, 0], rotation = 0, onSelect, onMove, onDrop, onRotate, snap = true } = {}) {
  const [dragging, setDragging] = useState(false);
  const grab = useRef([0, 0]);
  const last = useRef(position);
  const hit = useRef(new Vector3());

  const floorPoint = useCallback((e) => (e.ray.intersectPlane(FLOOR, hit.current) ? [hit.current.x, hit.current.z] : null), []);

  const onPointerDown = useCallback((e) => {
    e.stopPropagation();
    const p = floorPoint(e);
    grab.current = p ? [p[0] - position[0], p[1] - position[1]] : [0, 0];
    last.current = position;
    e.target?.setPointerCapture?.(e.pointerId);
    setDragging(true);
    onSelect?.(e);
  }, [floorPoint, position, onSelect]);

  const onPointerMove = useCallback((e) => {
    if (!dragging) return;
    const p = floorPoint(e);
    if (!p) return;
    if (e.shiftKey && onRotate) {
      onRotate(snapRotation(Math.atan2(p[0] - position[0], p[1] - position[1]) || rotation));
      return;
    }
    const next = dragTo(p, grab.current, { snap });
    if (next[0] !== last.current[0] || next[1] !== last.current[1]) {
      last.current = next;
      onMove?.(next);
    }
  }, [dragging, floorPoint, onMove, onRotate, position, rotation, snap]);

  const end = useCallback((e) => {
    if (!dragging) return;
    e.target?.releasePointerCapture?.(e.pointerId);
    setDragging(false);
    onDrop?.(last.current);
  }, [dragging, onDrop]);

  return {
    dragging,
    bind: { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end },
  };
}
