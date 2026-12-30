import { useLayoutEffect, useRef } from 'react';

const clamp = (n) => Math.max(0, Math.min(1, n));
const blend = (a, b, amount) => a + (b - a) * amount;
function ease(amount) {
  const t = clamp(amount);
  return t * t * (3 - 2 * t);
}

function waterline(width, height, y, time, ripple, rear, full) {
  let path = 'M0 ' + height;
  for (let i = 0; i <= 56; i += 1) {
    const x = i / 56;
    const angle = x * 6.8 + (rear ? 1.6 : -0.3) + time * (rear ? -1.85 : 1.75);
    const surface = y - (rear ? 7 : 0) + (full ? 6 : 0) * Math.sin(angle)
      + ripple * (21 * Math.sin(angle) + 5 * Math.sin(2 * angle + 0.7));
    path += 'L' + (width * x).toFixed(2) + ' ' + surface.toFixed(2);
  }
  return path + 'L' + width + ' ' + height + 'Z';
}

// One continuous mark follows the waterline. The phone owns the scroll,
// so moving around the Studio page never collapses the preview.
export function useWelcomeWater({ entered, placement, tier, template }) {
  const phone = useRef(null);
  const feed = useRef(null);
  const front = useRef(null);
  const rear = useRef(null);
  const page = useRef(null);

  useLayoutEffect(() => {
    const root = phone.current;
    const scroll = feed.current;
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const target = entered ? 0 : 1;
    const initial = page.current === null;
    const start = page.current ?? 0;
    let frame;
    let width = root.clientWidth;
    let height = root.clientHeight;
    if (!entered) scroll.scrollTop = 0;

    function paint(t, navigating = false) {
      const full = tier === 'full' && !media?.matches;
      const progress = full ? blend(start, target, ease(t * (entered ? 1.14 : 1.32))) : target;
      page.current = progress;
      const y = entered ? scroll.scrollTop : 0;
      const collapse = clamp(y / 216);
      const pin = full ? ease(collapse) : Number(collapse > 0.65);
      const water = blend(262 - 304 * collapse, -53, progress);
      const crest = navigating ? Math.sin(Math.PI * t) : 0.45 * Math.sin(Math.PI * collapse);
      const ripple = full ? crest * (template === 'curtain' ? 1.3 : 1) : 0;
      const time = full && navigating ? t * (template === 'curtain' ? -1 : 1) : 0;
      front.current.setAttribute('d', waterline(width, height, water, time, ripple, false, full));
      rear.current.setAttribute('d', waterline(width, height, water, time, ripple, true, full));

      const set = (name, value) => root.style.setProperty('--bw-' + name, String(value));
      const markSize = blend(blend(78, 36, pin), 106, progress);
      const bannerX = placement === 'left' ? 25 : width / 2 - 39;
      const pillX = Math.max(60, width / 2 - 105.5) + 7.5;
      const markX = blend(blend(bannerX, pillX, pin), width / 2 - 53, progress);
      const drop = full && navigating && entered ? 60 * Math.sin(Math.PI * clamp(t * 1.3)) : 0;
      const markY = blend(blend(73, 24, pin), width < 386 ? 83 : 117, progress) + drop;
      const alpha = initial && navigating ? ease((t - 0.32) / 0.39) : 1;
      const size = markSize / 106 * (full ? 0.86 + 0.14 * alpha : 1);
      set('mark', 'translate3d(' + markX + 'px,' + markY + 'px,0) scale(' + size + ')');
      set('alpha', alpha);
      set('art', (full ? -y * 0.26 : 0) + 'px');
      set('mast', (full ? -y * 0.6 : 0) + 'px');
      set('mast-opacity', (1 - ease(collapse * 1.6)) * (1 - ease(progress * 2.1)));
      set('bar', ease((collapse - 0.58) / 0.28));
      set('pill', ease((collapse - 0.56) / 0.39));
      set('inset', Math.round(84 * ease((collapse - 0.52) / 0.35)) + 'px');
      set('feed', full ? 1 - ease(progress * 2.5) : t);
      set('brand', full ? ease((t - 0.47) / 0.32) : t);
      set('options', full ? ease((t - 0.63) / 0.37) : t);
      root.dataset.compact = String(entered && collapse > 0.65);
    }

    function finish() {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      paint(1);
    }
    function resize() {
      if (root.clientWidth === width && root.clientHeight === height) return;
      width = root.clientWidth;
      height = root.clientHeight;
      finish();
    }
    const ms = media?.matches || tier === 'still' || !width ? 0 : tier === 'lite' ? 220 : entered ? 740 : 920;
    if (ms && start !== target) {
      const began = performance.now();
      function tick(now) {
        const t = clamp((now - began) / ms);
        paint(t, t < 1);
        if (t < 1) frame = window.requestAnimationFrame(tick);
      }
      tick(began);
    } else finish();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    observer?.observe(root);
    media?.addEventListener?.('change', finish);
    scroll.addEventListener('scroll', finish, { passive: true });
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      media?.removeEventListener?.('change', finish);
      scroll.removeEventListener('scroll', finish);
    };
  }, [entered, placement, tier, template]);
  return { phone, feed, front, rear };
}
