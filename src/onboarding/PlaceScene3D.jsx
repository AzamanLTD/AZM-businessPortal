/**
 * The place in 3D, built from plain boxes and cylinders so nothing is
 * downloaded. It is only ever mounted inside AzStage (see PlaceStage), which
 * is loaded lazily. No text is drawn here: the name is shown by the page.
 *
 * Pieces stand once the server confirms the step they belong to; drafts stand
 * lighter so the picture never claims more than the server holds.
 */
const WALL = '#f4f5f6';
const FLOOR = '#d9dce0';
const DARK = '#8a9098';

function Piece({ position, size, color, confirmed = true, cylinder = false }) {
  return (
    <mesh position={position} castShadow receiveShadow>
      {cylinder ? <cylinderGeometry args={[size[0], size[0], size[1], 24]} /> : <boxGeometry args={size} />}
      <meshStandardMaterial color={color} transparent={!confirmed} opacity={confirmed ? 1 : 0.45} roughness={0.8} />
    </mesh>
  );
}

function Eat({ colour, saved }) {
  return (
    <group>
      <Piece position={[0, 1, -2.6]} size={[7, 2, 0.2]} color={WALL} />
      {[[-2, 0.4, 0], [0.4, 0.4, 0.8], [2.4, 0.4, -0.4]].map((p, i) => (
        <group key={i}>
          <Piece position={p} size={[0.7, 0.8]} color={WALL} cylinder confirmed={saved.outlet} />
          {[[-0.9, 0], [0.9, 0]].map((o, k) => <Piece key={k} position={[p[0] + o[0], 0.25, p[2] + o[1]]} size={[0.5, 0.5, 0.5]} color={DARK} confirmed={saved.outlet} />)}
        </group>
      ))}
      <Piece position={[3.1, 1.2, -2.4]} size={[1.2, 1.6, 0.1]} color={colour} confirmed={saved.items} />
    </group>
  );
}

function Shop({ colour, saved, itemCount }) {
  const boxes = Math.min(9, saved.items && itemCount ? itemCount : 0);
  return (
    <group>
      <Piece position={[0, 1.2, -2.6]} size={[7, 2.4, 0.2]} color={WALL} />
      {[0.5, 1.2, 1.9].map((y) => <Piece key={y} position={[0, y, -2.3]} size={[6, 0.08, 0.6]} color={DARK} />)}
      {Array.from({ length: boxes }, (_, i) => (
        <Piece key={i} position={[-2.4 + (i % 5) * 1.2, 0.75 + 0.7 * Math.floor(i / 5), -2.3]} size={[0.8, 0.5, 0.4]} color={colour} />
      ))}
    </group>
  );
}

function Stay({ colour, saved }) {
  const floors = 1 + [saved.name, saved.colours, saved.outlet, saved.hours].filter(Boolean).length;
  return (
    <group>
      {Array.from({ length: floors }, (_, i) => (
        <group key={i}>
          <Piece position={[0, 0.5 + i * 1.0, -1]} size={[4, 0.95, 2.4]} color={WALL} />
          {[-1.4, -0.45, 0.5, 1.4].map((x) => <Piece key={x} position={[x, 0.5 + i * 1.0, 0.22]} size={[0.5, 0.4, 0.05]} color={colour} />)}
        </group>
      ))}
    </group>
  );
}

function Ride({ colour, saved }) {
  return (
    <group>
      <Piece position={[0, 0.8, -0.5]} size={[5, 1.2, 1.5]} color={WALL} confirmed={saved.name} />
      <Piece position={[0, 0.55, -0.5]} size={[5.02, 0.22, 1.52]} color={colour} confirmed={saved.name} />
      {[-1.6, 1.6].map((x) => <Piece key={x} position={[x, 0.3, 0.3]} size={[0.38, 0.2]} color={DARK} cylinder />)}
    </group>
  );
}

function Fuel({ colour, saved }) {
  return (
    <group>
      <Piece position={[0, 2.2, -0.5]} size={[6, 0.2, 2.6]} color={colour} confirmed={saved.outlet} />
      {[-2.8, 2.8].map((x) => <Piece key={x} position={[x, 1.1, -0.5]} size={[0.15, 2.2, 0.15]} color={DARK} confirmed={saved.outlet} />)}
      {[-1, 1].map((x) => <Piece key={x} position={[x, 0.7, -0.5]} size={[0.7, 1.4, 0.5]} color={WALL} confirmed={saved.outlet} />)}
    </group>
  );
}

const PARTS = { FOOD_BEVERAGE: Eat, RETAIL: Shop, HOSPITALITY: Stay, LOGISTICS: Ride, FUEL: Fuel };

export default function PlaceScene3D({ vertical = '', colour = '#1F2328', saved = {}, itemCount }) {
  const Part = PARTS[vertical];
  const state = { name: false, colours: false, outlet: false, hours: false, items: false, ...saved };
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[14, 10]} />
        <meshStandardMaterial color={FLOOR} />
      </mesh>
      {Part ? <Part colour={colour} saved={state} itemCount={itemCount} /> : (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[6, 4]} />
          <meshStandardMaterial color="#c3c7cc" transparent opacity={0.5} />
        </mesh>
      )}
    </group>
  );
}
