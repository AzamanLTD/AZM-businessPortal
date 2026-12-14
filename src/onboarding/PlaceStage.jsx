import { StageGate } from '@/stage';
import PlaceScene2D from './PlaceScene2D';
import PlaceScene3D from './PlaceScene3D';

/**
 * The stage for "Build your place". This whole file is loaded lazily by the
 * page, and StageGate loads the 3D engine only when 3D will actually be shown;
 * with no WebGL2, reduced motion or the Still tier the flat 2D scene is shown.
 */
export default function PlaceStage({ scene, label }) {
  const flat = <PlaceScene2D {...scene} />;
  return (
    <div style={{ width: '100%', height: '100%', minHeight: 280 }} data-testid="place-stage">
      <StageGate flat={flat} flatLabel={label} cameraMode="walk">
        <PlaceScene3D vertical={scene.vertical} colour={scene.colour} saved={scene.saved} itemCount={scene.itemCount} />
      </StageGate>
    </div>
  );
}
