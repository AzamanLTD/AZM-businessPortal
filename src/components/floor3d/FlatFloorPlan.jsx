/**
 * The flat 2D floor plan: the same twin with nothing on a GPU. It is the floor
 * for reduced motion and for browsers with no WebGL2, the view while the 3D
 * loads, and the keyboard way to arrange tables.
 *
 * A table's status is the word on it, and its ground says the same at a
 * glance: guests at it in the business's own colour, free white, being cleaned
 * hatched; an unknown status is a grey "—". Each tile is wrapped in TwinStateFrame,
 * so a change the server has not confirmed shows dashed with "updating…".
 *
 * Arranging (when `editing`): drag a tile with the mouse (10 px grid), or focus
 * it and use the arrow keys (one 10 cm step, Shift for a metre), R to turn it
 * 15 degrees clockwise (Shift+R the other way), Enter to save, Escape to undo.
 * Keyboard moves are saved when you stop, press Enter or leave the tile.
 */
import { useEffect, useRef, useState } from 'react';
import { Users } from '@/components/icons';
import TwinStateFrame from '@/stage/states/TwinStateFrame';
import { nudgeSpot, spokenStatus, turnDegrees, twinVisual } from './floorTwinModel';
import { PX_PER_UNIT } from './floor3dSupport';
import { groundOf } from '@/lib/ground';
import './flatFloorPlan.css';

const KEY_COMMIT_MS = 800;
/** Guests are at it, it is being cleaned, or it is free. */
const GROUND_OF = { free: 'free', clearing: 'work', paid: 'work' };
const groundFor = (visual) => groundOf(!visual.known ? 'free' : GROUND_OF[visual.dressing] || 'taken');
const cm = (px) => Math.round((px / PX_PER_UNIT) * 100);

export default function FlatFloorPlan({
  tables, spotOf, selectedId, editing = false, tier = 'still', height = 460,
  statusOf, pendingOf, onSelect, onConfigure, onCommit,
}) {
  const canvas = useRef(null);
  const justMoved = useRef(false);    // the click that ends a drag is not a click on the table
  const [drag, setDrag] = useState(null);   // { id, dx, dy, x, y, w, h, moved } while a tile is carried
  const [live, setLive] = useState(null);   // { id, x, y, rotation } while keys are moving a tile
  const liveRef = useRef(null);
  const timer = useRef(null);
  liveRef.current = live;

  const flushLive = () => {
    clearTimeout(timer.current);
    const l = liveRef.current;
    if (!l) return;
    setLive(null);
    const table = tables.find((t) => t.id === l.id);
    if (table) onCommit?.(table, { x: l.x, y: l.y, rotation: l.rotation });
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const shown = (table, index) => {
    const spot = spotOf(table, index);
    if (drag?.id === table.id) return { ...spot, x: drag.x, y: drag.y };
    if (live?.id === table.id) return { ...spot, x: live.x, y: live.y, rotation: live.rotation };
    return spot;
  };

  const startDrag = (event, table, index) => {
    if (!editing) return;
    const box = event.currentTarget.getBoundingClientRect();
    const spot = shown(table, index);
    setDrag({ id: table.id, dx: event.clientX - box.left, dy: event.clientY - box.top, x: spot.x, y: spot.y, w: spot.w, h: spot.h, moved: false });
  };
  const moveDrag = (event) => {
    if (!drag || !canvas.current) return;
    const box = canvas.current.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(event.clientX - box.left - drag.dx, box.width - (drag.w ?? 100))) / 10) * 10;
    const y = Math.round(Math.max(0, Math.min(event.clientY - box.top - drag.dy, box.height - (drag.h ?? 100))) / 10) * 10;
    setDrag({ ...drag, x, y, moved: true });
  };
  const endDrag = () => {
    justMoved.current = Boolean(drag?.moved);
    if (drag?.moved) {
      const table = tables.find((t) => t.id === drag.id);
      if (table) onCommit?.(table, { x: drag.x, y: drag.y });
    }
    setDrag(null);
  };

  const onKeyDown = (event, table, index) => {
    if (!editing) return;
    const base = liveRef.current?.id === table.id ? liveRef.current : { id: table.id, ...shown(table, index) };
    let next = null;
    if (event.key === 'Escape' && liveRef.current) {
      event.preventDefault();
      clearTimeout(timer.current);
      setLive(null);
      return;
    }
    if (event.key === 'Enter' && liveRef.current) {
      event.preventDefault();
      flushLive();
      return;
    }
    const moved = nudgeSpot(base, event.key, event.shiftKey);
    if (moved) next = { id: table.id, ...moved, rotation: base.rotation ?? 0 };
    else if (event.key === 'r' || event.key === 'R') next = { id: table.id, x: base.x, y: base.y, rotation: turnDegrees(base.rotation ?? 0, event.shiftKey ? -1 : 1) };
    if (!next) return;
    event.preventDefault();
    setLive(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(flushLive, KEY_COMMIT_MS);
  };

  // A floor wider than its place is moved sideways; it is never cut off.
  const reach = (at, size) => tables.reduce((far, table, index) => { const spot = spotOf(table, index); return Math.max(far, spot[at] + spot[size]); }, 0) + (editing ? 160 : 20);
  const announce = live ? tables.find((t) => t.id === live.id) : null;

  return (
    <>
      <div className="flat-floor-view" style={{ height }}>
      <div
        ref={canvas}
        data-testid="floor-canvas"
        onMouseMove={moveDrag}
        onMouseUp={endDrag}
        onMouseLeave={endDrag}
        // The dot grid is the floor's own: tables snap to it when they are moved.
        style={{ position: 'relative', minHeight: Math.max(height - 2, reach('y', 'h')), minWidth: reach('x', 'w'), background: 'var(--surface-sunk)', backgroundImage: 'radial-gradient(var(--line-firm) 1px, transparent 1px)', backgroundSize: '20px 20px' }}
      >
        {tables.map((table, index) => {
          const spot = shown(table, index);
          const visual = twinVisual(table);
          const on = table.id === selectedId;
          const ground = groundFor(visual);
          const round = spot.shape === 'round';
          const tight = spot.h < 100;
          return (
            <div
              key={table.id}
              className="flat-floor-slot"
              style={{ left: spot.x, top: spot.y, width: spot.w, height: spot.h, zIndex: drag?.id === table.id || live?.id === table.id ? 5 : 1, '--tile-radius': round ? '50%' : 'var(--r4)' }}
            >
              <TwinStateFrame className="flat-floor-frame" serverState={statusOf(table.id)} pending={pendingOf(table.id)} tier={tier}>
                <button
                  type="button"
                  aria-label={`${table.label}, ${spokenStatus(visual)}`}
                  aria-pressed={on}
                  data-testid={`table-${table.id}`}
                  data-known={visual.known ? 'true' : 'false'}
                  onMouseDown={(e) => startDrag(e, table, index)}
                  onKeyDown={(e) => onKeyDown(e, table, index)}
                  onBlur={() => { if (liveRef.current?.id === table.id) flushLive(); }}
                  onClick={() => {
                    if (justMoved.current) { justMoved.current = false; return; }
                    if (editing) onConfigure?.(table, spot);
                    onSelect(table.id);
                  }}
                  style={{
                    width: spot.w, height: spot.h, display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center', gap: tight ? 3 : 5, padding: tight ? 6 : 8, cursor: editing ? 'grab' : 'pointer', userSelect: 'none',
                    borderRadius: round ? '50%' : 'var(--r4)', font: 'inherit',
                    border: `1px solid ${on ? 'var(--accent-ink)' : ground.edge}`,
                    outline: on ? '2px solid var(--accent-ink)' : 'none', outlineOffset: 2,
                    background: ground.background, color: ground.color, opacity: visual.known ? 1 : 0.7,
                  }}
                >
                  <span style={{ font: '600 14px/1.2 var(--font)', textAlign: 'center', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: tight ? 1 : 2, WebkitBoxOrient: 'vertical', maxWidth: '100%' }}>{table.label}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', maxWidth: '100%', font: `${visual.tone === 'hold' || visual.tone === 'stop' ? 650 : 500} 13px/1.1 var(--font)`, color: ground.soft, textAlign: 'center' }}>
                    {visual.label}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {spot.seats != null && (
                      <span className="i-num" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, lineHeight: 1, color: ground.soft }}><Users size={14} strokeWidth={1.75} />{spot.seats}</span>
                    )}
                    {spot.rotation ? <span className="i-num" style={{ fontSize: 13, lineHeight: 1, color: ground.soft }} title="Turned">{spot.rotation}°</span> : null}
                  </span>
                </button>
              </TwinStateFrame>
            </div>
          );
        })}
      </div>
      </div>
      <p className="flat-floor-sr" role="status" aria-live="polite">
        {announce ? `${announce.label}: ${cm(live.x)} cm across, ${cm(live.y)} cm down, turned ${live.rotation ?? 0} degrees. Press Enter to save.` : ''}
      </p>
    </>
  );
}
