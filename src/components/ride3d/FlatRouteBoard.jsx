/**
 * The flat route board: the operator's trips as lines from start to end, with
 * a chip for each vehicle. It is the default view, the floor for reduced
 * motion, no WebGL2 and the Still tier, and the view while the 3D loads.
 *
 * A chip says the vehicle, its status word and its seats ("7 / 14"). Where
 * the server has not said (no seat figure, a status this page does not know,
 * a vehicle on the road: the server shares no position) the chip is dashed and
 * the number is a dash, never a zero and never "on time".
 */
import './ride3d.css';

function Chip({ vehicle, selected, onSelect }) {
  const { seats } = vehicle;
  return (
    <button
      type="button"
      className="ride-chip"
      data-testid={`ride-chip-${vehicle.id}`}
      data-known={vehicle.known ? 'true' : 'false'}
      data-tone={vehicle.tone}
      aria-pressed={selected}
      aria-label={vehicle.spoken}
      onClick={() => onSelect(vehicle.id)}
    >
      <span className="ride-chip__top">{vehicle.label}</span>
      <span className="ride-chip__status">{vehicle.known ? vehicle.status : `${vehicle.status} · position —`}</span>
      <span className="ride-chip__seats">
        {seats.fill !== null && <span className="ride-meter" aria-hidden><i style={{ width: `${Math.round(seats.fill * 100)}%` }} /></span>}
        <span className="i-num" data-testid={`ride-seats-${vehicle.id}`}>{seats.taken ?? '—'} / {seats.capacity ?? '—'}</span>
      </span>
    </button>
  );
}

export default function FlatRouteBoard({ board, selectedId = null, tier = 'still', onSelect }) {
  return (
    <div className="ride-board" data-testid="ride-board" data-tier={tier} role="group" aria-label="Route board">
      {board.lines.map((line) => {
        const starts = line.vehicles.filter((v) => v.at !== 'end');
        const ends = line.vehicles.filter((v) => v.at === 'end');
        return (
          <section key={line.id} className="ride-line" aria-label={`Route: ${line.name}`} data-testid={`ride-line-${line.id}`}>
            <div className="ride-line__name">{line.name}</div>
            <div className="ride-line__track">
              <div className="ride-post">{line.origin || '—'}</div>
              <div className="ride-ribbon">
                <div className="ride-side" data-side="start">
                  {starts.map((v) => <Chip key={v.id} vehicle={v} selected={v.id === selectedId} onSelect={onSelect} />)}
                </div>
                <div className="ride-side" data-side="end">
                  {ends.map((v) => <Chip key={v.id} vehicle={v} selected={v.id === selectedId} onSelect={onSelect} />)}
                </div>
              </div>
              <div className="ride-post">{line.destination || '—'}</div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
