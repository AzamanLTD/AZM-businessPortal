/**
 * The desk's one door to the animation library, so the desk itself reads the
 * same in every portal whichever build of the library that portal carries.
 * Here: `motion`, loaded lazily (see LazyMotion in src/main.jsx).
 */
export { AnimatePresence, m } from 'motion/react';
