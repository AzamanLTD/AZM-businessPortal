/**
 * What goes inside AzStage for the forecourt: a slab per island with a pillar
 * per pump (a state tone and, in the label, the word and the attendant), and
 * an upright cylinder per tank. A tank's level is the filled part of the
 * cylinder; a tank with no reading is a bare outline and a dash, never an empty
 * tank. A pump whose state is not known is an outline, never idle. Two tones
 * from the portal's palette, no glow, nothing moves. Loaded lazily by FuelTwin.
 */
import { useMemo } from 'react';
import { Html } from '@react-three/drei';
import { CylinderGeometry, BoxGeometry } from 'three';
import { TANK_H, TANK_R } from './fuelSupport';
import { readPalette, resolveColor, useThemeVersion } from '@/components/floor3d/floorPalette';

const PILLAR = [0.46, 0.95, 0.34];
const pillarGeo = new BoxGeometry(...PILLAR);
const shellGeo = new CylinderGeometry(TANK_R, TANK_R, TANK_H, 28);
const labelStyle = (known, selected) => ({
  maxWidth: 120, padding: '2px 6px', border: `1px ${known ? 'solid' : 'dashed'} ${selected ? 'var(--accent-ink)' : 'var(--line-firm)'}`, borderRadius: 'var(--r2)',
  background: 'var(--surface)', color: 'var(--text)', font: '500 11px/1.2 var(--font)', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
});

function Pump({ p, index, palette, selected, onSelect }) {
  const tone = p.state.tone;
  const colour = selected ? palette.selected : tone === 'busy' ? palette.go : tone === 'issue' ? palette.stop : tone === 'off' ? palette.frame : palette.top;
  return (
    <group position={[p.x, 0.06, 0]} onClick={(e) => { e.stopPropagation(); onSelect(p.id); }}>
      {p.state.known ? (
        <mesh position={[0, PILLAR[1] / 2, 0]} geometry={pillarGeo} castShadow receiveShadow>
          <meshStandardMaterial color={colour} roughness={0.9} metalness={0} />
        </mesh>
      ) : (
        <lineSegments position={[0, PILLAR[1] / 2, 0]}>
          <edgesGeometry args={[pillarGeo]} />
          <lineBasicMaterial color={selected ? palette.selected : palette.frame} />
        </lineSegments>
      )}
      <Html position={[0, 0.02, 0.5 + (index % 2) * 0.36]} center zIndexRange={[10, 0]}>
        <button type="button" onClick={() => onSelect(p.id)} aria-pressed={selected} aria-label={p.spoken} style={labelStyle(p.state.known, selected)}>
          {p.number === null ? '—' : p.number} · {p.state.known ? p.state.label : '—'}{p.attendant ? ` · ${p.attendant}` : ''}
        </button>
      </Html>
    </group>
  );
}

function Tank({ t, index, palette, hold, selected, onSelect }) {
  const { level } = t;
  const fill = level.fill;
  return (
    <group position={[t.x, 0, t.z]} onClick={(e) => { e.stopPropagation(); onSelect(t.id); }}>
      {level.litres !== null && (
        <mesh position={[0, TANK_H / 2, 0]} geometry={shellGeo}>
          <meshStandardMaterial color={palette.frame} transparent opacity={0.16} roughness={0.9} metalness={0} depthWrite={false} />
        </mesh>
      )}
      <lineSegments position={[0, TANK_H / 2, 0]}>
        <edgesGeometry args={[shellGeo, 25]} />
        <lineBasicMaterial color={selected ? palette.selected : palette.frame} />
      </lineSegments>
      {fill !== null && fill > 0 && (
        <mesh position={[0, (TANK_H * fill) / 2, 0]} scale={[0.94, fill, 0.94]} castShadow>
          <cylinderGeometry args={[TANK_R, TANK_R, TANK_H, 28]} />
          <meshStandardMaterial color={level.low ? hold : palette.top} roughness={0.9} metalness={0} />
        </mesh>
      )}
      {level.reorderFill !== null && (
        <mesh position={[0, TANK_H * level.reorderFill, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <ringGeometry args={[TANK_R * 0.97, TANK_R * 1.05, 28]} />
          <meshStandardMaterial color={hold} roughness={0.9} metalness={0} />
        </mesh>
      )}
      <Html position={[0, 0.02, TANK_R + 0.45 + (index % 2) * 0.36]} center zIndexRange={[10, 0]}>
        <button type="button" onClick={() => onSelect(t.id)} aria-pressed={selected} aria-label={t.spoken} style={labelStyle(level.litres !== null, selected)}>
          {t.label} · {t.litresText}{level.low ? ' · low' : ''}
        </button>
      </Html>
    </group>
  );
}

export default function FuelTwinScene({ scene, selectedId = null, onSelect }) {
  const version = useThemeVersion();
  const palette = useMemo(() => readPalette(), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const hold = useMemo(() => resolveColor('var(--hold)', '#a15c07'), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <group>
      {scene.islands.map((island) => (
        <group key={island.id} position={[0, 0, island.z]}>
          <mesh position={[0, 0.03, 0]} receiveShadow>
            <boxGeometry args={[island.w + 0.4, 0.06, 0.8]} />
            <meshStandardMaterial color={palette.floor} roughness={0.95} metalness={0} />
          </mesh>
          {island.pumps.map((p, i) => (
            <Pump key={p.id} p={p} index={i} palette={palette} selected={p.id === selectedId} onSelect={onSelect} />
          ))}
        </group>
      ))}
      {scene.tanks.map((t, i) => (
        <Tank key={t.id} t={t} index={i} palette={palette} hold={hold} selected={t.id === selectedId} onSelect={onSelect} />
      ))}
    </group>
  );
}
