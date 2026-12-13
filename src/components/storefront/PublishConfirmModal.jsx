// src/components/storefront/PublishConfirmModal.jsx
import { Button, Dialog } from '@/components/instrument';
import { Rocket, AlertCircle } from '@/components/icons';

export default function PublishConfirmModal({ draft, published, onConfirm, onCancel }) {
  const tileCount = draft?.layoutJson?.tiles?.length ?? 0;
  const hasChanges = !published || JSON.stringify(draft?.layoutJson) !== JSON.stringify(published?.layoutJson);
  return (
    <Dialog open onClose={onCancel} title="Publish your storefront">
      <div className="grid gap-4">
        <p className="i-muted" style={{ margin: 0 }}>Make your changes live for customers.</p>
        <dl className="i-kv">
          <dt>Tiles</dt>
          <dd className="i-num">{tileCount}</dd>
          <dt>Status</dt>
          <dd>{hasChanges ? 'Changes ready' : 'No changes'}</dd>
        </dl>
        {!hasChanges && (
          <div className="i-banner i-banner--hold">
            <AlertCircle size={18} strokeWidth={1.75} />
            <div className="i-banner__body">No changes since last publish.</div>
          </div>
        )}
        <div className="flex gap-2 justify-end">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" icon={Rocket} onClick={onConfirm} disabled={!hasChanges}>Publish now</Button>
        </div>
      </div>
    </Dialog>
  );
}
