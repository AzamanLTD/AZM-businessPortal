// src/components/transit/VehicleSeatEditor.jsx
// A vehicle's seat grid, as the fleet page edits it: which cells are window
// seats, aisle seats, or space (a walkway, a door).
//
// PUT /api/business-os/transit/vehicles/:id/seat-map  { layout, rows, cols }  (transit.fleet.manage)
// The server refuses a grid that would remove, blank or block a seat someone
// has booked, and says which seats; that is shown as it is said.

import { useState } from 'react';
import { transitOpsApi } from '@/lib/marketplaceApi';
import { Button, Dialog, Input } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { SeatButton, SeatGrid } from '@/components/transit/TransitBits';
import { bookableCount, isSeatCell, makeGrid, serverSaid, toNum, vehicleName } from '@/lib/transitView';

const NEXT_TYPE = { WINDOW: 'AISLE', AISLE: 'NONE', NONE: 'WINDOW' };

export default function VehicleSeatEditor({ vehicle, canEdit, onClose, onSaved }) {
  const saved = vehicle.seatMap && Array.isArray(vehicle.seatMap.layout) ? vehicle.seatMap : null;
  const capacity = toNum(vehicle.capacity) || 0;
  const startCols = saved?.cols || 4;
  const startRows = saved?.rows || (capacity > 0 ? Math.ceil(capacity / startCols) : 6);
  const [rows, setRows] = useState(startRows);
  const [cols, setCols] = useState(startCols);
  // With no saved map, the grid starts from the vehicle's capacity: the cells past it are space.
  const [cells, setCells] = useState(() => saved?.layout ?? makeGrid(startRows, startCols, [], (n) => capacity > 0 && n > capacity));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  const resize = (nextRows, nextCols) => {
    const r = Math.min(40, Math.max(1, Math.trunc(Number(nextRows)) || 1));
    const c = Math.min(12, Math.max(1, Math.trunc(Number(nextCols)) || 1));
    setRows(r);
    setCols(c);
    setCells(makeGrid(r, c, cells));
  };
  const cycle = (seatId) => {
    if (!canEdit) return;
    setCells(cells.map((c) => (c.seatId === seatId ? { ...c, type: NEXT_TYPE[String(c.type).toUpperCase()] || 'WINDOW' } : c)));
  };

  const save = async () => {
    setSaving(true);
    setProblem('');
    try {
      await transitOpsApi.saveSeatMap(vehicle.id, { layout: cells, rows, cols });
      toast.go('Seat map saved');
      onSaved?.();
      onClose();
    } catch (e) {
      setProblem(serverSaid(e, 'The seat map could not be saved.'));
    }
    setSaving(false);
  };

  const seats = bookableCount(cells);

  return (
    <Dialog open onClose={onClose} title={`Seat map: ${vehicleName(vehicle)}`} width={560}>
      <div style={{ display: 'grid', gap: 14 }}>
        <p style={{ margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-3)' }}>
          {canEdit
            ? 'Click a cell to change it: window seat, aisle seat, then space (a walkway or a door). Every trip this vehicle runs uses this grid.'
            : 'This is the seat grid every trip of this vehicle uses. Changing it needs the right to manage the fleet (transit.fleet.manage).'}
        </p>
        {canEdit && (
          <div style={{ display: 'flex', gap: 12 }}>
            <Input label="Rows" type="number" min="1" max="40" value={rows} onChange={(e) => resize(e.target.value, cols)} style={{ width: 90 }} />
            <Input label="Columns" type="number" min="1" max="12" value={cols} onChange={(e) => resize(rows, e.target.value)} style={{ width: 90 }} />
          </div>
        )}
        <SeatGrid
          cells={cells}
          cols={cols}
          renderCell={(cell) => (
            <SeatButton
              cell={cell}
              paint={isSeatCell(cell) ? String(cell.type).toUpperCase() : 'EMPTY'}
              disabled={!canEdit}
              onClick={() => cycle(cell.seatId)}
              title={`${cell.seatId}: ${isSeatCell(cell) ? String(cell.type).toLowerCase() : 'space'}`}
            >
              {isSeatCell(cell) ? cell.seatId : ''}
            </SeatButton>
          )}
        />
        <div style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--text-2)' }}>
          {seats} seats in this grid{capacity ? `; the vehicle is listed with ${capacity}` : ''}.
        </div>
        {problem && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{problem}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose}>{canEdit ? 'Cancel' : 'Close'}</Button>
          {canEdit && <Button variant="primary" onClick={save} busy={saving}>Save seat map</Button>}
        </div>
      </div>
    </Dialog>
  );
}
