/**
 * What goes inside AzStage for the route board: a flat ribbon per line with a
 * post at each end, and each vehicle as one low block standing on the ribbon.
 * A vehicle whose place is not known (on the road: no position is shared) is
 * a bare grey outline at the start, never a solid block. Two tones from the
 * portal's palette, no glow, nothing moves between reports. Loaded lazily by
 * RideTwin.
 */
import { useMemo } from 'react';
import { Html } from '@react-three/drei';
import { BoxGeometry } from 'three';
import { LINE_LEN } from './rideSupport';
import { readPalette, resolveColor, useThemeVersion } from '@/components/floor3d/floorPalette';

const BLOCK = [0.8, 0.3, 0.44];
const box = new BoxGeometry(...BLOCK);

function Vehicle({ v, index, palette, hold, selected, onSelect }) {
  const colour = selected ? palette.selected : v.tone === 'hold' ? hold : v.tone === 'go' ? palette.go : palette.top;
  return (
    <group position={[v.x, 0.03, 0]} onClick={(e) => { e.stopPropagation(); onSelect(v.id); }}>
      {v.known ? (
        <mesh position={[0, BLOCK[1] / 2, 0]} geometry={box} castShadow receiveShadow>
          <meshStandardMaterial color={colour} roughness={0.9} metalness={0} />
        </mesh>
      ) : (
        <lineSegments position={[0, BLOCK[1] / 2, 0]}>
          <edgesGeometry args={[box]} />
          <lineBasicMaterial color={selected ? palette.selected : palette.frame} />
        </lineSegments>
      )}
      <Html position={[0, 0.02, 0.62 + (index % 2) * 0.34]} center zIndexRange={[10, 0]}>
        <button
          type="button"
          onClick={() => onSelect(v.id)}
          aria-pressed={selected}
          aria-label={v.spoken}
          style={{ maxWidth: 112, padding: '2px 6px', border: `1px ${v.known ? 'solid' : 'dashed'} var(--line-firm)`, borderRadius: 'var(--r2)', background: 'var(--surface)', color: 'var(--text)', font: '500 11px/1.2 var(--font)', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {v.label}{v.known ? '' : ' —'}
        </button>
      </Html>
    </group>
  );
}

export default function RideTwinScene({ scene, selectedId = null, onSelect }) {
  const version = useThemeVersion();
  const palette = useMemo(() => readPalette(), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const hold = useMemo(() => resolveColor('var(--hold)', '#a15c07'), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <group>
      {scene.lines.map((line) => (
        <group key={line.id} position={[0, 0, line.z]}>
          <mesh position={[0, 0.01, 0]} receiveShadow>
            <boxGeometry args={[LINE_LEN, 0.02, 0.2]} />
            <meshStandardMaterial color={palette.floor} roughness={0.95} metalness={0} />
          </mesh>
          {[-LINE_LEN / 2, LINE_LEN / 2].map((x) => (
            <mesh key={x} position={[x, 0.2, 0]} castShadow>
              <boxGeometry args={[0.12, 0.4, 0.12]} />
              <meshStandardMaterial color={palette.frame} roughness={0.9} metalness={0} />
            </mesh>
          ))}
          <Html position={[-LINE_LEN / 2, 0.4, -0.55]} center zIndexRange={[10, 0]}>
            <span style={{ font: '500 11px/1 var(--font)', color: 'var(--text-2)', whiteSpace: 'nowrap' }}>{line.origin || '—'}</span>
          </Html>
          <Html position={[LINE_LEN / 2, 0.4, -0.55]} center zIndexRange={[10, 0]}>
            <span style={{ font: '500 11px/1 var(--font)', color: 'var(--text-2)', whiteSpace: 'nowrap' }}>{line.destination || '—'}</span>
          </Html>
          {line.vehicles.map((v, i) => (
            <Vehicle key={v.id} v={v} index={i} palette={palette} hold={hold} selected={v.id === selectedId} onSelect={onSelect} />
          ))}
        </group>
      ))}
    </group>
  );
}
