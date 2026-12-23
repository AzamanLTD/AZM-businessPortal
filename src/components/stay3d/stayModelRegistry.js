/**
 * The one place the building asks for its objects: stayModel(kind).
 *
 * Today every kind is made in code (stayProceduralModels.js). When the Blender
 * models arrive (compressed GLBs, plan V.1), register them with
 * registerStayModel(kind, { build }) and nothing else changes: the scene only
 * ever calls stayModel(kind).build({ palette }) and gets a BufferGeometry back
 * (a GLB entry would hand back its mesh's geometry, coloured by the same
 * palette or by its own texture).
 *
 * Kinds: 'room-shell' (floor tile and two low walls), 'bed-made', 'bed-unmade',
 * 'suitcase', 'welcome-card', 'cart' and 'toolbox'. Every one is built to
 * stand inside a ROOM_W by ROOM_D room, on y = 0 at the middle of it.
 */
import {
  buildBedMade, buildBedUnmade, buildCart, buildRoomShell, buildSuitcase, buildToolbox, buildWelcomeCard,
} from './stayProceduralModels';

const PROCEDURAL = {
  'room-shell': { source: 'procedural', build: buildRoomShell },
  'bed-made': { source: 'procedural', build: buildBedMade },
  'bed-unmade': { source: 'procedural', build: buildBedUnmade },
  suitcase: { source: 'procedural', build: buildSuitcase },
  'welcome-card': { source: 'procedural', build: buildWelcomeCard },
  cart: { source: 'procedural', build: buildCart },
  toolbox: { source: 'procedural', build: buildToolbox },
};

export const STAY_MODEL_KINDS = Object.keys(PROCEDURAL);

const replaced = new Map();

/** { source, build(args) } for a kind of object. */
export function stayModel(kind) {
  const entry = replaced.get(kind) || PROCEDURAL[kind];
  if (!entry) throw new Error(`The building has no model called "${kind}".`);
  return entry;
}

/** Use another model for a kind (a GLB, say). `entry.build(args)` must return a BufferGeometry. */
export function registerStayModel(kind, entry) {
  if (!PROCEDURAL[kind]) throw new Error(`The building has no model called "${kind}".`);
  if (!entry || typeof entry.build !== 'function') throw new Error('A building model needs a build(args) function.');
  replaced.set(kind, { source: 'glb', ...entry });
}

/** Back to the models made in code. */
export function resetStayModels() {
  replaced.clear();
}
