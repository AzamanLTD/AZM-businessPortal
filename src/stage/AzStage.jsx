import { Suspense, useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Lightformer, PerformanceMonitor } from '@react-three/drei';
import { EffectComposer, SMAA } from '@react-three/postprocessing';
import { AgXToneMapping } from 'three';
import AzCamera from './AzCamera';
import { lightForTime } from './azLight';

/**
 * AzStage: the one 3D engine for every twin. Load it lazily (see index.js).
 *
 *  - frameloop 'demand': draws only when something changes; paused while the tab is hidden
 *  - studio light built in code (Lightformers), no HDR download
 *  - AgX tone mapping, SMAA anti-aliasing. No bloom: no glow.
 *  - PerformanceMonitor drops the pixel ratio and turns the post pass off on slow machines
 *  - one key light that follows the Accra sun (lightForTime)
 *
 * Ambient occlusion: left out for now. The postprocessing package's AO passes
 * (SSAO/N8AO) are not stable enough with fiber 8 to ship as a default; twins
 * bake AO into their GLBs (W.2) instead.
 *
 * Props: cameraMode 'plan'|'walk', tier 'full'|'lite', now (Date, defaults to the clock),
 * children (the twin's scene).
 */
export default function AzStage({ cameraMode = 'walk', tier = 'full', now, children, className, style }) {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden);
  const [dprCap, setDprCap] = useState(tier === 'full' ? 2 : 1);
  const [post, setPost] = useState(tier === 'full');
  const [clock, setClock] = useState(() => now || new Date());

  useEffect(() => {
    const onVis = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // The sun moves slowly: refresh once a minute unless a fixed time was given.
  useEffect(() => {
    if (now) { setClock(now); return undefined; }
    const id = setInterval(() => setClock(new Date()), 60000);
    return () => clearInterval(id);
  }, [now]);

  const sun = lightForTime(clock);
  const dpr = tier === 'full' ? [1, dprCap] : [1, 1];

  return (
    <div className={className} style={{ width: '100%', height: '100%', ...style }}>
      <Canvas
        frameloop={visible ? 'demand' : 'never'}
        dpr={dpr}
        shadows={tier === 'full'}
        gl={{ antialias: false, powerPreference: 'high-performance', toneMapping: AgXToneMapping }}
      >
        <PerformanceMonitor
          onDecline={() => { setDprCap(1); setPost(false); }}
          onIncline={() => { if (tier === 'full') setDprCap(2); }}
        />
        <AzCamera mode={cameraMode} />
        <hemisphereLight args={['#ffffff', '#c9c4bb', 0.35]} />
        <directionalLight
          position={sun.direction.map((v) => v * 12)}
          color={sun.color}
          intensity={sun.intensity * 1.6}
          castShadow={tier === 'full'}
          shadow-mapSize={[1024, 1024]}
        />
        <Suspense fallback={null}>
          {/* Studio light drawn in code: a big soft top panel and two side strips. Nothing is downloaded. */}
          <Environment resolution={64} frames={1}>
            <Lightformer form="rect" intensity={2} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[10, 10, 1]} />
            <Lightformer form="rect" intensity={0.8} position={[-6, 2, 2]} rotation-y={Math.PI / 2} scale={[6, 3, 1]} />
            <Lightformer form="rect" intensity={0.8} position={[6, 2, -2]} rotation-y={-Math.PI / 2} scale={[6, 3, 1]} />
          </Environment>
          {children}
        </Suspense>
        {post && (
          <EffectComposer multisampling={0}>
            <SMAA />
          </EffectComposer>
        )}
      </Canvas>
    </div>
  );
}
