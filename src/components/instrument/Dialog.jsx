import { m, AnimatePresence } from 'motion/react';
import { V } from '@/lib/motion';

export function Dialog({ open, onClose, children, title, width = 440 }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <m.div {...V.scrim} onClick={onClose} className="i-scrim" />
          <m.div {...V.dialog}
            role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}
            style={{
              position: 'fixed', top: '50%', left: '50%',
              translate: '-50% -50%', zIndex: 81,
              // Math.min(440, '92vw') is NaN, which left every dialog without
              // a width: on a phone it ran to the edges of the glass.
              width: `min(${Number(width) || 440}px, 92vw)`,
              background: 'var(--surface-raise)',
              borderRadius: 'var(--r5)', border: '1px solid var(--line-firm)',
              boxShadow: 'var(--d3)', overflow: 'hidden',
            }}>
            {title && <div className="i-dialog__head">{title}</div>}
            <div className={title ? 'i-dialog__body' : undefined} style={title ? undefined : { padding: 18 }}>
              {children}
            </div>
          </m.div>
        </>
      )}
    </AnimatePresence>
  );
}
