import * as Modal from '@radix-ui/react-dialog';
import { useRef } from 'react';
import { Button } from '@/components/instrument';
import { X } from '@/components/icons';

/**
 * A Studio panel over the editor: it takes the focus, keeps it, closes on
 * Escape or a press outside, and gives the focus back to what opened it.
 */
export default function StudioModal({ title, onClose, className, style, headClassName, headStyle, titleClassName, children }) {
  const opener = useRef(null);
  return (
    <Modal.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Portal>
        <Modal.Overlay className="i-scrim" />
        <Modal.Content
          aria-describedby={undefined} className={className} style={{ zIndex: 81, ...style }}
          onOpenAutoFocus={() => { opener.current = document.activeElement; }}
          onCloseAutoFocus={(event) => {
            if (!opener.current?.isConnected) return;
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }}
        >
          <div className={headClassName} style={headStyle}>
            <Modal.Title className={titleClassName} style={{ margin: 0, font: titleClassName ? undefined : 'inherit' }}>{title}</Modal.Title>
            <Button variant="ghost" style={{ minWidth: 48, minHeight: 48 }} iconOnly icon={X} aria-label="Close" onClick={onClose} />
          </div>
          {children}
        </Modal.Content>
      </Modal.Portal>
    </Modal.Root>
  );
}
