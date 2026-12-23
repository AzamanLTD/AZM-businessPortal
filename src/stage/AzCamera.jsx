import { useEffect, useRef } from 'react';
import { OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { CAMERA_TWEEN_MS, cameraPoseAt, fitModes } from './cameraModes';

/**
 * Two cameras: 'plan' (top-down, orthographic) and 'walk' (perspective).
 * Switching tweens the pose over 400 ms (instant when `instant` is set,
 * e.g. reduced motion). `fit` ({ width, depth } in metres) frames a room. Both cameras exist; only one is made active.
 */
export default function AzCamera({ mode = 'walk', instant = false, fit }) {
  const walkRef = useRef();
  const planRef = useRef();
  const set = useThree((s) => s.set);
  const invalidate = useThree((s) => s.invalidate);
  const tween = useRef({ from: mode, to: mode, start: 0, running: false });
  const prevMode = useRef(mode);

  useEffect(() => {
    if (prevMode.current === mode) return;
    tween.current = { from: prevMode.current, to: mode, start: performance.now(), running: true };
    prevMode.current = mode;
    invalidate();
  }, [mode, invalidate]);

  useEffect(() => { invalidate(); }, [fit?.width, fit?.depth, invalidate]);

  useEffect(() => {
    const cam = mode === 'plan' ? planRef.current : walkRef.current;
    if (cam) set({ camera: cam });
  }, [mode, set]);

  useFrame((state) => {
    const tw = tween.current;
    const modes = fitModes(fit, state.size);
    const settled = modes[mode];
    const walk = walkRef.current;
    const plan = planRef.current;
    if (!walk || !plan) return;
    let pose;
    let live = mode === 'plan' ? plan : walk;
    if (tw.running) {
      pose = cameraPoseAt(tw.from, tw.to, performance.now() - tw.start, instant ? 0 : CAMERA_TWEEN_MS, modes);
      live = pose.ortho ? plan : walk;
      if (pose.done) tw.running = false;
      else invalidate();
    } else {
      pose = { position: settled.position, target: settled.target, zoom: settled.zoom };
    }
    if (state.camera !== live) set({ camera: live });
    live.position.set(...pose.position);
    live.lookAt(...pose.target);
    if (live === plan) {
      live.zoom = pose.zoom;
      live.updateProjectionMatrix();
    }
  });

  return (
    <>
      <PerspectiveCamera ref={walkRef} fov={40} near={0.1} far={200} position={fitModes(fit).walk.position} />
      <OrthographicCamera ref={planRef} near={0.1} far={200} zoom={fitModes(fit).plan.zoom} position={fitModes(fit).plan.position} />
    </>
  );
}
