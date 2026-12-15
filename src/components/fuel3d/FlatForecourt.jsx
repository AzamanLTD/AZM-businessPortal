/**
 * The flat forecourt: a pump board and a tank table with nothing on a GPU. It
 * is the default view, the floor for reduced motion, no WebGL2 and the Still
 * tier, and the view while the 3D loads.
 *
 * A pump says its number, its state word and the attendant's initials; a pump
 * with no state the page knows is dashed and says "State not known", never
 * idle. A tank says its level in litres and how it is known ("dip 14 min ago");
 * a tank with no reading is an empty outline and a dash, never an empty tank.
 */
import './fuel3d.css';

function Pump({ pump, selected, onSelect }) {
  return (
    <button
      type="button"
      className="fuel-pump"
      data-testid={`fuel-pump-${pump.id}`}
      data-tone={pump.state.tone}
      aria-pressed={selected}
      aria-label={pump.spoken}
      onClick={() => onSelect(pump.id)}
    >
      <span className="fuel-pump__no">{pump.number === null ? 'Pump —' : `Pump ${pump.number}`}</span>
      <span className="fuel-pump__state">{pump.state.known ? pump.state.label : 'State not known'}</span>
      <span className="fuel-pump__who">{pump.attendant || '—'}</span>
    </button>
  );
}

function Tank({ tank, selected, onSelect }) {
  const { level } = tank;
  return (
    <button
      type="button"
      className="fuel-tank"
      data-testid={`fuel-tank-${tank.id}`}
      data-known={level.litres === null ? 'false' : 'true'}
      data-low={level.low === true ? 'true' : 'false'}
      aria-pressed={selected}
      aria-label={tank.spoken}
      onClick={() => onSelect(tank.id)}
    >
      <span className="fuel-tank__name">{tank.label}<span>{tank.grade || '—'}</span></span>
      <span className="fuel-gauge" aria-hidden>
        {level.fill !== null && <i style={{ width: `${Math.round(level.fill * 100)}%` }} />}
        {level.reorderFill !== null && <b style={{ left: `${Math.round(level.reorderFill * 100)}%` }} />}
      </span>
      <span className="fuel-tank__num">
        <span style={{ font: 'inherit', color: 'inherit' }} data-testid={`fuel-level-${tank.id}`}>{tank.litresText}</span>
        <span>{level.reading || 'no reading'}{level.low ? ' · low' : ''}</span>
      </span>
    </button>
  );
}

export default function FlatForecourt({ forecourt, selectedId = null, tier = 'still', onSelect }) {
  return (
    <div className="fuel-board" data-testid="fuel-board" data-tier={tier} role="group" aria-label="Forecourt">
      {forecourt.islands.map((island) => (
        <section key={island.id} className="fuel-island" aria-label={island.name} data-testid={`fuel-island-${island.id}`}>
          <div className="fuel-island__name">{island.name}</div>
          <div className="fuel-island__row">
            {island.pumps.map((p) => <Pump key={p.id} pump={p} selected={p.id === selectedId} onSelect={onSelect} />)}
          </div>
        </section>
      ))}
      {forecourt.tanks.length > 0 && (
        <section className="fuel-tanks" aria-label="Tanks" data-testid="fuel-tanks">
          <div className="fuel-island__name">Tanks</div>
          {forecourt.tanks.map((t) => <Tank key={t.id} tank={t} selected={t.id === selectedId} onSelect={onSelect} />)}
        </section>
      )}
    </div>
  );
}
