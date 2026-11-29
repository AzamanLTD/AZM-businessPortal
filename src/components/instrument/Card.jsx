import clsx from 'clsx';

/**
 * A card. It answers the mouse with a soft light in the look's colour, drawn
 * beneath its content (pass `glow={false}` for one that should stay still).
 */
export function Card({ raised, flush, glow = true, className, children, ...props }) {
  return (
    <div className={clsx('i-card', raised && 'i-card--raised', flush && 'i-card--flush', className)} data-glow={glow || undefined} {...props}>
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
