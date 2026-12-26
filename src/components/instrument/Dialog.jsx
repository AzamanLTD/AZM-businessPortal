import * as Modal from '@radix-ui/react-dialog';
import { useRef } from 'react';
import { m, AnimatePresence } from 'motion/react';
import { V, onPhone } from '@/lib/motion';

// A message at the top of the screen is not "outside the dialog": tapping it
// away must not close what somebody is filling in.
const onMessage = (event) => Boolean(event.detail?.originalEvent?.target?.closest?.('[data-toast]'));

/**
 * The one dialog of the portal. The keyboard stays inside it, Escape and a tap
 * outside close it, focus goes back to whatever opened it, and a form taller
 * than the screen scrolls under its heading.
 *
 * `title` is the heading. A dialog that draws its own heading passes `label`
 * instead, which names it for a screen reader. A dialog with no `onClose` stays
 * until the page takes it away. `focusAfter` gives the element to go to when it
 * closes, where that is not what opened it.
 */
export function Dialog({ open, onClose, children, title, label, width = 440, focusAfter }) {
  const wasOpen = useRef(false);
  const opener = useRef(null);
  // Read while opening, before a field inside takes the focus for itself.
  if (open && !wasOpen.current) opener.current = document.activeElement;
  wasOpen.current = Boolean(open);

  return (
    <Modal.Root open={Boolean(open)} onOpenChange={(next) => { if (!next) onClose?.(); }}>
      <AnimatePresence>
        {open && (
          <Modal.Portal forceMount>
            <Modal.Overlay asChild forceMount><m.div {...V.scrim} className="i-scrim" /></Modal.Overlay>
            <Modal.Content
              asChild
              forceMount
              aria-describedby={undefined}
              onPointerDownOutside={(event) => { if (onMessage(event)) event.preventDefault(); }}
              onInteractOutside={(event) => { if (onMessage(event)) event.preventDefault(); }}
              onOpenAutoFocus={(event) => {
                // On a phone, focusing the first box throws the keyboard over
                // the dialog before it has been read.
                if (!window.matchMedia?.('(pointer: coarse)')?.matches) return;
                event.preventDefault();
                event.currentTarget?.focus?.({ preventScroll: true });
              }}
              onCloseAutoFocus={(event) => {
                const chosen = focusAfter?.();
                if (chosen) {
                  event.preventDefault();
                  chosen.focus({ preventScroll: true });
                  chosen.scrollIntoView?.({ block: 'center' });
                  return;
                }
                if (!opener.current?.isConnected || opener.current === document.body) return;
                event.preventDefault();
                opener.current.focus({ preventScroll: true });
              }}
            >
              <m.div {...(onPhone() ? V.foot : V.dialog)} className="i-dialog" style={{ width: `min(${Number(width) || 440}px, 92vw)` }}>
                {title
                  ? <Modal.Title className="i-dialog__head">{title}</Modal.Title>
                  : <Modal.Title className="i-only-heard">{label || 'Dialog'}</Modal.Title>}
                <div className={title ? 'i-dialog__body' : 'i-dialog__body i-dialog__body--bare'} style={{ overflowY: 'auto' }}>{children}</div>
              </m.div>
            </Modal.Content>
          </Modal.Portal>
        )}
      </AnimatePresence>
    </Modal.Root>
  );
}
