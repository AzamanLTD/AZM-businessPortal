// Light, import-safe entry: pure helpers and the lazy gate. The 3D engine itself
// (AzStage) is only reached through StageGate's dynamic import.
export { default as StageGate } from './StageGate';
export { default as Flat2D } from './Flat2D';
export { useAzTier } from './useAzTier';
export { useWebGL2, detectWebGL2 } from './useWebGL2';
export { lightForTime } from './azLight';
export { snapToGrid, snapPoint, snapRotation, dragTo, GRID_STEP_M, ROTATION_STEP_DEG } from './gridMath';
export { CAMERA_TWEEN_MS, CAMERA_MODES, cameraPoseAt } from './cameraModes';
export { twinState, TWIN_STATE_LABEL } from './states/twinState';
export { default as TwinStateFrame } from './states/TwinStateFrame';
export { default as TwinList } from './TwinList';
export { default as TwinBoundary } from './TwinBoundary';
export { useTwinGate } from './useTwinGate';
export { twinBlocker, TWIN_BLOCKER_TEXT, isWeakDevice } from './twinBlocker';
export { default as TwinViewToggle } from './TwinViewToggle';
export { readView, saveView } from './savedView';
