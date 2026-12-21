import * as Modal from '@radix-ui/react-dialog';
import { useRef } from 'react';
import { m, AnimatePresence } from 'motion/react';
import { V } from '@/lib/motion';

/** `label` names a dialog that draws its own heading instead of a `title`. */
export function Dialog({ open, onClose, children, title, label, width = 440, containFocus = false }) {
  const opener = useRef(null);
  if (containFocus) {
    return (
      <Modal.Root open={open} onOpenChange={(next) => { if (!next) onClose?.(); }}>
        <Modal.Portal>
          <Modal.Overlay asChild><m.div {...V.scrim} className="i-scrim" /></Modal.Overlay>
          <Modal.Content asChild aria-describedby={undefined}
            onOpenAutoFocus={() => { opener.current = document.activeElement; }}
            onCloseAutoFocus={(event) => {
              if (opener.current?.isConnected) {
                event.preventDefault();
                opener.current.focus({ preventScroll: true });
              }
            }}>
            <m.div {...V.dialog} style={{
              position: 'fixed', top: '50%', left: '50%', translate: '-50% -50%', zIndex: 81,
              width: 'min(' + (Number(width) || 440) + 'px, 92vw)',
              maxHeight: '90dvh', overflowY: 'auto', overscrollBehavior: 'contain',
              background: 'var(--surface-raise)', borderRadius: 20, border: '1px solid var(--line)',
              boxShadow: 'var(--shadow-float)',
            }}>
              <Modal.Title className="i-dialog__head">{title || label}</Modal.Title>
              <div className="i-dialog__body">{children}</div>
            </m.div>
          </Modal.Content>
        </Modal.Portal>
      </Modal.Root>
    );
  }
  return (
    <AnimatePresence>
      {open && (
        <>
          <m.div {...V.scrim} onClick={onClose} className="i-scrim" />
          <m.div {...V.dialog}
            role="dialog" aria-modal="true" aria-label={label || (typeof title === 'string' ? title : undefined)}
            style={{
              position: 'fixed', top: '50%', left: '50%',
              translate: '-50% -50%', zIndex: 81,
              // Math.min(440, '92vw') is NaN, which left every dialog without
              // a width: on a phone it ran to the edges of the glass.
              width: `min(${Number(width) || 440}px, 92vw)`,
              background: 'var(--surface-raise)',
              borderRadius: 20, border: '1px solid var(--line)',
              boxShadow: 'var(--shadow-float)', overflow: 'hidden',
            }}>
            {title && <div className="i-dialog__head">{title}</div>}
            <div className={title ? 'i-dialog__body' : undefined} style={title ? undefined : { padding: 20 }}>
              {children}
            </div>
          </m.div>
        </>
      )}
    </AnimatePresence>
  );
}
