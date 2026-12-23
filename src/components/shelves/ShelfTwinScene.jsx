/**
 * What goes inside AzStage for the shelves: planks, uprights, and each product
 * as a row of blocks standing back from the front, one block per bar of stock
 * depth. Nothing is drawn for an empty slot (a gap); a low slot has an amber
 * clip; a product with unknown stock is one bare grey block. Two tones from
 * the portal's palette, no glow. Loaded lazily by ShelfTwin.
 */
import { useMemo } from 'react';
import { Html } from '@react-three/drei';
import { stockDepth } from './shelfModel';
import { SLOT_W, UNIT_DEPTH } from './shelvesSupport';
import { readPalette, resolveColor, useThemeVersion } from '@/components/floor3d/floorPalette';

const PLANK = 0.04;
const BLOCK = [SLOT_W * 0.7, 0.28, UNIT_DEPTH * 0.85];

function Slot({ x, product, palette, hold, selected, onSelect }) {
  const depth = stockDepth(product);
  const blocks = depth.level === 'unknown' ? 1 : depth.bars;
  const colour = depth.level === 'unknown' ? palette.unknown : selected ? palette.selected : palette.top;
  return (
    <group position={[x, 0, 0]} onClick={(e) => { e.stopPropagation(); onSelect(product.id); }}>
      {Array.from({ length: blocks }, (_, i) => (
        <mesh key={i} position={[0, BLOCK[1] / 2, UNIT_DEPTH * (i - blocks / 2 + 0.5)]} castShadow receiveShadow>
          <boxGeometry args={BLOCK} />
          <meshStandardMaterial color={colour} roughness={0.9} metalness={0} />
        </mesh>
      ))}
      {depth.level === 'low' && (
        <mesh position={[0, BLOCK[1] + 0.03, UNIT_DEPTH * (-blocks / 2)]}>
          <boxGeometry args={[BLOCK[0] * 0.6, 0.05, 0.02]} />
          <meshStandardMaterial color={hold} roughness={0.8} metalness={0} />
        </mesh>
      )}
      <Html position={[0, 0.02, UNIT_DEPTH * 3]} center zIndexRange={[10, 0]}>
        <button
          type="button"
          onClick={() => onSelect(product.id)}
          aria-pressed={selected}
          aria-label={`${product.name}, ${depth.label}`}
          style={{ maxWidth: 88, padding: '2px 6px', border: '1px solid var(--line-firm)', borderRadius: 'var(--r2)', background: 'var(--surface)', color: 'var(--text)', font: '500 11px/1.2 var(--font)', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {product.name}{depth.level === 'unknown' ? ' —' : ''}
        </button>
      </Html>
    </group>
  );
}

export default function ShelfTwinScene({ scene, selectedId = null, onSelect }) {
  const version = useThemeVersion();
  const palette = useMemo(() => readPalette(), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const hold = useMemo(() => resolveColor('var(--hold)', '#a15c07'), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <group>
      {scene.aisles.map((aisle) => (
        <group key={aisle.id} position={[aisle.x, 0, 0]}>
          {[-aisle.w / 2, aisle.w / 2].map((x) => (
            <mesh key={x} position={[x, scene.height / 2, 0]} castShadow>
              <boxGeometry args={[PLANK, scene.height, 0.5]} />
              <meshStandardMaterial color={palette.frame} roughness={0.9} metalness={0} />
            </mesh>
          ))}
          {aisle.shelves.map((shelf) => (
            <group key={shelf.id} position={[0, shelf.y, 0]}>
              <mesh position={[0, PLANK / 2, 0]} castShadow receiveShadow>
                <boxGeometry args={[aisle.w, PLANK, 0.5]} />
                <meshStandardMaterial color={palette.floor} roughness={0.95} metalness={0} />
              </mesh>
              <group position={[0, PLANK, 0]}>
                {shelf.slots.map(({ product, x }) => (
                  <Slot key={product.id} x={x} product={product} palette={palette} hold={hold} selected={product.id === selectedId} onSelect={onSelect} />
                ))}
              </group>
            </group>
          ))}
          <Html position={[0, scene.height, 0]} center zIndexRange={[10, 0]}>
            <span style={{ font: '600 12px/1 var(--font)', color: 'var(--text)', whiteSpace: 'nowrap' }}>{aisle.name}</span>
          </Html>
        </group>
      ))}
    </group>
  );
}
