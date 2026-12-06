/**
 * The 3D restaurant floor (prototype). Lazy-loaded by RestaurantTables.
 *
 * It draws only what the server sent: each table at its saved floor-plan
 * position, its shape and size, one chair per recorded seat (none when no
 * seats were recorded), and its status as the same word and tone the 2D tile
 * shows. Nothing moves on its own: the camera turns only when the person drags
 * it.
 *
 * Everything is made here, with nothing downloaded: tables, chairs and walls
 * are built from simple shapes, and the wood, fabric and floor boards are small
 * textures painted on a canvas when the scene opens. Labels are HTML, so they
 * use the portal's own type and stay readable. Frames are drawn on demand.
 */
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { ContactShadows, Html, OrbitControls, RoundedBox } from '@react-three/drei';
import { CHAIR_REACH, chairSpots, sceneTables } from './floor3dSupport';

const TABLE_HEIGHT = 0.75;
const TOP_THICKNESS = 0.045;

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

/** Changes whenever the portal's theme does (the dark class, or the business's colours). */
function useThemeVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const watch = new MutationObserver(() => setVersion((v) => v + 1));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => watch.disconnect();
  }, []);
  return version;
}

function usePalette(version) {
  return useMemo(() => {
    const dark = document.documentElement.classList.contains('dark');
    return {
      dark,
      // The room: calm, natural materials that sit under the portal's own colours.
      // In the dark theme the floor steps back and the furniture stays legible on it.
      floor: dark ? '#4f4034' : '#c6ac8e',
      wood: dark ? '#a5815f' : '#b0906e',
      chairWood: dark ? '#6f5440' : '#7d5c42',
      fabric: dark ? '#8a8680' : '#a8a196',
      metal: dark ? '#4a4844' : '#56534e',
      wall: dark ? shade(resolveColor('var(--surface-sunk)', '#3a3937'), 0.12) : resolveColor('var(--surface)', '#fbfaf8'),
      sky: dark ? '#cfd6e2' : '#ffffff',
      ground: dark ? '#3a3029' : '#c6b29a',
      selected: resolveColor('var(--accent-ink)', dark ? '#f2f2f0' : '#222222'),
      tone: {
        go: resolveColor('var(--go)', '#1e7a4c'),
        hold: resolveColor('var(--hold)', '#a15c07'),
        stop: resolveColor('var(--stop)', '#b42318'),
        cool: resolveColor('var(--cool)', '#2459a8'),
        neutral: resolveColor('var(--text-3)', '#7a7975'),
      },
    };
    // version is the trigger: the tokens are read again when the theme changes.
  }, [version]);
}

/* ---------- Painted textures (small, made once per theme) ---------- */

/** A repeatable random sequence, so the floor looks the same every time. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shade(hex, amount) {
  const c = new THREE.Color(hex);
  const hsl = {};
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(1, hsl.s * (1 + amount * 0.4)), Math.max(0, Math.min(1, hsl.l + amount)));
  return `#${c.getHexString()}`;
}

function grainLines(ctx, rand, x, y, w, h, base, count) {
  for (let i = 0; i < count; i += 1) {
    const gy = y + rand() * h;
    const amp = 0.6 + rand() * 2.2;
    const freq = 0.004 + rand() * 0.012;
    const phase = rand() * Math.PI * 2;
    ctx.strokeStyle = shade(base, -0.05 - rand() * 0.07);
    ctx.globalAlpha = 0.12 + rand() * 0.2;
    ctx.lineWidth = 0.6 + rand() * 1.2;
    ctx.beginPath();
    for (let gx = x; gx <= x + w; gx += 6) {
      const yy = gy + Math.sin(gx * freq + phase) * amp;
      if (gx === x) ctx.moveTo(gx, yy); else ctx.lineTo(gx, yy);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function canvasTexture(size, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) paint(ctx, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

/** Floor boards: 12 rows of long staggered planks, each with its own quiet tone and grain. */
function plankTexture(base) {
  return canvasTexture(1024, (ctx, size) => {
    const rand = seeded(7);
    const rows = 12;
    const rowH = size / rows;
    for (let r = 0; r < rows; r += 1) {
      let x = -rand() * size * 0.6;
      while (x < size) {
        const len = size * (0.45 + rand() * 0.5);
        const tone = shade(base, (rand() - 0.5) * 0.045);
        const y = r * rowH;
        ctx.fillStyle = tone;
        // Draw twice so the plank wraps cleanly across the texture's edge.
        [0, size].forEach((off) => {
          ctx.fillStyle = tone;
          ctx.fillRect(x - off, y, len, rowH);
          grainLines(ctx, rand, x - off, y, len, rowH, tone, 10);
        });
        ctx.fillStyle = shade(base, -0.16);
        ctx.globalAlpha = 0.45;
        ctx.fillRect(x - 1, y, 1.5, rowH);
        ctx.fillRect(x - size - 1, y, 1.5, rowH);
        ctx.globalAlpha = 1;
        x += len;
      }
      ctx.fillStyle = shade(base, -0.18);
      ctx.globalAlpha = 0.5;
      ctx.fillRect(0, r * rowH, size, 1.5);
      ctx.globalAlpha = 1;
    }
  });
}

/** Table and chair wood: long, soft grain. */
function grainTexture(base) {
  return canvasTexture(512, (ctx, size) => {
    const rand = seeded(11);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 6; i += 1) {
      ctx.fillStyle = shade(base, (rand() - 0.5) * 0.05);
      ctx.globalAlpha = 0.5;
      ctx.fillRect(0, rand() * size, size, 20 + rand() * 60);
    }
    ctx.globalAlpha = 1;
    grainLines(ctx, rand, 0, 0, size, size, base, 90);
  });
}

/** Upholstery: a fine woven speckle. */
function fabricTexture(base) {
  return canvasTexture(128, (ctx, size) => {
    const rand = seeded(23);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        ctx.fillStyle = shade(base, (rand() - 0.5) * 0.08 + ((x + y) % 4 === 0 ? 0.015 : -0.015));
        ctx.fillRect(x, y, 2, 2);
      }
    }
  });
}

function useMaterials(palette) {
  const kit = useMemo(() => {
    const plank = plankTexture(palette.floor);
    const grain = grainTexture(palette.wood);
    const chairGrain = grainTexture(palette.chairWood);
    const fabric = fabricTexture(palette.fabric);
    fabric.repeat.set(3, 3);
    return {
      textures: [plank, grain, chairGrain, fabric],
      plank,
      floor: new THREE.MeshStandardMaterial({ map: plank, roughness: 0.62, metalness: 0 }),
      top: new THREE.MeshPhysicalMaterial({ map: grain, roughness: 0.42, clearcoat: 0.4, clearcoatRoughness: 0.35 }),
      edge: new THREE.MeshPhysicalMaterial({ color: shade(palette.wood, -0.05), roughness: 0.45, clearcoat: 0.3 }),
      chairWood: new THREE.MeshStandardMaterial({ map: chairGrain, roughness: 0.55 }),
      fabric: new THREE.MeshStandardMaterial({ map: fabric, roughness: 0.95 }),
      metal: new THREE.MeshStandardMaterial({ color: palette.metal, roughness: 0.38, metalness: 0.65 }),
      wall: new THREE.MeshStandardMaterial({ color: palette.wall, roughness: 0.92 }),
      wallCap: new THREE.MeshStandardMaterial({ color: shade(palette.wall, palette.dark ? 0.06 : -0.05), roughness: 0.7 }),
    };
  }, [palette]);
  useEffect(() => () => {
    kit.textures.forEach((t) => t.dispose());
    Object.values(kit).forEach((m) => m?.isMaterial && m.dispose());
  }, [kit]);
  return kit;
}

/* ---------- Furniture ---------- */

/** A round top with a softened edge, turned like a real one. */
function useRoundTop(radius) {
  return useMemo(() => {
    const t = TOP_THICKNESS;
    const b = 0.014;
    const pts = [new THREE.Vector2(0, -t / 2), new THREE.Vector2(radius - b * 2, -t / 2)];
    for (let i = 0; i <= 6; i += 1) {
      const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2);
      pts.push(new THREE.Vector2(radius - b + Math.cos(a) * b, -t / 2 + b + Math.sin(a) * b));
    }
    for (let i = 0; i <= 6; i += 1) {
      const a = (i / 6) * (Math.PI / 2);
      pts.push(new THREE.Vector2(radius - b + Math.cos(a) * b, t / 2 - b + Math.sin(a) * b));
    }
    pts.push(new THREE.Vector2(0, t / 2));
    return new THREE.LatheGeometry(pts, 56);
  }, [radius]);
}

function RoundTable({ dims, kit }) {
  const edge = useRoundTop(dims.radius);
  useEffect(() => () => edge.dispose(), [edge]);
  const foot = Math.min(0.3, Math.max(0.2, dims.radius * 0.42));
  return (
    <group>
      <mesh geometry={edge} material={kit.edge} position={[0, TABLE_HEIGHT - TOP_THICKNESS / 2, 0]} castShadow receiveShadow />
      <mesh material={kit.top} position={[0, TABLE_HEIGHT + 0.0006, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[dims.radius - 0.02, 56]} />
      </mesh>
      {/* Pedestal: a column on a weighted, flared foot. */}
      <mesh material={kit.metal} position={[0, (TABLE_HEIGHT - TOP_THICKNESS) / 2 + 0.03, 0]} castShadow>
        <cylinderGeometry args={[0.038, 0.045, TABLE_HEIGHT - TOP_THICKNESS - 0.06, 20]} />
      </mesh>
      <mesh material={kit.metal} position={[0, TABLE_HEIGHT - TOP_THICKNESS - 0.02, 0]} castShadow>
        <cylinderGeometry args={[0.12, 0.05, 0.03, 24]} />
      </mesh>
      <mesh material={kit.metal} position={[0, 0.022, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.06, foot, 0.044, 40]} />
      </mesh>
    </group>
  );
}

function RectTable({ dims, kit }) {
  const { width, depth } = dims;
  const legH = TABLE_HEIGHT - TOP_THICKNESS;
  const inset = 0.07;
  const lx = width / 2 - inset;
  const lz = depth / 2 - inset;
  // A long table gets a middle pair of legs, as a real one would.
  const xs = width > 2.4 ? [-lx, 0, lx] : [-lx, lx];
  return (
    <group>
      <RoundedBox args={[width, TOP_THICKNESS, depth]} radius={0.016} smoothness={3} material={kit.top} position={[0, TABLE_HEIGHT - TOP_THICKNESS / 2, 0]} castShadow receiveShadow />
      {/* Apron under the top. */}
      {[-1, 1].map((s) => (
        <mesh key={`ax${s}`} material={kit.edge} position={[0, legH - 0.05, s * (lz)]} castShadow>
          <boxGeometry args={[width - inset * 2, 0.08, 0.022]} />
        </mesh>
      ))}
      {[-1, 1].map((s) => (
        <mesh key={`az${s}`} material={kit.edge} position={[s * lx, legH - 0.05, 0]} castShadow>
          <boxGeometry args={[0.022, 0.08, depth - inset * 2]} />
        </mesh>
      ))}
      {xs.flatMap((x) => [-lz, lz].map((z) => (
        <mesh key={`${x}:${z}`} material={kit.edge} position={[x, legH / 2, z]} castShadow>
          <cylinderGeometry args={[0.03, 0.022, legH, 4, 1]} />
        </mesh>
      )))}
    </group>
  );
}

/** One chair, facing -z (the table), its back at +z. */
function Chair({ kit }) {
  const seatY = 0.45;
  const legs = [[-0.19, -0.17], [0.19, -0.17], [-0.19, 0.18], [0.19, 0.18]];
  return (
    <group>
      <RoundedBox args={[0.44, 0.035, 0.42]} radius={0.012} smoothness={2} material={kit.chairWood} position={[0, seatY, 0]} castShadow />
      <RoundedBox args={[0.4, 0.05, 0.37]} radius={0.022} smoothness={3} material={kit.fabric} position={[0, seatY + 0.04, -0.01]} castShadow />
      {legs.map(([x, z]) => (
        <mesh key={`${x}:${z}`} material={kit.chairWood} position={[x, seatY / 2, z]} castShadow>
          <cylinderGeometry args={[0.017, 0.013, seatY, 8]} />
        </mesh>
      ))}
      {/* Back: two posts carrying a curved-feel rail, leaning back a little. */}
      <group position={[0, seatY, 0.19]} rotation={[-0.12, 0, 0]}>
        {[-0.185, 0.185].map((x) => (
          <mesh key={x} material={kit.chairWood} position={[x, 0.21, 0]} castShadow>
            <cylinderGeometry args={[0.016, 0.017, 0.42, 8]} />
          </mesh>
        ))}
        <RoundedBox args={[0.42, 0.15, 0.035]} radius={0.014} smoothness={3} material={kit.chairWood} position={[0, 0.34, 0]} castShadow />
        <mesh material={kit.chairWood} position={[0, 0.16, 0]} castShadow>
          <boxGeometry args={[0.37, 0.025, 0.02]} />
        </mesh>
      </group>
    </group>
  );
}

/** A rounded-rectangle outline on the floor: the selection mark around a table and its chairs. */
function useOutline(w, h) {
  return useMemo(() => {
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
    const outer = rr(new THREE.Shape(), w, h, r);
    outer.holes.push(rr(new THREE.Path(), w - 0.12, h - 0.12, Math.max(0.01, r - 0.06)));
    return new THREE.ShapeGeometry(outer, 24);
  }, [w, h]);
}

function Table({ item, state, selected, palette, kit, onSelect, onEdit }) {
  const { dims } = item;
  const tone = palette.tone[state.tone] || palette.tone.neutral;
  const reach = CHAIR_REACH + 0.12;
  const outline = useOutline(dims.width + reach * 2, dims.depth + reach * 2);
  useEffect(() => () => outline.dispose(), [outline]);
  const chairs = useMemo(() => chairSpots(item.shape, item.seats, dims), [item.shape, item.seats, dims]);
  const pick = (e) => { e.stopPropagation(); onSelect(item.id); };
  return (
    <group position={[item.x, 0, item.z]}>
      <group
        onClick={pick}
        onDoubleClick={onEdit ? (e) => { e.stopPropagation(); onSelect(item.id); onEdit(item.id); } : undefined}
        onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { document.body.style.cursor = ''; }}
      >
        {item.shape === 'round' ? <RoundTable dims={dims} kit={kit} /> : <RectTable dims={dims} kit={kit} />}
        {chairs.map((c, i) => (
          <group key={i} position={[c.x, 0, c.z]} rotation={[0, c.rot, 0]}>
            <Chair kit={kit} />
          </group>
        ))}
      </group>
      {/* The status: a small light on the table, in the tone of the word. */}
      <mesh position={[0, TABLE_HEIGHT + 0.018, 0]}>
        <cylinderGeometry args={[0.07, 0.075, 0.036, 28]} />
        <meshBasicMaterial color={tone} toneMapped={false} />
      </mesh>
      {/* Selection: an outline on the floor in the business's ink, never a recoloured table. */}
      {selected && (
        <mesh geometry={outline} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
          <meshBasicMaterial color={palette.selected} toneMapped={false} />
        </mesh>
      )}
      <Html position={[0, 1.3, 0]} center distanceFactor={9} zIndexRange={[10, 0]}>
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
            boxShadow: '0 1px 2px rgb(0 0 0 / 0.12)',
          }}
        >
          {item.label}
          <span style={{ marginLeft: 6, fontWeight: 500, color: `var(--${state.tone === 'neutral' ? 'text-2' : state.tone})` }}>{state.label}</span>
        </button>
      </Html>
    </group>
  );
}

/** The room: board floor and a low wall around it. */
function Room({ width, depth, kit }) {
  useEffect(() => {
    // One texture is 12 boards of 14 cm: about 1.7 m square.
    kit.plank.repeat.set(width / 1.7, depth / 1.7);
    kit.plank.needsUpdate = true;
  }, [kit, width, depth]);
  const h = 0.42;
  const t = 0.12;
  const walls = [
    { p: [0, h / 2, -depth / 2 - t / 2], s: [width + t * 2, h, t] },
    { p: [0, h / 2, depth / 2 + t / 2], s: [width + t * 2, h, t] },
    { p: [-width / 2 - t / 2, h / 2, 0], s: [t, h, depth] },
    { p: [width / 2 + t / 2, h / 2, 0], s: [t, h, depth] },
  ];
  return (
    <group>
      <mesh material={kit.floor} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, depth]} />
      </mesh>
      {walls.map((w, i) => (
        <group key={i}>
          <mesh material={kit.wall} position={w.p} castShadow receiveShadow>
            <boxGeometry args={w.s} />
          </mesh>
          <mesh material={kit.wallCap} position={[w.p[0], h + 0.012, w.p[2]]} castShadow>
            <boxGeometry args={[w.s[0] + 0.02, 0.024, w.s[2] + 0.02]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** The camera direction: from the front, looking down at the floor. */
const VIEW = new THREE.Vector3(0, 0.82, 0.78).normalize();

/** Frames the whole room for the canvas's shape, when it opens and when it is resized. */
function FitCamera({ width, depth }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!size.width || !size.height) return;
    const v = THREE.MathUtils.degToRad(camera.fov / 2);
    const h = Math.atan(Math.tan(v) * (size.width / size.height));
    // The front edge is nearer the camera, so it looks wider: leave room for it.
    const across = ((width / 2 + 0.3) / Math.tan(h)) * 1.22;
    const along = ((depth / 2 + 0.6) / Math.tan(v)) * 0.98;
    const distance = Math.max(across, along, 5);
    camera.position.copy(VIEW).multiplyScalar(distance);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target.set(0, 0, 0);
      controls.maxDistance = distance * 1.8;
      controls.update();
    }
    invalidate();
  }, [camera, controls, invalidate, size.width, size.height, width, depth]);
  return null;
}

/** Tone mapping that keeps the portal's colours honest, re-set when the theme changes. */
function Exposure({ dark }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    gl.toneMapping = THREE.NeutralToneMapping;
    gl.toneMappingExposure = dark ? 1.1 : 1.05;
    invalidate();
  }, [gl, dark, invalidate]);
  return null;
}

export default function FloorScene({ tables, layoutOf, tile, stateOf, selectedId, onSelect, onEdit }) {
  const version = useThemeVersion();
  const palette = usePalette(version);
  const kit = useMaterials(palette);
  const { items, spanX, spanZ } = useMemo(() => sceneTables(tables, layoutOf, tile), [tables, layoutOf, tile]);
  const byId = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  const roomW = Math.max(spanX + 2.4, 8);
  const roomD = Math.max(spanZ + 2.4, 6);
  const reach = Math.max(roomW, roomD);
  // The contact shadow is drawn once; draw it again when a table moves or changes.
  const layoutKey = items.map((i) => `${i.id}:${i.x.toFixed(2)}:${i.z.toFixed(2)}:${i.shape}:${i.dims.width.toFixed(2)}:${i.seats ?? 0}`).join('|');

  return (
    <div data-testid="floor-3d" style={{ height: 460, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
      <Canvas
        shadows="soft"
        dpr={[1, 1.75]}
        camera={{ position: [0, reach * 0.82, reach * 0.78], fov: 38 }}
        // Rendered on demand: frames are drawn when something changes, not 60 times a second.
        frameloop="demand"
        onPointerMissed={() => onSelect(null)}
      >
        <hemisphereLight args={[palette.sky, palette.ground, palette.dark ? 1.05 : 0.95]} />
        <directionalLight
          position={[reach * 0.45, reach * 0.75, reach * 0.3]}
          intensity={palette.dark ? 2.5 : 2.3}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
          shadow-normalBias={0.02}
          shadow-radius={6}
          shadow-camera-left={-reach * 0.75}
          shadow-camera-right={reach * 0.75}
          shadow-camera-top={reach * 0.75}
          shadow-camera-bottom={-reach * 0.75}
          shadow-camera-far={reach * 3}
        />
        <directionalLight position={[-reach * 0.5, reach * 0.4, -reach * 0.3]} intensity={0.35} />
        <Exposure dark={palette.dark} />
        <FitCamera width={roomW} depth={roomD} />
        <Room width={roomW} depth={roomD} kit={kit} />
        <ContactShadows key={layoutKey} frames={1} position={[0, 0.002, 0]} scale={[roomW, roomD]} resolution={1024} blur={2.4} far={1} opacity={palette.dark ? 0.7 : 0.55} />
        {items.map((item) => (
          <Table
            key={item.id}
            item={item}
            state={stateOf(byId.get(item.id))}
            selected={item.id === selectedId}
            palette={palette}
            kit={kit}
            onSelect={onSelect}
            onEdit={onEdit}
          />
        ))}
        <OrbitControls
          makeDefault
          enablePan={false}
          minDistance={4}
          maxDistance={reach * 3}
          minPolarAngle={0.25}
          maxPolarAngle={Math.PI / 2.3}
        />
      </Canvas>
    </div>
  );
}
