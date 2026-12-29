import { useEffect, useRef, useState } from 'react';
import { usePaneActive } from '@/lib/paneActive';
import { Button } from '@/components/instrument';

/** Reads a QR with the camera where the browser has BarcodeDetector. */
export default function CameraScan({ onRead, onClose }) {
  const active = usePaneActive();
  const videoRef = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [problem, setProblem] = useState(null);
  useEffect(() => {
    if (!active || document.hidden) {
      close.current();
      return;
    }
    const leave = () => { if (document.hidden) close.current(); };
    document.addEventListener('visibilitychange', leave);
    let stream;
    let timer;
    let stopped = false;
    (async () => {
      try {
        const Detector = window.BarcodeDetector;
        if (!Detector || !navigator.mediaDevices?.getUserMedia) { setProblem('This browser cannot read QR codes with the camera. Type the code, or use a scanner.'); return; }
        const detector = new Detector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const look = async () => {
          if (stopped) return;
          try {
            const found = await detector.detect(videoRef.current);
            if (stopped) return;
            const text = found?.[0]?.rawValue;
            if (text) { onRead(text); return; }
          } catch { /* keep looking */ }
          if (!stopped) timer = setTimeout(look, 250);
        };
        look();
      } catch {
        stream?.getTracks().forEach(track => track.stop());
        if (!stopped) setProblem('The camera could not be opened. Type the code instead.');
      }
    })();
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', leave);
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [active, onRead]);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {problem
        ? <p className="i-text" role="status" style={{ margin: 0 }}>{problem}</p>
        : <video ref={videoRef} muted playsInline aria-label="Camera view for the customer's QR" style={{ width: '100%', borderRadius: 12, background: 'var(--sunken, var(--surface))' }} />}
      <div><Button type="button" size="sm" style={{ minHeight: 48 }} variant="ghost" onClick={onClose}>Close the camera</Button></div>
    </div>
  );
}
