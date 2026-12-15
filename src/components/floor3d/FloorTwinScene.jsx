/**
 * The restaurant floor twin: what goes inside AzStage (src/stage). Lazy-loaded
 * by FloorTwin, so none of three.js reaches the main bundle.
 *
 * It draws only what the server sent: each table where the layout puts it, one
 * chair per recorded seat, and on the table what its status means. Unknown
 * states are bare and grey, with a "—". Lighting, camera, tone mapping and
 * shadows are the stage's: one sun, the light's own contact shadow, no glow.
 *
 * Editing (Plan camera only): pick a table, drag it on the 10 cm grid, hold
 * Shift while dragging to turn it in 15 degree steps. Nothing is saved here;
 * the page does that and says "updating…" until the server answers.
 */
import { useEffect, useMemo, useRef } from 'react';
import { BufferGeometry, Float32BufferAttribute, Object3D, Path, Shape, ShapeGeometry } from 'three';
import { useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { usePickDrag } from '@/stage/usePickDrag';
import TwinStateFrame from '@/stage/states/TwinStateFrame';
import { chairPlaces, radiansToStoredDegrees, sceneToSpot, spokenStatus, spotToScene } from './floorTwinModel';
import { floorModel } from './modelRegistry';
import { TABLE_HEIGHT } from './proceduralModels';
import { useFloorPalette } from './floorPalette';

const WALL_HEIGHT = 1.1;
const WALL_THICKNESS = 0.12;
/** How much of the stage's studio light reaches the room (the key light is the stage's own). */
const FLOOR_ENVIRONMENT = 0.7;

/** Geometry that is rebuilt when its inputs change, and freed when it is replaced. */
function useGeometry(make, deps) {
  const geometry = useMemo(make, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geometry?.dispose(), [geometry]);
  return geometry;
}

/** A rounded rectangle ring on the floor: the mark around the selected table and its chairs. */
function outlineGeometry(w, h) {
  const r = Math.min(w, h) / 2;
  const rr = (shape, ww, hh, rad) => {
    const x = -ww / 2;
    const y = -hh / 2;
    shape.moveTo(x + rad, y);
    shape.lineTo(x + ww - rad, y);
    shape.quadraticCurveTo(x + ww, y, x + ww, y + rad);
    shape.lineTo(x + ww, y + hh - rad);
    shape.quadraticCurveTo(x + ww, y + hh, x + ww - rad, y + hh);
    shape.lineTo(x + rad, y + hh);
    shape.quadraticCurveTo(x, y + hh, x, y + hh - rad);
    shape.lineTo(x, y + rad);
    shape.quadraticCurveTo(x, y, x + rad, y);
    return shape;
  };
  const outer = rr(new Shape(), w, h, Math.min(r, 0.3));
  outer.holes.push(rr(new Path(), w - 0.1, h - 0.1, Math.max(0.01, Math.min(r, 0.3) - 0.05)));
  return new ShapeGeometry(outer, 8);
}

/** The 0.5 m grid of the room, drawn only while arranging. */
function gridGeometry(room) {
  const pts = [];
  for (let x = Math.ceil(room.x0 * 2) / 2; x <= room.x1 + 1e-6; x += 0.5) pts.push(x, 0, room.z0, x, 0, room.z1);
  for (let z = Math.ceil(room.z0 * 2) / 2; z <= room.z1 + 1e-6; z += 0.5) pts.push(room.x0, 0, z, room.x1, 0, z);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pts, 3));
  return g;
}

/** The label over a table: its name and its status, drawn the way every twin draws live state. */
function TableLabel({ item, selected, serverState, pending, tier, onSelect, compact }) {
  const { visual } = item;
  return (
    <TwinStateFrame serverState={serverState} pending={pending} tier={tier}>
      <button
        type="button"
        // The label is DOM over the canvas: its click must not reach the floor, which would clear the selection.
        onClick={(e) => { e.stopPropagation(); onSelect(item.id); }}
        onPointerDown={(e) => e.stopPropagation()}
        aria-pressed={selected}
        aria-label={`${item.label}, ${spokenStatus(visual)}`}
        data-testid={`twin-label-${item.id}`}
        data-known={visual.known ? 'true' : 'false'}
        className="floor-twin-label"
        style={{
          font: '600 13px/1.2 var(--font)', whiteSpace: 'nowrap', padding: '4px 10px', borderRadius: 'var(--rp)', cursor: 'pointer',
          border: `1px solid ${selected ? 'var(--accent-ink)' : 'var(--line-firm)'}`,
          background: selected ? 'var(--accent-soft)' : 'var(--surface)', color: 'var(--text)',
          opacity: visual.known ? 1 : 0.6,
        }}
      >
        {item.label}
        {compact ? (
          // A small preview has no room for the word: a dot in the status colour (grey for unknown); the spoken name still carries the word.
          <i aria-hidden style={{ display: 'inline-block', width: 7, height: 7, marginLeft: 6, borderRadius: '50%', background: visual.known && visual.tone !== 'neutral' ? `var(--${visual.tone})` : 'var(--text-3)' }} />
        ) : (
          <span style={{ marginLeft: 6, fontWeight: 500, color: visual.tone === 'neutral' ? 'var(--text-2)' : `var(--${visual.tone})` }}>{visual.label}</span>
        )}
      </button>
    </TwinStateFrame>
  );
}

function Table({ item, pos, palette, selected, editing, walk, tier, serverState, pending, onSelect, onEdit, onMove, onDrop, onRotate, scene, compact }) {
  const { dims, visual } = item;
  const muted = !visual.known;
  const body = useGeometry(
    () => floorModel(item.shape === 'round' ? 'table-round' : 'table-rect').build({ dims, palette: muted ? { ...palette, top: palette.unknown, frame: palette.grid } : palette }),
    [item.shape, dims.width, dims.depth, dims.radius, palette, muted],
  );
  const dressing = useGeometry(
    () => floorModel('dressing').build({ dressing: visual.dressing, item, palette }),
    [visual.dressing, item.shape, item.seats, dims.width, dims.depth, dims.radius, palette],
  );
  const outline = useGeometry(() => outlineGeometry(item.w + 0.1, item.h + 0.1), [item.w, item.h]);

  const spot = (c) => sceneToSpot(c, item, scene);
  const { bind } = usePickDrag({
    position: [pos[0], pos[1]],
    rotation: 0,
    snap: false,
    onSelect: () => onSelect(item.id),
    onMove: (c) => onMove(item.id, spot(c)),
    onDrop: (c) => onDrop(item.id, spot(c)),
    onRotate: (rad) => onRotate(item.id, radiansToStoredDegrees(rad)),
  });
  const handlers = editing
    ? { ...bind, onDoubleClick: onEdit ? (e) => { e.stopPropagation(); onEdit(item.id); } : undefined }
    : { onClick: (e) => { e.stopPropagation(); onSelect(item.id); } };

  return (
    <group position={[pos[0], 0, pos[1]]}>
      <group rotation={[0, -item.rotation, 0]}>
      <group
        {...handlers}
        onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = editing ? 'grab' : 'pointer'; }}
        onPointerOut={() => { document.body.style.cursor = ''; }}
      >
        <mesh geometry={body} castShadow receiveShadow>
          <meshStandardMaterial vertexColors flatShading roughness={0.85} metalness={0} />
        </mesh>
        {dressing && (
          <mesh geometry={dressing} castShadow>
            <meshStandardMaterial vertexColors flatShading roughness={0.85} metalness={0} />
          </mesh>
        )}
        {/* A hit area the size of the footprint, so a chair or the floor beside a table can be grabbed too. */}
        <mesh position={[0, 0.4, 0]}>
          <boxGeometry args={[item.w, 0.8, item.h]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      </group>
      {selected && (
        <mesh geometry={outline} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
          <meshBasicMaterial color={palette.selected} toneMapped={false} />
        </mesh>
      )}
      </group>
      {/* The label stays upright and out of the turn: in Plan it sits on the table's far edge so the dressing stays visible. */}
      <Html position={walk ? [0, TABLE_HEIGHT + 0.55, 0] : [0, TABLE_HEIGHT, -(item.h / 2) - 0.15]} center zIndexRange={[10, 0]}>
        <TableLabel item={item} selected={selected} serverState={serverState} pending={pending} tier={tier} onSelect={onSelect} compact={compact} />
      </Html>
    </group>
  );
}

/** Every chair of every table, drawn as one instanced mesh. */
function Chairs({ placed, palette }) {
  const geometry = useGeometry(() => floorModel('chair').build({ palette }), [palette]);
  const mesh = useRef();
  const invalidate = useThree((s) => s.invalidate);
  const chairs = useMemo(() => placed.flatMap(({ item, pos }) => {
    const turn = -item.rotation;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    return chairPlaces(item).map((c) => ({
      x: pos[0] + c.x * cos + c.z * sin,
      z: pos[1] - c.x * sin + c.z * cos,
      rot: c.rot + turn,
    }));
  }), [placed]);

  useEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new Object3D();
    chairs.forEach((c, i) => {
      o.position.set(c.x, 0, c.z);
      o.rotation.set(0, c.rot, 0);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [chairs, invalidate]);

  if (!chairs.length) return null;
  return (
    <instancedMesh key={chairs.length} ref={mesh} args={[geometry, undefined, chairs.length]} castShadow receiveShadow frustumCulled={false} raycast={() => null}>
      <meshStandardMaterial vertexColors flatShading roughness={0.85} metalness={0} />
    </instancedMesh>
  );
}

/** The floor and a low wall. Walls nearest the camera are left out so the room can be seen into. */
function Room({ room, palette, walk, turn, editing, onClear }) {
  const grid = useGeometry(() => (editing ? gridGeometry(room) : null), [room, editing]);
  const w = room.x1 - room.x0;
  const d = room.z1 - room.z0;
  const quarter = (turn * Math.PI) / 2;
  const sides = [
    { n: [0, -1], pos: [0, room.z0 - WALL_THICKNESS / 2], size: [w + WALL_THICKNESS * 2, WALL_THICKNESS] },
    { n: [0, 1], pos: [0, room.z1 + WALL_THICKNESS / 2], size: [w + WALL_THICKNESS * 2, WALL_THICKNESS] },
    { n: [-1, 0], pos: [room.x0 - WALL_THICKNESS / 2, 0], size: [WALL_THICKNESS, d] },
    { n: [1, 0], pos: [room.x1 + WALL_THICKNESS / 2, 0], size: [WALL_THICKNESS, d] },
  ].filter(({ n }) => {
    if (!walk) return false;
    // The walk camera looks from +x, +z: a wall shows only when it faces away from it once the room is turned.
    const wx = n[0] * Math.cos(quarter) + n[1] * Math.sin(quarter);
    const wz = -n[0] * Math.sin(quarter) + n[1] * Math.cos(quarter);
    return wx < 0.5 && wz < 0.5;
  });
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(room.x0 + room.x1) / 2, 0, (room.z0 + room.z1) / 2]} receiveShadow onClick={(e) => { e.stopPropagation(); onClear(); }}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color={palette.floor} roughness={0.95} metalness={0} />
      </mesh>
      {sides.map(({ n, pos, size }) => (
        <mesh key={n.join()} position={[pos[0], WALL_HEIGHT / 2, pos[1]]} castShadow receiveShadow>
          <boxGeometry args={[size[0], WALL_HEIGHT, size[1]]} />
          <meshStandardMaterial color={palette.wall} roughness={0.95} metalness={0} />
        </mesh>
      ))}
      {grid && (
        <lineSegments geometry={grid} position={[0, 0.003, 0]} raycast={() => null}>
          <lineBasicMaterial color={palette.grid} transparent opacity={0.3} />
        </lineSegments>
      )}
    </group>
  );
}

/**
 * Props:
 *  scene       layoutScene(...) of the saved layout: { room, items, origin }
 *  drag        { id, x, y } while a table is carried (plan pixels), else null
 *  walk        true for the Walk camera, false for Plan
 *  turn        quarter turns of the room in Walk (0..3)
 *  editing     tables can be dragged and turned (Plan only)
 *  statusOf(id) the server's status for a table; pendingOf(id) the person's request in flight
 */
export default function FloorTwinScene({
  scene, drag = null, walk = false, turn = 0, editing = false, selectedId = null, tier = 'full',
  statusOf, pendingOf, onSelect, onEdit, onMove, onDrop, onRotate, compact = false,
}) {
  const palette = useFloorPalette();
  // Paper-toned surfaces blow out to white under the stage's studio light, and then a two-tone room reads as one tone.
  const stage = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    stage.environmentIntensity = FLOOR_ENVIRONMENT;
    invalidate();
  }, [stage, invalidate]);
  const turned = walk ? turn : 0;
  const placed = useMemo(() => scene.items.map((saved) => {
    if (!drag || drag.id !== saved.id) return { item: saved, pos: [saved.x, saved.z] };
    // The table being carried: its place (and turn) so far, before anything is saved.
    const turnedDeg = Number.isFinite(drag.rotation) ? drag.rotation : saved.rotationDeg;
    const item = { ...saved, rotationDeg: turnedDeg, rotation: (turnedDeg * Math.PI) / 180 };
    return { item, pos: spotToScene(drag, item, scene.origin) };
  }), [scene, drag]);

  return (
    <group rotation={[0, (turned * Math.PI) / 2, 0]}>
      <Room room={scene.room} palette={palette} walk={walk} turn={turned} editing={editing && !walk} onClear={() => onSelect(null)} />
      <Chairs placed={placed} palette={palette} />
      {placed.map(({ item, pos }) => (
        <Table
          key={item.id}
          item={item}
          pos={pos}
          scene={scene}
          palette={palette}
          selected={item.id === selectedId}
          editing={editing && !walk}
          walk={walk}
          tier={tier}
          serverState={statusOf(item.id)}
          pending={pendingOf(item.id)}
          onSelect={onSelect}
          onEdit={onEdit}
          onMove={onMove}
          onDrop={onDrop}
          onRotate={onRotate}
          compact={compact}
        />
      ))}
    </group>
  );
}
