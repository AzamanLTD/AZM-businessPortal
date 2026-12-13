import { QRCodeCanvas } from 'qrcode.react';
import { Download } from '@/components/icons';
import { toast } from '@/lib/toast';
import { Button } from '@/components/instrument';

// qrcode.react v4 exposes named exports (QRCodeCanvas / QRCodeSVG) — there is
// no default export and no `renderAs` prop. QRCodeCanvas forwards `id` onto the
// underlying <canvas>, which we grab to export a PNG.
export default function QrCodePanel({ label, url }) {
  // Deterministic, DOM-safe id derived from the encoded url.
  const canvasId = `qr-canvas-${btoa(unescape(encodeURIComponent(url))).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`;

  const downloadQr = () => {
    const canvas = document.getElementById(canvasId);
    if (!canvas) { toast.stop('Could not find QR canvas.'); return; }
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `azaman-qr-${label.replace(/\s+/g, '-').toLowerCase()}.png`;
    a.click();
    toast.go('QR code downloaded');
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: 16, minWidth: 0, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)' }}>
      {/* A QR code is read on white whatever the theme, so its box stays white. */}
      <div style={{ flex: 'none', padding: 8, borderRadius: 'var(--r2)', border: '1px solid var(--line)', background: '#ffffff', lineHeight: 0 }}>
        <QRCodeCanvas
          id={canvasId}
          value={url}
          size={100}
          bgColor="#ffffff"
          fgColor="#0a0a12"
          level="M"
        />
      </div>
      <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2, justifyItems: 'start' }}>
        <p style={{ margin: 0, maxWidth: '100%', font: '500 14px/1.4 var(--font)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</p>
        <p className="i-small" style={{ margin: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{url}</p>
        <Button size="sm" icon={Download} onClick={downloadQr} style={{ marginTop: 8 }}>Download PNG</Button>
      </div>
    </div>
  );
}
