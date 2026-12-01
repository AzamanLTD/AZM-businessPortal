import { useId } from 'react';
import clsx from 'clsx';

/**
 * A field with its label.
 *
 * Pages across the portal pass `label` (181 of them when this was written),
 * and this component used to hand it straight to the DOM as an attribute:
 * no label was ever drawn, so forms were rows of unnamed boxes. With a
 * `label` the field is now wrapped with a real <label> above it; without
 * one it renders exactly the bare control, as before.
 */
export function Field({ label, hint, htmlFor, children }) {
  if (!label && !hint) return children;
  return (
    <div className="i-field">
      {label && <label className="i-label" htmlFor={htmlFor}>{label}</label>}
      {children}
      {hint && <div className="i-field__hint">{hint}</div>}
    </div>
  );
}

export const Input = ({ className, icon: Icon, label, hint, id, style, ...props }) => {
  const auto = useId();
  const fieldId = id || (label ? auto : undefined);
  const control = (
    <input
      id={fieldId}
      className={clsx('i-input', className)}
      style={Icon ? { paddingLeft: 32, ...style } : style}
      {...props}
    />
  );
  return (
    <Field label={label} hint={hint} htmlFor={fieldId}>
      {Icon ? (
        <span style={{ position: 'relative', display: 'block' }}>
          <Icon size={14} aria-hidden="true"
            style={{ position: 'absolute', left: 11, top: '50%', translate: '0 -50%', color: 'var(--text-3)', pointerEvents: 'none' }} />
          {control}
        </span>
      ) : control}
    </Field>
  );
};
