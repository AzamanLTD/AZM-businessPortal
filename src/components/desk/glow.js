/**
 * Light that follows the mouse.
 *
 * Anything marked `data-glow` gets the pointer's position (as --gx / --gy,
 * measured from its own corner) while the pointer is over it; the stylesheet
 * draws a soft pool of the business's colour there. One listener for the
 * whole desk, at most one write per frame, and nothing at all on a touch
 * screen or for someone who asked for less motion.
 */
import { useEffect } from 'react';

const wantsIt = () => {
  try {
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

export function useGlow(ref) {
  useEffect(() => {
    const root = ref.current;
    if (!root || !wantsIt()) return undefined;
    let frame = 0;
    let lit = null;
    let point = null;

    const paint = () => {
      frame = 0;
      if (!point) return;
      const el = point.target?.closest?.('[data-glow]') || null;
      if (lit && lit !== el) lit.removeAttribute('data-glow-on');
      if (el && root.contains(el) && document.documentElement.getAttribute('data-motion') !== 'calm') {
        const box = el.getBoundingClientRect();
        el.style.setProperty('--gx', `${Math.round(point.x - box.left)}px`);
        el.style.setProperty('--gy', `${Math.round(point.y - box.top)}px`);
        el.setAttribute('data-glow-on', '');
        lit = el;
      } else {
        lit = null;
      }
    };
    const onMove = (e) => {
      point = { target: e.target, x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onLeave = () => {
      point = null;
      if (lit) lit.removeAttribute('data-glow-on');
      lit = null;
    };

    root.addEventListener('pointermove', onMove, { passive: true });
    root.addEventListener('pointerleave', onLeave);
    return () => {
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerleave', onLeave);
      if (frame) cancelAnimationFrame(frame);
      onLeave();
    };
  }, [ref]);
}
