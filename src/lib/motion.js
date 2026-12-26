/**
 * INSTRUMENT MOTION — §2 of the spec.
 *
 * Every animated element imports from here, never hand-writes a spring.
 *
 * New INSTRUMENT components use:
 *   import { m } from 'motion/react'
 *   import { SPRING, V } from '@/lib/motion'
 */

// ── INSTRUMENT Spring lexicon (§2.2) ────────────────────────────────────────
export const SPRING = {
  /** Snappy positional snap — rail markers, tab indicators, layout animations */
  snap:    { type: 'spring', stiffness: 520, damping: 46, mass: 0.6 },

  /** Content settle — sheets, dialogs, cards landing into place */
  detent:  { type: 'spring', stiffness: 320, damping: 34, mass: 0.8 },

  /** Heavier UI — sidebars sliding, panels rearranging */
  glide:   { type: 'spring', stiffness: 220, damping: 30, mass: 1.0 },

  /** Reassurance — a confirmation pulse, a success checkmark */
  settle:  { type: 'spring', stiffness: 380, damping: 28, mass: 0.7 },

  /** Interruptible — drag release, gesture-following */
  follow:  { type: 'spring', stiffness: 180, damping: 22, mass: 1.0 },
};

// ── INSTRUMENT Variant presets (§2.4) ──────────────────────────────────────
export const V = {
  scrim: {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: { duration: 0.15, ease: [0.4, 0, 0.2, 1] },
  },
  sheetUp: {
    initial: { opacity: 0, y: 24 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: 16 },
    transition: SPRING.detent,
  },
  dialog: {
    initial: { opacity: 0, scale: 0.96 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.98 },
    transition: SPRING.detent,
  },
  /** The same dialog on a phone: it comes from the foot of the screen and rests there. */
  foot: {
    initial: { y: '100%' },
    animate: { y: 0, transition: { duration: 0.3, ease: [0.22, 1, 0.36, 1] } },
    exit: { y: '100%', transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } },
  },
  palette: {
    initial: { opacity: 0, y: -8, scale: 0.98 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: -4, scale: 0.98 },
    transition: SPRING.snap,
  },
  item: {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -4 },
    transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] },
  },
  toast: {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: { duration: 0.15, ease: [0.4, 0, 0.2, 1] },
  },
};

/** Is this a phone's width? Asked when something opens, not while it is open. */
export const onPhone = () => { try { return Boolean(window.matchMedia?.('(max-width: 767px)')?.matches); } catch { return false; } };

// ── INSTRUMENT Easing / Duration tokens ─────────────────────────────────────
export const EASE = {
  out: [0.0, 0.0, 0.2, 1],
  io:  [0.4, 0.0, 0.2, 1],
  in:  [0.4, 0.0, 1, 1],
};

export const DUR = {
  hover: 0.12,
  press: 0.06,
  release: 0.16,
};
