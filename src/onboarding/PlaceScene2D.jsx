import { readability } from './placeModel';

/**
 * The flat 2D view of the place being built. It is the fallback when 3D is not
 * available (no WebGL2, reduced motion, the Still tier) and the whole picture
 * in Lite. It has no animation of its own.
 *
 * Honesty: a piece the server has confirmed is drawn solid; a draft (typed,
 * not saved yet) is drawn with a dashed outline. Nothing here is a number the
 * server did not send: the price board reads "—".
 *
 * Props:
 *   vertical  the category value (FOOD_BEVERAGE, RETAIL, HOSPITALITY, LOGISTICS, FUEL) or ''
 *   name      the name as typed or saved ('' draws a placeholder sign)
 *   colour    '#RRGGBB'
 *   logoUrl   a saved logo address, or ''
 *   saved     { name, colours, outlet, hours, items }  true when the server confirmed it
 *   draftItems  item names typed but not saved
 *   itemCount   how many items the server holds (undefined when not known)
 */
const GROUND = '#D9DCE0';
const SKY = '#EEF0F2';
const LINE = '#8A9098';
const WALL = '#FFFFFF';

const dash = (confirmed) => (confirmed ? undefined : '5 4');
const fade = (confirmed) => (confirmed ? 1 : 0.7);

function Sign({ name, colour, saved, x, y, w }) {
  const label = String(name || '').trim() || 'Your place';
  const text = label.length > 24 ? `${label.slice(0, 23)}…` : label;
  const ink = readability(colour)?.text || '#FFFFFF';
  return (
    <g data-testid="scene-sign" opacity={name ? fade(saved.name) : 0.5}>
      <rect x={x} y={y} width={w} height={40} rx={8} fill={colour} stroke={LINE} strokeDasharray={dash(saved.name && saved.colours !== false)} />
      <text x={x + w / 2} y={y + 26} textAnchor="middle" fontSize={text.length > 16 ? 15 : 19} fontWeight="600" fill={ink} fontFamily="system-ui, sans-serif">{text}</text>
    </g>
  );
}

function Eat({ colour, saved, draftItems, itemCount }) {
  const lines = draftItems.slice(0, 4);
  return (
    <g>
      {[150, 230, 310].map((cx) => (
        <g key={cx} opacity={fade(saved.outlet)}>
          <ellipse cx={cx} cy={192} rx={26} ry={9} fill={WALL} stroke={LINE} strokeDasharray={dash(saved.outlet)} />
          <rect x={cx - 3} y={192} width={6} height={14} fill={LINE} />
        </g>
      ))}
      <g opacity={fade(saved.items)}>
        <rect x={330} y={132} width={52} height={64} rx={4} fill={WALL} stroke={LINE} strokeDasharray={dash(saved.items)} />
        {(lines.length ? lines : ['', '', '']).map((t, i) => (
          <g key={i}>
            <rect x={337} y={142 + i * 14} width={t ? Math.min(38, 8 + t.length * 3) : 30} height={5} rx={2} fill={colour} opacity={t ? 1 : 0.25} />
          </g>
        ))}
      </g>
      {typeof itemCount === 'number' && itemCount > 0 && <text x={356} y={214} textAnchor="middle" fontSize={9} fill={LINE}>{`${itemCount} on the menu`}</text>}
    </g>
  );
}

function Shop({ colour, saved, draftItems, itemCount }) {
  const boxes = Math.min(6, saved.items && itemCount ? itemCount : draftItems.length);
  return (
    <g>
      {[150, 176, 202].map((y) => <rect key={y} x={110} y={y} width={260} height={5} fill={LINE} />)}
      {Array.from({ length: boxes }, (_, i) => (
        <rect key={i} x={122 + (i % 6) * 40} y={i < 6 ? 128 + 26 * Math.floor(i / 6) : 128} width={28} height={22} rx={3}
          fill={colour} opacity={saved.items ? 1 : 0.55} stroke={LINE} strokeDasharray={dash(saved.items)} />
      ))}
      {boxes === 0 && <text x={240} y={186} textAnchor="middle" fontSize={11} fill={LINE}>Empty shelves</text>}
    </g>
  );
}

function Stay({ colour, saved }) {
  const floors = 1 + [saved.name, saved.colours, saved.outlet, saved.hours].filter(Boolean).length;
  return (
    <g>
      {Array.from({ length: floors }, (_, i) => (
        <g key={i}>
          <rect x={150} y={198 - (i + 1) * 20} width={180} height={20} fill={WALL} stroke={LINE} />
          {[0, 1, 2, 3, 4].map((w) => <rect key={w} x={162 + w * 32} y={202 - (i + 1) * 20} width={14} height={11} fill={colour} opacity={0.35} />)}
        </g>
      ))}
    </g>
  );
}

function Ride({ colour, saved }) {
  return (
    <g opacity={fade(saved.name)}>
      <rect x={120} y={148} width={250} height={54} rx={10} fill={WALL} stroke={LINE} strokeDasharray={dash(saved.name)} />
      <rect x={120} y={184} width={250} height={9} fill={colour} />
      {[0, 1, 2, 3, 4].map((w) => <rect key={w} x={140 + w * 44} y={158} width={32} height={20} rx={3} fill={SKY} stroke={LINE} />)}
      <circle cx={160} cy={204} r={11} fill={LINE} />
      <circle cx={330} cy={204} r={11} fill={LINE} />
    </g>
  );
}

function Fuel({ colour, saved }) {
  return (
    <g>
      <rect x={110} y={128} width={260} height={10} fill={colour} opacity={fade(saved.outlet)} />
      {[130, 350].map((x) => <rect key={x} x={x} y={138} width={6} height={72} fill={LINE} />)}
      {[190, 270].map((x) => (
        <g key={x} opacity={fade(saved.outlet)}>
          <rect x={x} y={160} width={26} height={50} rx={4} fill={WALL} stroke={LINE} strokeDasharray={dash(saved.outlet)} />
          <rect x={x + 5} y={166} width={16} height={10} fill={SKY} />
        </g>
      ))}
      <g data-testid="scene-price-board">
        <rect x={392} y={118} width={56} height={46} rx={4} fill={WALL} stroke={LINE} />
        <text x={420} y={146} textAnchor="middle" fontSize={16} fill={LINE}>— —</text>
      </g>
    </g>
  );
}

const PARTS = { FOOD_BEVERAGE: Eat, RETAIL: Shop, HOSPITALITY: Stay, LOGISTICS: Ride, FUEL: Fuel };

export default function PlaceScene2D({
  vertical = '', name = '', colour = '#1F2328', logoUrl = '', saved = {}, draftItems = [], itemCount,
}) {
  const Part = PARTS[vertical];
  const state = { name: false, colours: false, outlet: false, hours: false, items: false, ...saved };
  return (
    <svg
      viewBox="0 0 480 300"
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
      data-testid="place-scene-2d"
      data-vertical={vertical || 'none'}
      role="img"
      aria-label={name ? `${name}, as it looks so far` : 'Your place, as it looks so far'}
    >
      <rect width="480" height="300" fill={SKY} />
      <rect y="210" width="480" height="90" fill={GROUND} />
      {!vertical && (
        <g data-testid="scene-empty">
          <rect x={90} y={100} width={300} height={110} rx={10} fill="none" stroke={LINE} strokeDasharray="6 5" />
          <text x={240} y={160} textAnchor="middle" fontSize={14} fill={LINE} fontFamily="system-ui, sans-serif">An empty plot, waiting for you</text>
        </g>
      )}
      {vertical && (
        <>
          {vertical !== 'HOSPITALITY' && vertical !== 'LOGISTICS' && vertical !== 'FUEL' && (
            <rect x={90} y={96} width={300} height={114} fill={WALL} stroke={LINE} />
          )}
          {Part && <Part colour={colour} saved={state} draftItems={draftItems} itemCount={itemCount} />}
          <Sign name={name} colour={colour} saved={state} x={140} y={vertical === 'HOSPITALITY' ? 38 : 56} w={200} />
          {logoUrl ? <image data-testid="scene-logo" href={logoUrl} x={92} y={vertical === 'HOSPITALITY' ? 36 : 54} width={40} height={40} preserveAspectRatio="xMidYMid slice" /> : null}
        </>
      )}
    </svg>
  );
}
