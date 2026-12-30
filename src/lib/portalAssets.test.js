import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const read = (path) => readFileSync(path, 'utf8');
const config = JSON.parse(read('vercel.json'));
const matches = (source, path) => new RegExp('^' + source + '$').test(path);
const servesApp = (path) => config.rewrites.some(({ source, destination }) =>
  destination === '/index.html' && matches(source, path));
const headers = (path) => config.headers.flatMap((rule) =>
  matches(rule.source, path) ? rule.headers : []);

describe('Business portal hosting', () => {
  it('revalidates the shell on direct visits and nested links', () => {
    expect(config.outputDirectory).toBe('dist');
    for (const path of ['/', '/login', '/reset-password', '/payments/order/23', '/orders/42', '/storefront/experience']) {
      expect(servesApp(path), path).toBe(true);
      expect(headers(path)).toContainEqual({ key: 'Cache-Control', value: 'no-cache' });
    }
    expect(headers('/index.html')).toContainEqual({ key: 'Cache-Control', value: 'no-cache' });
  });

  it('keeps missing assets and server endpoints out of the shell fallback', () => {
    for (const path of ['/assets/old.js', '/assets/old.css', '/assets/chunk', '/manifest.json',
      '/theme-first.js', '/load-recovery.js', '/icon-192.png', '/api/health', '/.well-known/other']) {
      expect(servesApp(path), path).toBe(false);
    }
  });

  it('publishes a plain-text security contact', () => {
    const path = '/.well-known/security.txt';
    expect(servesApp(path)).toBe(false);
    expect(headers(path)).toContainEqual({ key: 'Content-Type', value: 'text/plain; charset=utf-8' });
    expect(read('public' + path).replaceAll('\r\n', '\n')).toBe(
      'Contact: mailto:pyprophunt@gmail.com\nExpires: 2027-11-30T00:00:00Z\n',
    );
  });
});

describe('bundle recovery', () => {
  it('offers one explicit reload for the entry module or a lazy page, leaving ordinary errors alone', () => {
    const { window } = new JSDOM(read('index.html'));
    const { document, HTMLScriptElement, Event } = window;
    const dialog = document.querySelector('#load-error');
    dialog.showModal = vi.fn(() => { dialog.open = true; });
    const reload = vi.fn();
    const loader = document.querySelector('script[src="/load-recovery.js"]');
    runInNewContext(read('public' + loader.src), {
      window: { addEventListener: window.addEventListener.bind(window), location: { reload } },
      document, HTMLScriptElement,
    });

    window.dispatchEvent(new Event('error'));
    loader.dispatchEvent(new Event('error'));
    expect(dialog.showModal).not.toHaveBeenCalled();
    document.querySelector('script[type="module"]').dispatchEvent(new Event('error'));
    expect(dialog.open).toBe(true);
    window.dispatchEvent(new Event('vite:preloadError'));
    expect(dialog.showModal).toHaveBeenCalledTimes(1);
    dialog.open = false;
    window.dispatchEvent(new Event('vite:preloadError'));
    expect(dialog.open).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    document.querySelector('#reload-page').click();
    expect(reload).toHaveBeenCalledTimes(1);
    window.close();
  });
});
