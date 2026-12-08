/**
 * Reads a product's barcode with the camera, where the browser has
 * BarcodeDetector (Chrome and Edge on Android, ChromeOS and Windows; Safari
 * and Firefox do not). Where it has not, it says so, and the cashier types the
 * code or uses a USB scanner.
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/instrument';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];

export default function TillCameraScan({ onRead, onClose }) {
  const videoRef = useRef(null);
  const [problem, setProblem] = useState(null);
  useEffect(() => {
    let stream;
    let timer;
    let stopped = false;
    (async () => {
      try {
        const Detector = typeof window !== 'undefined' ? window.BarcodeDetector : undefined;
        if (!Detector || !navigator.mediaDevices?.getUserMedia) {
          setProblem('This browser cannot read barcodes with the camera. Type the code, or use a USB scanner.');
          return;
        }
        let formats = FORMATS;
        try {
          const supported = await Detector.getSupportedFormats?.();
          if (Array.isArray(supported) && supported.length) formats = FORMATS.filter((f) => supported.includes(f));
        } catch { /* use the list as it is */ }
        const detector = new Detector({ formats });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const look = async () => {
          if (stopped) return;
          try {
            const found = await detector.detect(videoRef.current);
            const text = found?.[0]?.rawValue;
            if (text) { onRead(text); return; }
          } catch { /* keep looking */ }
          timer = setTimeout(look, 250);
        };
        look();
      } catch {
        setProblem('The camera could not be opened. Type the code, or use a USB scanner.');
      }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onRead]);
  return (
    <div data-testid="till-camera" style={{ display: 'grid', gap: 8 }}>
      {problem
        ? <p className="i-text" role="status" style={{ margin: 0 }}>{problem}</p>
        : <video ref={videoRef} muted playsInline aria-label="Camera view for the item's barcode" style={{ width: '100%', maxHeight: 280, objectFit: 'cover', borderRadius: 12, background: 'var(--surface-sunk)' }} />}
      <div><Button size="sm" variant="ghost" onClick={onClose}>Close the camera</Button></div>
    </div>
  );
}
