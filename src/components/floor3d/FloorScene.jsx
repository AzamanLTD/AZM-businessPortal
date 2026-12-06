/**
 * The 3D restaurant floor (prototype). Lazy-loaded by RestaurantTables.
 *
 * It draws only what the server sent: each table at its saved floor-plan
 * position, its shape, its chairs when the business recorded seats, and its
 * status as the same word and tone the 2D tile shows. Nothing moves on its
 * own: the camera turns only when the person drags it, and a table lifts
 * only when it is selected.
 *
 * Geometry is built from primitives (no model downloads, no fonts fetched):
 * labels are HTML, so they use the portal's own type and stay readable.
 */
import { useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import { chairSpots, sceneTables } from './floor3dSupport';

/** A CSS colour (including oklch and custom properties) as something three.js can use. */
function resolveColor(css, fallback) {
  try {
    const probe = document.createElement('span');
    probe.style.color = css;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx || !value) return fallback;
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  } catch {
    return fallback;
  }
}

function usePalette() {
  return useMemo(() => ({
    floor: resolveColor('var(--surface-sunk)', '#eeeeec'),
    grid: resolveColor('var(--line-firm)', '#d6d5d2'),
    table: resolveColor('var(--surface)', '#ffffff'),
    edge: resolveColor('var(--line-firm)', '#d6d5d2'),
    chair: resolveColor('var(--line-firm)', '#d6d5d2'),
    selected: resolveColor('var(--accent-ink)', '#222222'),
    tone: {
      go: resolveColor('var(--go)', '#1e7a4c'),
      hold: resolveColor('var(--hold)', '#a15c07'),
      stop: resolveColor('var(--stop)', '#b42318'),
      cool: resolveColor('var(--cool)', '#2459a8'),
      neutral: resolveColor('var(--text-3)', '#7a7975'),
    },
  }), []);
}

function Table({ item, state, selected, palette, onSelect }) {
  const lift = selected ? 0.08 : 0;
  const top = item.shape === 'round'
    ? <cylinderGeometry args={[0.7, 0.7, 0.08, 40]} />
    : <boxGeometry args={[1.8, 0.08, 1.2]} />;
  const tone = palette.tone[state.tone] || palette.tone.neutral;
  return (
    <group position={[item.x, lift, item.z]}>
      {/* The top and its one leg: a plain object, the status is not its fill. */}
      <mesh
        position={[0, 0.74, 0]}
        castShadow
        onClick={(e) => { e.stopPropagation(); onSelect(item.id); }}
        onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { document.body.style.cursor = ''; }}
      >
        {top}
        <meshStandardMaterial color={palette.table} roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.37, 0]}>
        <cylinderGeometry args={[0.06, 0.09, 0.74, 12]} />
        <meshStandardMaterial color={palette.edge} roughness={0.8} />
      </mesh>
      {/* The status: a small light on the table, in the tone of the word. */}
      <mesh position={[0, 0.82, 0]}>
        <cylinderGeometry args={[0.12, 0.12, 0.04, 24]} />
        <meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={0.35} />
      </mesh>
      {/* Selection: a ring on the floor in the business's ink, never a recoloured table. */}
      {selected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
          <ringGeometry args={[item.shape === 'round' ? 1.35 : 1.45, item.shape === 'round' ? 1.45 : 1.55, 48]} />
          <meshBasicMaterial color={palette.selected} />
        </mesh>
      )}
      {chairSpots(item.shape, item.seats).map((c, i) => (
        <mesh key={i} position={[c.x, 0.23, c.z]} rotation={[0, c.rot, 0]}>
          <boxGeometry args={[0.38, 0.46, 0.38]} />
          <meshStandardMaterial color={palette.chair} roughness={0.9} />
        </mesh>
      ))}
      <Html position={[0, 1.25, 0]} center distanceFactor={9} zIndexRange={[10, 0]}>
        <button
          type="button"
          // The label is DOM over the canvas: keep its click from reaching the
          // scene, which would read it as a click on empty floor and clear it.
          onClick={(e) => { e.stopPropagation(); onSelect(item.id); }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-pressed={selected}
          aria-label={`${item.label}, ${state.label}`}
          className="floor3d-label"
          style={{
            font: '600 13px/1.2 var(--font)', whiteSpace: 'nowrap', padding: '4px 8px', borderRadius: 999,
            border: `1px solid ${selected ? 'var(--accent-ink)' : 'var(--line-firm)'}`,
            background: selected ? 'var(--accent-soft)' : 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
          }}
        >
          {item.label}
          <span style={{ marginLeft: 6, fontWeight: 500, color: `var(--${state.tone === 'neutral' ? 'text-2' : state.tone})` }}>{state.label}</span>
        </button>
      </Html>
    </group>
  );
}

export default function FloorScene({ tables, layoutOf, tile, stateOf, selectedId, onSelect }) {
  const palette = usePalette();
  const { items, span } = useMemo(() => sceneTables(tables, layoutOf, tile), [tables, layoutOf, tile]);
  const byId = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  const size = Math.max(span + 6, 12);
  const distance = Math.max(span * 1.1, 9);

  return (
    <div data-testid="floor-3d" style={{ height: 460, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [0, distance * 0.8, distance], fov: 40 }}
        // Rendered on demand: frames are drawn when something changes, not 60 times a second.
        frameloop="demand"
        onPointerMissed={() => onSelect(null)}
      >
        <ambientLight intensity={0.75} />
        <directionalLight position={[6, 12, 8]} intensity={0.9} castShadow shadow-mapSize={[1024, 1024]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[size, size]} />
          <meshStandardMaterial color={palette.floor} roughness={1} />
        </mesh>
        <gridHelper args={[size, Math.round(size * 2), palette.grid, palette.grid]} position={[0, 0.002, 0]} />
        {items.map((item) => (
          <Table
            key={item.id}
            item={item}
            state={stateOf(byId.get(item.id))}
            selected={item.id === selectedId}
            palette={palette}
            onSelect={onSelect}
          />
        ))}
        <OrbitControls
          makeDefault
          enablePan={false}
          minDistance={5}
          maxDistance={distance * 2}
          minPolarAngle={0.25}
          maxPolarAngle={Math.PI / 2.3}
        />
      </Canvas>
    </div>
  );
}
