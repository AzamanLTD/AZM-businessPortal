import { useEffect, useState } from 'react';
import { Alignment, Fit, Layout, useRive, useViewModel, useViewModelInstance } from '@rive-app/react-canvas';
import { useAzTier } from '../../stage/useAzTier';
import { applyViewModelProps } from './riveProps';

/**
 * Plays a .riv file by URL and binds its view model from props.
 * Heavy: import it only through AzRiveLazy (React.lazy) so the Rive runtime stays out of the main bundle.
 *
 * Props:
 *   src, artboard, stateMachine, viewModel   which file, artboard, state machine and view model
 *   strings, colors, booleans, enums, numbers   property name -> value, applied to the view model instance
 *   reducedMotion                            the file's own `reducedMotion` boolean is set to true when the
 *                                            person prefers reduced motion (or the tier is 'still'); add it to booleans yourself
 *                                            only if your file names it differently
 *   fallback                                 static element shown if the file fails to load
 *   onFail                                   called once on load failure
 *
 * Never autoplays on the 'still' tier or under reduced motion preference of the browser.
 */
export default function AzRive({
  src, artboard, stateMachine, viewModel, strings, colors, booleans, enums, numbers,
  fallback = null, onFail, className, style, label,
}) {
  const [tier] = useAzTier();
  const still = tier === 'still';
  const prefersReduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const reduced = still || prefersReduced;
  const [failed, setFailed] = useState(false);

  const { rive, RiveComponent } = useRive({
    src,
    artboard,
    stateMachines: stateMachine,
    autoplay: !still,
    autoBind: false,
    layout: new Layout({ fit: Fit.Contain, alignment: Alignment.Center }),
    onLoadError: () => { setFailed(true); onFail?.(); },
  });

  const vm = useViewModel(rive, viewModel ? { name: viewModel } : { useDefault: true });
  const vmi = useViewModelInstance(vm, { useDefault: true, rive });

  const boolKey = JSON.stringify(booleans || {});
  const strKey = JSON.stringify(strings || {});
  const colKey = JSON.stringify(colors || {});
  const enumKey = JSON.stringify(enums || {});
  const numKey = JSON.stringify(numbers || {});

  useEffect(() => {
    if (!vmi) return;
    applyViewModelProps(vmi, {
      strings, colors, enums, numbers,
      booleans: { reducedMotion: reduced, ...(booleans || {}) },
    });
    // The file draws its first frame even when paused.
    if (still && rive) rive.pause?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vmi, reduced, still, boolKey, strKey, colKey, enumKey, numKey]);

  if (!src || failed) return fallback;
  return (
    <div className={className} style={style} role={label ? 'img' : undefined} aria-label={label}>
      <RiveComponent style={{ width: '100%', height: '100%' }} />
    </div>
  );
}
