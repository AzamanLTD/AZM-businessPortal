import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveColor } from './floorPalette';

// A stand-in canvas that composites like a real one: a translucent fill lands over what is already there.
function fakeCanvas() {
  let pixel = [0, 0, 0];
  let style = [0, 0, 0, 1];
  return {
    getContext: () => ({
      set fillStyle(v) {
        const m = /rgba?\(([^)]+)\)/.exec(v);
        const n = m[1].split(',').map((x) => parseFloat(x));
        style = [n[0], n[1], n[2], n[3] ?? 1];
      },
      fillRect: () => { pixel = pixel.map((c, i) => Math.round(c * (1 - style[3]) + style[i] * style[3])); },
      getImageData: () => ({ data: [...pixel, 255] }),
    }),
  };
}

describe('resolveColor', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lays a translucent token over the portal ground instead of reading it as solid white', () => {
    const real = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => (tag === 'canvas' ? fakeCanvas() : real(tag)));
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => ({
      color: el.style.color === 'var(--line-firm)' ? 'rgba(255, 255, 255, 0.16)' : 'rgb(36, 35, 33)',
    }));
    expect(resolveColor('var(--line-firm)', '#000')).toBe('rgb(71, 70, 69)');
    expect(resolveColor('var(--surface-sunk)', '#000')).toBe('rgb(36, 35, 33)');
  });

  it('falls back where no browser can resolve it', () => {
    expect(resolveColor('var(--line-firm)', '#123456')).toBe('#123456');
  });
});
