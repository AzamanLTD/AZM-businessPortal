import { stableJson } from '@/lib/storefrontVersions';

// A missing version is unsafe. Only the explicit absence of a seat map is a
// version a manager may use to start a new one.
export function gridVersion(map, vehicleId) {
  if (typeof vehicleId !== 'string' || !vehicleId.trim()) return undefined;
  if (map === null) return null;
  if (!map || (map.vehicleId !== undefined && map.vehicleId !== vehicleId)
    || !Array.isArray(map.layout) || !map.layout.length
    || !Number.isInteger(map.rows) || map.rows < 1 || !Number.isInteger(map.cols) || map.cols < 1) return undefined;
  const stamp = map.updatedAt;
  if (typeof stamp !== 'string' || !Number.isFinite(Date.parse(stamp)) || new Date(stamp).toISOString() !== stamp) return undefined;
  return stamp;
}

export function confirmedGrid(answer, vehicleId, sent) {
  const map = answer?.seatMap;
  const version = gridVersion(map, vehicleId);
  if (answer?.success !== true || !version || map.vehicleId !== vehicleId || (sent.expectedUpdatedAt && version <= sent.expectedUpdatedAt)
    || map.rows !== sent.rows || map.cols !== sent.cols || stableJson(map.layout) !== stableJson(sent.layout)) {
    throw Object.assign(new Error('The saved seat grid could not be confirmed. Check the latest grid before trying again.'), { code: 'SEAT_MAP_UNCONFIRMED' });
  }
  return map;
}

export const GRID_CHANGED = 'The seat grid changed elsewhere. Your edits are still shown and have not replaced the newer grid.';
export const GRID_UNKNOWN = 'The seat grid version could not be verified. Load the latest grid before editing.';

export function gridSaveWarning(error) {
  if (error?.code === 'SEAT_MAP_CHANGED') return GRID_CHANGED;
  if (error?.code === 'SEAT_MAP_UNCONFIRMED') return error.message;
  return '';
}
