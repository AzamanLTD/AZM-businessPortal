/**
 * Asking before something that cannot be taken back with one click: removing a
 * section, taking a product off the menu. A dialog of the kit, not the
 * browser's confirm box; it says what will and will not happen.
 */
import { Button, Dialog } from '@/components/instrument';

export default function ProductConfirm({ title, children, confirmLabel, busy = false, error, onConfirm, onClose }) {
  return (
    <Dialog open onClose={busy ? undefined : onClose} title={title} width={440}>
      <div style={{ display: 'grid', gap: 14 }} data-testid="product-confirm">
        <div style={{ font: '400 var(--t-sm)/1.55 var(--font)', color: 'var(--text-2)' }}>{children}</div>
        {error && (
          <div role="alert" style={{ padding: '10px 12px', borderRadius: 'var(--r3)', background: 'var(--stop-bg)', border: '1px solid var(--stop-edge)', color: 'var(--stop)', fontSize: 12.5 }}>
            {error}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" onClick={onConfirm} busy={busy}>{confirmLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
}
