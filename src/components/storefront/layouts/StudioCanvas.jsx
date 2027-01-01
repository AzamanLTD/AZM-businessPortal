import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/instrument';
import { studioDraft } from '@/lib/studioDraft';

const entry = '/studio-flutter/index.html';
const tall = { minWidth: 48, minHeight: 48, height: 'auto' };
const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 };

// The regular app also has the Flutter bootstrap and can be built at this
// base path. Check the dedicated preview entry before starting any app code.
function isPreviewEntry(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const markers = page.head.querySelectorAll('meta[name="azaman-studio-canvas"]');
  return markers.length === 1 && markers[0].content === '1' &&
    page.head.querySelector('base[href]')?.getAttribute('href') === '/studio-flutter/' &&
    page.querySelector('script[src="flutter_bootstrap.js"]') !== null;
}

function LocalCanvas({ draft, children, setMode }) {
  const frame = useRef(null);
  const revision = useRef(0);
  const [session, setSession] = useState('');
  const [ready, setReady] = useState(null);
  const [sent, setSent] = useState(0);
  const previous = useRef(null);
  const [painted, setPainted] = useState(0);
  const [zoom, setZoom] = useState(100);
  const viewport = useRef(null);
  const focus = useRef(null);

  // Record the centre in logical phone pixels before the browser clamps the
  // scroll offsets. A phone narrower than its container is already centred.
  function magnify(next) {
    const box = viewport.current;
    if (!box || next === zoom) return;
    const scale = zoom / 100;
    focus.current = {
      x: box.clientWidth >= 390 * scale ? 195 : (box.scrollLeft + box.clientWidth / 2) / scale,
      y: (box.scrollTop + box.clientHeight / 2) / scale,
    };
    setZoom(next);
  }

  useLayoutEffect(() => {
    const box = viewport.current;
    const point = focus.current;
    if (!box || !point) return;
    focus.current = null;
    const scale = zoom / 100;
    box.scrollLeft = Math.max(0, Math.min(390 * scale - box.clientWidth, point.x * scale - box.clientWidth / 2));
    box.scrollTop = Math.max(0, Math.min(800 * scale - box.clientHeight, point.y * scale - box.clientHeight / 2));
  }, [zoom]);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => setMode('failed'), 20000);
    async function prepare() {
      // Vite returns the portal's own index for a missing page. Never nest it.
      const response = await fetch(entry, {
        cache: 'no-store', redirect: 'error', signal: controller.signal,
      });
      const html = await response.text();
      if (!response.ok || !isPreviewEntry(html)) {
        throw new Error('Missing Flutter build');
      }
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      if (!controller.signal.aborted) {
        setSession(Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''));
      }
    }
    prepare().catch(() => { if (!controller.signal.aborted) setMode('failed'); });
    function receive(event) {
      if (event.origin !== window.location.origin || !frame.current ||
          event.source !== frame.current.contentWindow || typeof event.data !== 'string' ||
          event.data.length > 256) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message?.canvas !== 'azaman-studio-preview-v1' ||
          !message.session || message.session !== frame.current.dataset.session) return;
      if (message.type === 'azaman.studio.ready') {
        // A reload has lost its earlier draft. Negotiate again even if the
        // session and product list are unchanged.
        setReady({ branchLabel: message.branchLabel === true });
        clearTimeout(timeout);
      } else if (message.type === 'azaman.studio.painted' &&
          revision.current > 0 && message.revision === revision.current) {
        setPainted(message.revision);
      } else if (message.type === 'azaman.studio.rejected' &&
          (message.revision == null || message.revision === revision.current)) {
        setMode('failed');
      }
    }
    window.addEventListener('message', receive);
    return () => {
      controller.abort();
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
    };
  }, [setMode]);

  useLayoutEffect(() => {
    if (!ready) return;
    try {
      const data = studioDraft(draft);
      if (data.branchLabel !== undefined && !ready.branchLabel) throw new Error('Branch header unavailable');
      // Avoid repainting unchanged public data on an unrelated editor update.
      const fingerprint = JSON.stringify(data);
      if (previous.current?.ready === ready && previous.current.fingerprint === fingerprint) return;
      const message = JSON.stringify({
        ...data, type: 'azaman.studio.render',
        session, revision: ++revision.current,
      });
      if (message.length > 2000000) throw new Error('Large draft');
      frame.current.contentWindow.postMessage(message, window.location.origin);
      previous.current = { ready, fingerprint };
      setSent(revision.current);
    } catch {
      setMode('failed');
    }
  }, [session, ready, setMode, draft]);

  useEffect(() => {
    if (!sent || sent === painted) return;
    const timeout = setTimeout(() => {
      if (sent === revision.current) setMode('failed');
    }, 5000);
    return () => clearTimeout(timeout);
  }, [sent, painted, setMode]);

  const scale = zoom / 100;
  const visible = painted > 0 && painted === sent;
  return <>
    {!visible && <p role="status">{painted ? 'Updating the app preview…' : 'Opening the app preview…'}</p>}
    {!visible && children}
    {painted > 0 && <div style={row}>
      <Button type="button" style={tall} aria-label="Zoom out" disabled={!visible || zoom <= 50} onClick={() => magnify(zoom - 25)}>−</Button>
      <Button type="button" style={tall} aria-label="Reset zoom" disabled={!visible} onClick={() => magnify(100)}>{zoom}%</Button>
      <Button type="button" style={tall} aria-label="Zoom in" disabled={!visible || zoom >= 200} onClick={() => magnify(zoom + 25)}>+</Button>
      <span className="i-small">390 px · Preview only</span>
    </div>}
    {session && <div ref={viewport} role="region" aria-label="Storefront preview window" tabIndex={visible ? 0 : -1} aria-busy={!visible} style={{ overflow: 'auto', maxHeight: visible ? '70vh' : 0, visibility: visible ? 'visible' : 'hidden' }}>
      <div style={{ width: 390 * scale, height: 800 * scale, overflow: 'hidden', margin: 'auto' }}>
        <iframe ref={frame} title="Flutter storefront preview" data-session={session}
          referrerPolicy="no-referrer" src={entry + '#' + session}
          style={{ border: 0, width: 390, height: 800, transform: 'scale(' + scale + ')', transformOrigin: 'top left' }} />
      </div>
    </div>}
  </>;
}

export default function StudioCanvas({ draft, children }) {
  const [mode, setMode] = useState('editor');
  const active = mode === 'app';
  return <>
    <div style={row}>
      <Button type="button" style={tall} aria-pressed={active} onClick={() => setMode(active ? 'editor' : 'app')}>
        {active ? 'Use editor preview' : mode === 'failed' ? 'Retry app preview' : 'Try app preview'}
      </Button>
    </div>
    {mode === 'failed' && <p role="status">App preview unavailable. Showing the editor preview.</p>}
    {active ? <LocalCanvas draft={draft} setMode={setMode}>{children}</LocalCanvas> : children}
  </>;
}
