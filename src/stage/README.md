# src/stage: the shared 3D engine and live-state visuals

Foundations for the portal twins (plan parts V.1, V.2, W.2, W.3). The restaurant floor (`src/components/floor3d/`) is the first twin built on it and the template for the rest.

- `AzStage.jsx`: one react-three-fiber canvas for every twin. Draws on demand, pauses with the tab, AgX tone mapping, SMAA, no bloom, studio light built in code (no downloads), quality drops on slow machines. Load it only through `StageGate.jsx` (React.lazy).
- `AzCamera.jsx` + `cameraModes.js`: Plan (top-down orthographic) and Walk (perspective), 400 ms tween. Pass `fit={{ width, depth }}` (metres) to AzStage to frame a room: Plan zooms to show all of it, Walk steps back, and the light's shadow box covers it.
- `StageGate.jsx` / `Flat2D.jsx`: shows the flat 2D twin when WebGL2 is missing, motion is reduced or the tier is still.
- `useAzTier.js` / `tier.js`: full | lite | still. Override in localStorage `azaman_visual_tier_override`; an override can never lift a device with no WebGL2 or with reduced motion.
- `azLight.js`: `lightForTime(utcDate)`, the key light following the Accra clock (east morning, overhead noon, warm from 16:30, cool night).
- `gridMath.js` / `usePickDrag.js`: pick, drag, 10 cm grid, 15 degree turns.
- `states/`: `twinState(serverState, pending)` and `TwinStateFrame` (dashed outline + "updating…", spring on confirm, shake on reject).
- Ambient occlusion is not in the post pass yet: the SSAO/N8AO passes are not stable with fiber 8. Twins will carry baked AO in their GLBs.

Rive: `src/components/rive/AzRive.jsx` (lazy via `AzRiveLazy.jsx`) and `SealBadge.jsx`.

## Origins

- `public/assets/rive/az_seal.riv`: made for Azaman in the Rive editor (artboard `az_seal`, state machine `State Machine 1`, view model `SealVM`: `state` enum waiting|confirmed|failed, `accent` colour, `amountText` string, `reducedMotion` boolean). Our own work.
- Dependencies, all MIT: `@rive-app/react-canvas` 4.43.0, `@react-three/postprocessing` 2.19.1 (the v2 line for fiber 8), `@hugeicons/react` 1.1.11, `@hugeicons/core-free-icons` 4.5.0 (every icon in the portal now goes through `src/components/icons`: `AzIcon` plus the Lucide-named set; Lucide is removed).
- No outside code was copied.
