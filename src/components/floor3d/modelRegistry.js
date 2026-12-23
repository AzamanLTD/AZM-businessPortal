/**
 * The one place the floor asks for furniture: floorModel(kind).
 *
 * Today every kind is made in code (proceduralModels.js). When the Blender
 * models arrive (compressed GLBs, plan V.1), register them here with
 * registerFloorModel(kind, { source: 'glb', build }) and nothing else changes:
 * the scene only ever calls floorModel(kind).build(args) and gets a
 * BufferGeometry back (a GLB entry would hand back its mesh's geometry,
 * coloured by the same palette or by its own texture).
 *
 * Kinds, and the args their builders take:
 *   'table-round' { dims, palette }
 *   'table-rect'  { dims, palette }
 *   'chair'       { palette }
 *   'dressing'    { dressing, item, palette }   (may return null: bare table)
 */
import { buildChair, buildDressing, buildRectTable, buildRoundTable } from './proceduralModels';

const PROCEDURAL = {
  'table-round': { source: 'procedural', build: buildRoundTable },
  'table-rect': { source: 'procedural', build: buildRectTable },
  chair: { source: 'procedural', build: buildChair },
  dressing: { source: 'procedural', build: buildDressing },
};

export const FLOOR_MODEL_KINDS = Object.keys(PROCEDURAL);

const replaced = new Map();

/** { source, build(args) } for a kind of furniture. */
export function floorModel(kind) {
  const entry = replaced.get(kind) || PROCEDURAL[kind];
  if (!entry) throw new Error(`The floor has no model called "${kind}".`);
  return entry;
}

/** Use another model for a kind (a GLB, say). `entry.build(args)` must return a BufferGeometry. */
export function registerFloorModel(kind, entry) {
  if (!PROCEDURAL[kind]) throw new Error(`The floor has no model called "${kind}".`);
  if (!entry || typeof entry.build !== 'function') throw new Error('A floor model needs a build(args) function.');
  replaced.set(kind, { source: 'glb', ...entry });
}

/** Back to the models made in code. */
export function resetFloorModels() {
  replaced.clear();
}
