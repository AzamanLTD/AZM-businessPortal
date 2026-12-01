import clsx from 'clsx';

/**
 * A status: a still dot and a word. `live` marks a state that is changing
 * right now (on duty, cooking); it is said in words by the tag itself and
 * the dot does not move.
 */
export function Tag({ tone = 'neutral', live = false, dot = true, children, className }) {
  return (
    <span className={clsx('i-tag', `i-tag--${tone}`, live && 'i-tag--live', !dot && 'i-tag--plain', className)}>
      {dot ? <i aria-hidden /> : null}
      {children}
    </span>
  );
}
