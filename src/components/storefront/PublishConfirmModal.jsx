// src/components/storefront/PublishConfirmModal.jsx
import { useRef, useState } from 'react';
import { Button, Dialog } from '@/components/instrument';
import { Rocket, AlertCircle } from '@/components/icons';
import { sameDesign } from '@/lib/storefrontLayout';

/** `onConfirm` publishes, and resolves the reason when it was refused. */
export default function PublishConfirmModal({ draft, published, onConfirm, onCancel }) {
  const [publishing, setPublishing] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const sent = useRef(false); // a second press can arrive before the next render
  const tileCount = draft?.layoutJson?.tiles?.length ?? 0;
  // Only a publish made in this visit can be compared: the public page read on
  // load is a rendered one, with the widgets' defaults filled in.
  const unchanged = !!published?.layoutJson && sameDesign(draft, published);

  const confirm = async () => {
    if (sent.current) return;
    sent.current = true;
    setPublishing(true);
    setRefusal(null);
    const reason = await onConfirm();
    sent.current = false;
    setPublishing(false);
    setRefusal(reason || null);
  };
  const cancel = () => { if (!sent.current) onCancel(); };

  return (
    <Dialog open containFocus onClose={cancel} title="Publish your storefront">
      <div className="grid gap-4">
        <p className="i-muted" style={{ margin: 0 }}>Make your changes live for customers.</p>
        <dl className="i-kv">
          <dt>Tiles</dt>
          <dd className="i-num">{tileCount}</dd>
          <dt>Status</dt>
          <dd>{unchanged ? 'Page not changed' : 'Changes ready'}</dd>
        </dl>
        {unchanged && (
          <div className="i-banner i-banner--hold">
            <AlertCircle size={18} strokeWidth={1.75} />
            <div className="i-banner__body">This page has not changed since you published it. Publish again only to make new Experience settings live.</div>
          </div>
        )}
        {refusal && (
          <div className="i-banner i-banner--stop" role="alert">
            <AlertCircle size={18} strokeWidth={1.75} />
            <div className="i-banner__body">Not published. {refusal}</div>
          </div>
        )}
        <div className="flex gap-2 justify-end">
          <Button style={{ minWidth: 48, minHeight: 48 }} onClick={cancel} disabled={publishing}>Cancel</Button>
          {/* Not `disabled` while it runs: that would drop the keyboard focus. */}
          <Button style={{ minWidth: 48, minHeight: 48 }} variant="primary" icon={Rocket} onClick={confirm} aria-disabled={publishing || undefined} aria-busy={publishing || undefined}>
            {publishing ? 'Publishing…' : 'Publish now'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
