# src/stage: the shared 3D engine and live-state visuals

Foundations for the portal twins (plan parts V.1, V.2, W.2, W.3). The restaurant floor (`src/components/floor3d/`) is the first twin built on it and the template for the rest.

- `AzStage.jsx`: one react-three-fiber canvas for every twin. Draws on demand, pauses with the tab, AgX tone mapping, SMAA, no bloom, studio light built in code (no downloads), quality drops on slow machines. Load it only through `StageGate.jsx` (React.lazy).
- `AzCamera.jsx` + `cameraModes.js`: Plan (top-down orthographic) and Walk (perspective), 400 ms tween. Pass `fit={{ width, depth }}` (metres) to AzStage to frame a room: Plan zooms to show all of it, Walk steps back, and the light's shadow box covers it.
- `StageGate.jsx` / `Flat2D.jsx`: shows the flat 2D twin when WebGL2 is missing, motion is reduced or the tier is still.
- `useAzTier.js` / `tier.js`: full | lite | still. Override in localStorage `azaman_visual_tier_override`; an override can never lift a device with no WebGL2 or with reduced motion.
- `azLight.js`: `lightForTime(utcDate)`, the key light following the Accra clock (east morning, overhead noon, warm from 16:30, cool night).
- `gridMath.js` / `usePickDrag.js`: pick, drag, 10 cm grid, 15 degree turns.
- `states/`: `twinState(serverState, pending)` and `TwinStateFrame` (dashed outline + "updating…", spring on confirm, shake on reject).
- `twinBlocker.js` / `useTwinGate.js`: the one rule for whether a twin may show in 3D: its build switch, reduced motion, WebGL2, the Still quality, and a weak device (2 cores or fewer, 2 GB or less) unless the person chose a quality. A blocker only ever sends the person to the flat plan.
- `TwinList.jsx`: the keyboard and screen-reader list every twin shows under its picture (each thing is a button, unknown is said as unknown). `TwinBoundary.jsx` (inside StageGate): a chunk that will not download or a WebGL context that will not start says so, with a retry, instead of leaving a blank panel.
- `savedView.js` / `TwinViewToggle.jsx`: the per-person, per-twin saved 2D or 3D choice (`azaman.<twin>-view.<userId>`) and its 2D/3D control (3D disabled with the blocker's reason). Ride and Fuel use them; the older twins keep their own copies.
- Ride twin (`src/components/ride3d/`, switch `VITE_RIDE_3D`, default off): the Route board on the Trips page. A flat board of lines (start to end) with a chip per vehicle, and the same in 3D (Plan camera only). It reads the trip list the page already has; the server sends no vehicle position, so a vehicle on the road is a dashed outline with a dash and a trip in a status the page does not know is not drawn as scheduled. 3D chunks: `RideTwin` 2.2 kB and `RideTwinScene` 2.9 kB (the shared `events` and `AzStage` chunks are the same ones the other twins load).
- Fuel twin (`src/components/fuel3d/`, switch `VITE_FUEL_3D`, default off): the Forecourt card on a fuel station's Home. The backend serves no pump, tank or forecourt read yet, so `useForecourtFeed` answers `not-served` and the card says pumps and tanks are not reported, drawing nothing. The model, flat board and 3D scene are written against the shapes in the Fuel design note and are exercised by tests and `e2e/fuel-harness.jsx`; wiring the real reads is one function (`fuelFeed.js`). A pump with no known state is a dashed outline (never idle), a tank with no reading is an outline and a dash (never empty), days left only when the server sends them. 3D chunks: `FuelTwin` 2.8 kB, `FuelTwinScene` 3.9 kB. Plan camera for the forecourt, Walk for the tanks.
- Twin rules (guarded by `twinAccess.test.jsx`): no money drawn or animated, no model/texture/environment download, no three.js import outside the lazy scene files.
- Ambient occlusion is not in the post pass yet: the SSAO/N8AO passes are not stable with fiber 8. Twins will carry baked AO in their GLBs.

Rive: `src/components/rive/AzRive.jsx` (lazy via `AzRiveLazy.jsx`) and `SealBadge.jsx`.

## Origins

- `public/assets/rive/az_seal.riv`: made for Azaman in the Rive editor (artboard `az_seal`, state machine `State Machine 1`, view model `SealVM`: `state` enum waiting|confirmed|failed, `accent` colour, `amountText` string, `reducedMotion` boolean). Our own work.
- Dependencies, all MIT: `@rive-app/react-canvas` 4.43.0, `@react-three/postprocessing` 2.19.1 (the v2 line for fiber 8), `@hugeicons/react` 1.1.11, `@hugeicons/core-free-icons` 4.5.0 (every icon in the portal now goes through `src/components/icons`: `AzIcon` plus the Lucide-named set; Lucide is removed).
- No outside code was copied.

## Measured 15 Dec 2026 (vite build, then the built-in browser)

- Main bundle `index-*.js`: 913.5 kB (284.7 kB gzip). It contains no three.js (no `WebGLRenderer`) and index.html preloads nothing of the 3D.
- 3D, loaded only when a twin is shown in 3D: `events-*.js` (three + fiber) 822.5 kB (220.9 kB gzip), `AzStage-*.js` 223.3 kB (98.8 kB gzip), then one scene chunk: FloorTwinScene 10.6 kB, StayTwinScene 8.7 kB, ShelfTwinScene 3.0 kB. About 1.06 MB (320 kB gzip) the first time, none of it for a person on 2D.
- Frame time, Floor twin, Full tier, 8 tables, Plan/Walk/turn tweens, 88 frames: median 17.7 ms, p95 18.2 ms, max 35.6 ms (display-limited at about 56 fps). Limits: this browser used an Intel UHD GPU through ANGLE, not software GL, so it says nothing about weak machines (those go to the flat plan by rule); the loop draws only on demand, so idle cost is zero frames; one run, one machine.
