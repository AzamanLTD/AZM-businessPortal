/**
 * Asking before something that cannot be taken back with one click: removing a
 * section, taking a product off the menu. A dialog of the kit, not the
 * browser's confirm box; it says what will and will not happen.
 */
import { AlertCircle } from '@/components/icons';

import { Button, Dialog } from '@/components/instrument';

export default function ProductConfirm({ title, children, confirmLabel, busy = false, error, onConfirm, onClose }) {
  return (
    <Dialog open onClose={busy ? undefined : onClose} title={title} width={440}>
      <div style={{ display: 'grid', gap: 16 }} data-testid="product-confirm">
        <div className="i-text">{children}</div>
        {error && (
          <div role="alert" className="i-banner i-banner--stop">
            <AlertCircle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">{error}</div>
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
