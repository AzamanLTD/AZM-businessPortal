/**
 * One small picture per vertical, drawn from code (no file is downloaded): two
 * tones from the vertical's colour and the portal's ink, flat, no glow. It
 * sits on the upper tone of Today and is decoration only (hidden from
 * screen readers). On the Full tier a few parts move slowly (steam, a bus on
 * its road, lit windows, a drop at the pump); Lite and Still draw it at rest.
 * The motion lives in src/styles/vertical.css, keyed on data-tier.
 */
const LINE = { fill: 'none', stroke: 'var(--text-3)', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };

function Eat() {
  return (
    <>
      <ellipse cx="110" cy="106" rx="66" ry="5" fill="var(--v-soft)" />
      <g className="vs-steam" {...LINE}>
        <path d="M86 44c-6-8 6-12 0-22" style={{ '--d': 0 }} />
        <path d="M110 46c-6-8 6-12 0-24" style={{ '--d': 1 }} />
        <path d="M134 44c-6-8 6-12 0-22" style={{ '--d': 2 }} />
      </g>
      <path d="M48 62h124c0 28-27 42-62 42S48 90 48 62z" fill="var(--v)" />
      <path d="M52 76h116M60 88h100" stroke="var(--v-soft)" strokeWidth="3" strokeLinecap="round" opacity=".55" />
      <rect x="42" y="55" width="136" height="10" rx="5" fill="var(--v-ink)" />
      <path d="M172 50l20-24" {...LINE} />
      <path d="M180 56l22-20" {...LINE} />
    </>
  );
}

function Shop() {
  return (
    <>
      <ellipse cx="110" cy="106" rx="70" ry="5" fill="var(--v-soft)" />
      <rect x="30" y="70" width="44" height="34" rx="6" fill="var(--v-soft)" stroke="var(--v-edge)" />
      <rect x="150" y="62" width="40" height="42" rx="6" fill="var(--v-soft)" stroke="var(--v-edge)" />
      <path d="M92 44c0-14 8-22 18-22s18 8 18 22" {...LINE} />
      <path d="M78 44h64l8 60H70z" fill="var(--v)" />
      <path d="M78 44h64l1.4 10H76.6z" fill="var(--v-ink)" />
      <circle cx="110" cy="76" r="9" fill="var(--v-soft)" />
      <path d="M105 76l4 4 7-8" fill="none" stroke="var(--v-ink)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

function Stay() {
  const win = (x, y, lit, d) => <rect key={`${x}-${y}`} className={lit ? 'vs-lit' : undefined} style={lit ? { '--d': d } : undefined} x={x} y={y} width="12" height="14" rx="3" fill={lit ? 'var(--v-soft)' : 'var(--v-ink)'} opacity={lit ? 1 : 0.5} />;
  return (
    <>
      <ellipse cx="110" cy="106" rx="70" ry="5" fill="var(--v-soft)" />
      <rect x="64" y="24" width="92" height="80" rx="8" fill="var(--v)" />
      <rect x="64" y="24" width="92" height="10" rx="5" fill="var(--v-ink)" />
      {[0, 1, 2].map((r) => [0, 1, 2].map((c) => win(78 + c * 24, 42 + r * 18, (r + c) % 2 === 0, (r * 3 + c) % 4)))}
      <rect x="99" y="82" width="22" height="22" rx="4" fill="var(--v-soft)" />
      <path d="M96 82h28" stroke="var(--v-ink)" strokeWidth="3" strokeLinecap="round" />
      <path d="M40 104V74M180 104V62" {...LINE} />
      <circle cx="40" cy="68" r="9" fill="var(--v-soft)" stroke="var(--v-edge)" />
      <circle cx="180" cy="56" r="11" fill="var(--v-soft)" stroke="var(--v-edge)" />
    </>
  );
}

function Ride() {
  return (
    <>
      <path d="M10 104h200" {...LINE} />
      <path className="vs-road" d="M16 110h188" fill="none" stroke="var(--v-edge)" strokeWidth="2" strokeDasharray="10 12" strokeLinecap="round" />
      <g className="vs-bus">
        <rect x="52" y="58" width="104" height="38" rx="10" fill="var(--v)" />
        <rect x="52" y="58" width="104" height="9" rx="4.5" fill="var(--v-ink)" />
        {[62, 82, 102, 122].map((x) => <rect key={x} x={x} y="72" width="14" height="12" rx="3" fill="var(--v-soft)" />)}
        <rect x="140" y="72" width="10" height="20" rx="3" fill="var(--v-soft)" />
        <circle cx="80" cy="98" r="8" fill="var(--text-2)" /><circle cx="80" cy="98" r="3" fill="var(--v-soft)" />
        <circle cx="130" cy="98" r="8" fill="var(--text-2)" /><circle cx="130" cy="98" r="3" fill="var(--v-soft)" />
      </g>
      <path d="M176 22a11 11 0 0 1 11 11c0 9-11 21-11 21s-11-12-11-21a11 11 0 0 1 11-11z" fill="var(--v-soft)" stroke="var(--v-edge)" />
      <circle cx="176" cy="33" r="4" fill="var(--v)" />
    </>
  );
}

function Fuel() {
  return (
    <>
      <ellipse cx="110" cy="106" rx="70" ry="5" fill="var(--v-soft)" />
      <path d="M36 40h148" stroke="var(--v-ink)" strokeWidth="5" strokeLinecap="round" />
      <path d="M52 40v64M168 40v64" {...LINE} opacity=".6" />
      <rect x="86" y="46" width="48" height="58" rx="8" fill="var(--v)" />
      <rect x="94" y="54" width="32" height="16" rx="4" fill="var(--v-soft)" />
      <path d="M99 62h10" stroke="var(--v-ink)" strokeWidth="3" strokeLinecap="round" />
      <rect x="80" y="100" width="60" height="6" rx="3" fill="var(--v-ink)" />
      <path d="M134 62c14 0 18 8 18 18v10" {...LINE} />
      <path d="M152 90l4 6" {...LINE} />
      <path className="vs-drop" d="M156 100c-3 4-4 6-4 8a4 4 0 0 0 8 0c0-2-1-4-4-8z" fill="var(--v)" />
    </>
  );
}

const SCENES = { eat: Eat, shop: Shop, stay: Stay, ride: Ride, fuel: Fuel };

/** @param {{ vertical: 'eat'|'shop'|'stay'|'ride'|'fuel' }} props */
export default function VerticalScene({ vertical }) {
  const Scene = SCENES[vertical];
  if (!Scene) return null;
  return (
    <svg className="vs" data-scene={vertical} viewBox="0 0 220 120" aria-hidden focusable="false" role="presentation">
      <Scene />
    </svg>
  );
}
