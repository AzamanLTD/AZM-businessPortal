import clsx from 'clsx';

/**
 * A card: white, a hairline, no shadow. It does not answer the mouse unless
 * it is itself a link or a button (then its border firms up).
 *
 * `glow` is accepted and ignored, so pages written for the old card still
 * render; it no longer does anything.
 */
// eslint-disable-next-line no-unused-vars
export function Card({ raised, flush, glow, className, children, ...props }) {
  return (
    <div className={clsx('i-card', raised && 'i-card--raised', flush && 'i-card--flush', className)} {...props}>
      {children}
    </div>
  );
}
export function CardHead({ className, children, ...props }) {
  return <div className={clsx('i-card__head', className)} {...props}>{children}</div>;
}
export function CardBody({ className, children, ...props }) {
  return <div className={clsx('i-card__body', className)} {...props}>{children}</div>;
}
export function Well({ className, children, ...props }) {
  return <div className={clsx('i-well', className)} {...props}>{children}</div>;
}
export function Divider({ vertical, className }) {
  return (
    <div className={className} style={vertical
      ? { width: 1, alignSelf: 'stretch', background: 'var(--line)' }
      : { height: 1, background: 'var(--line)' }} />
  );
}
