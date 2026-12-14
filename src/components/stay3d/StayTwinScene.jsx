/**
 * The hotel building twin: what goes inside AzStage (src/stage). Lazy-loaded
 * by StayTwin, so none of three.js reaches the main bundle.
 *
 * It draws only what the server sent: each floor a slab, each room a tile with
 * a dollhouse's two back walls, and in the room what its status means (a made
 * bed, a suitcase, a welcome card, an unmade bed, a cleaning cart, a toolbox).
 * An unknown status is a bare grey room with a "—". Lighting, camera, tone
 * mapping and shadows are the stage's: one sun, no glow.
 *
 * Walk camera: the whole building, stacked. The chosen floor slides out toward
 * the viewer like a drawer (on the Lite tier it just moves). Plan camera: the
 * chosen floor alone, flat, from above (the top floor when none is chosen).
 * Nothing is saved here; the page changes a room's status and says "updating…"
 * until the server answers.
 */
import { useEffect, useMemo, useRef } from 'react';
import { BoxGeometry, Path, Shape, ShapeGeometry } from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import TwinStateFrame from '@/stage/states/TwinStateFrame';
import { FLOOR_H, ROOM_D, ROOM_W, roomVisual, serverStatusOf, spokenRoom } from './stayTwinModel';
import { stayModel } from './stayModelRegistry';
import { SLAB } from './stayProceduralModels';
import { useStayPalette } from './stayPalette';

/** How far the chosen floor slides out, in metres. */
export const DRAWER_M = 1.8;
const SLAB_THICK = 0.1;
/** How much of the stage's studio light reaches the building (the key light is the stage's own). */
const BUILDING_ENVIRONMENT = 0.7;

/** Geometry that is rebuilt when its inputs change, and freed when it is replaced. */
function useGeometry(make, deps) {
  const geometry = useMemo(make, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geometry?.dispose(), [geometry]);
  return geometry;
}

/** A ring on the floor: the mark around the chosen room. */
function ringGeometry(w, d) {
  const rect = (shape, ww, dd) => {
    shape.moveTo(-ww / 2, -dd / 2);
    shape.lineTo(ww / 2, -dd / 2);
    shape.lineTo(ww / 2, dd / 2);
    shape.lineTo(-ww / 2, dd / 2);
    shape.closePath();
    return shape;
  };
  const outer = rect(new Shape(), w, d);
  outer.holes.push(rect(new Path(), w - 0.12, d - 0.12));
  return new ShapeGeometry(outer);
}

/** The label on a room: its number and its status, drawn the way every twin draws live state. */
function RoomLabel({ placed, visual, selected, pending, tier, onSelect }) {
  const { room } = placed;
  return (
    <TwinStateFrame serverState={serverStatusOf(room)} pending={pending} tier={tier}>
      <button
        type="button"
        // The label is DOM over the canvas: its click must not reach the floor, which would clear the selection.
        onClick={(e) => { e.stopPropagation(); onSelect(placed.id); }}
        onPointerDown={(e) => e.stopPropagation()}
        aria-pressed={selected}
        aria-label={spokenRoom(room, visual)}
        data-testid={`twin-label-${placed.id}`}
        data-known={visual.known ? 'true' : 'false'}
        style={{
          font: '600 12px/1.2 var(--font)', whiteSpace: 'nowrap', padding: '3px 8px', borderRadius: 'var(--rp)', cursor: 'pointer',
          border: `1px solid ${selected ? 'var(--accent-ink)' : 'var(--line-firm)'}`,
          background: selected ? 'var(--accent-soft)' : 'var(--surface)', color: 'var(--text)',
          opacity: visual.known ? 1 : 0.6,
        }}
      >
        {room.roomNumber}
        <span style={{ marginLeft: 6, fontWeight: 500, color: visual.tone === 'neutral' ? 'var(--text-2)' : `var(--${visual.tone})` }}>{visual.label}</span>
      </button>
    </TwinStateFrame>
  );
}

function Room({ placed, pos, geometries, ring, selected, tier, pending, onSelect }) {
  const visual = roomVisual(placed.room);
  return (
    <group position={[pos[0], 0, pos[1]]}>
      <group
        onClick={(e) => { e.stopPropagation(); onSelect(placed.id); }}
        onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { document.body.style.cursor = ''; }}
      >
        <mesh geometry={visual.known ? geometries.shell : geometries.shellMuted} castShadow receiveShadow>
          <meshStandardMaterial vertexColors flatShading roughness={0.85} metalness={0} />
        </mesh>
        {visual.props.map((kind) => (
          <mesh key={kind} geometry={geometries[kind]} castShadow>
            <meshStandardMaterial vertexColors flatShading roughness={0.85} metalness={0} />
          </mesh>
        ))}
        {/* A hit area the size of the room, so the floor beside the bed can be picked too. */}
        <mesh position={[0, 0.45, 0]}>
          <boxGeometry args={[ROOM_W, 0.9, ROOM_D]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      </group>
      {selected && (
        <mesh geometry={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, SLAB + 0.004, 0]}>
          <meshBasicMaterial color={geometries.selectedColor} toneMapped={false} />
        </mesh>
      )}
      <Html position={[0, 1.0, 0]} center zIndexRange={[10, 0]}>
        <RoomLabel placed={placed} visual={visual} selected={selected} pending={pending} tier={tier} onSelect={onSelect} />
      </Html>
    </group>
  );
}

/** One floor: its slab and its rooms. The chosen floor slides out; a click on the slab chooses the floor. */
function Floor({ floor, level, slabGeometry, slabColor, out, snap, building, geometries, ring, selectedId, tier, pendingOf, onSelect, onSelectFloor }) {
  const group = useRef();
  const invalidate = useThree((s) => s.invalidate);
  const here = useRef(out ? DRAWER_M : 0);
  const target = out ? DRAWER_M : 0;

  // Slide toward the target; draws only while moving.
  useFrame((_, delta) => {
    if (!group.current) return;
    if (snap) here.current = target;
    else here.current += (target - here.current) * Math.min(1, delta * 9);
    if (Math.abs(target - here.current) < 0.002) here.current = target;
    group.current.position.z = here.current;
    if (here.current !== target) invalidate();
  });
  useEffect(() => { invalidate(); }, [target, invalidate]);

  return (
    <group ref={group} position={[0, level, 0]}>
      <mesh
        geometry={slabGeometry}
        position={[0, -SLAB_THICK / 2, 0]}
        receiveShadow
        onClick={(e) => { e.stopPropagation(); onSelectFloor(floor.key); }}
      >
        <meshStandardMaterial color={slabColor} roughness={0.95} metalness={0} />
      </mesh>
      {floor.rooms.map((placed) => (
        <Room
          key={placed.id}
          placed={placed}
          pos={building.spotOf(placed)}
          geometries={geometries}
          ring={ring}
          selected={placed.id === selectedId}
          tier={tier}
          pending={pendingOf?.(placed.id) ?? null}
          onSelect={onSelect}
        />
      ))}
    </group>
  );
}

/**
 * Props:
 *  building    buildingOf(rooms)
 *  walk        true for the Walk camera (stacked building), false for Plan (one floor, flat)
 *  floorKey    the chosen floor's key (a floor slides out in Walk; Plan shows it alone), or null
 *  selectedId  the chosen room
 *  tier        'full' | 'lite'
 *  pendingOf(id) the person's request in flight for a room, or null
 */
export default function StayTwinScene({ building, walk = true, floorKey = null, selectedId = null, tier = 'full', pendingOf, onSelect, onSelectFloor }) {
  const palette = useStayPalette();
  const stage = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    stage.environmentIntensity = BUILDING_ENVIRONMENT;
    invalidate();
  }, [stage, invalidate]);

  const muted = useMemo(() => ({ ...palette, floor: palette.unknown, wall: palette.frame }), [palette]);
  const shell = useGeometry(() => stayModel('room-shell').build({ palette }), [palette]);
  const shellMuted = useGeometry(() => stayModel('room-shell').build({ palette: muted }), [muted]);
  const bedMade = useGeometry(() => stayModel('bed-made').build({ palette }), [palette]);
  const bedUnmade = useGeometry(() => stayModel('bed-unmade').build({ palette }), [palette]);
  const suitcase = useGeometry(() => stayModel('suitcase').build({ palette }), [palette]);
  const card = useGeometry(() => stayModel('welcome-card').build({ palette }), [palette]);
  const cart = useGeometry(() => stayModel('cart').build({ palette }), [palette]);
  const toolbox = useGeometry(() => stayModel('toolbox').build({ palette }), [palette]);
  const geometries = useMemo(() => ({
    shell, shellMuted, 'bed-made': bedMade, 'bed-unmade': bedUnmade, suitcase, 'welcome-card': card, cart, toolbox, selectedColor: palette.selected,
  }), [shell, shellMuted, bedMade, bedUnmade, suitcase, card, cart, toolbox, palette.selected]);
  const ring = useGeometry(() => ringGeometry(ROOM_W + 0.1, ROOM_D + 0.1), []);
  const slab = useGeometry(() => new BoxGeometry(building.width, SLAB_THICK, building.depth), [building.width, building.depth]);

  const shown = walk ? building.floors : building.floors.filter((f) => f.key === (floorKey ?? building.floors[0]?.key)).slice(0, 1);
  const scale = building.fitScale(!walk);
  // Stacked: the middle of the building at the middle of the view. Flat: on the ground.
  const lift = walk ? -building.height / 2 + FLOOR_H / 2 : 0;

  return (
    <group scale={[scale, scale, scale]} position={[0, walk ? lift * scale + 0.6 : 0, 0]}>
      {shown.map((floor) => {
        const index = building.floors.indexOf(floor);
        return (
          <Floor
            key={floor.key}
            floor={floor}
            level={walk ? building.levelOf(index) : 0}
            slabGeometry={slab}
            slabColor={palette.slab}
            out={walk && floor.key === floorKey}
            snap={tier !== 'full'}
            building={building}
            geometries={geometries}
            ring={ring}
            selectedId={selectedId}
            tier={tier}
            pendingOf={pendingOf}
            onSelect={onSelect}
            onSelectFloor={onSelectFloor}
          />
        );
      })}
    </group>
  );
}
