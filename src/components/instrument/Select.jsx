import { useId } from 'react';
import clsx from 'clsx';

import { Field } from './Input';

// `label` draws a real <label> above the control (see Field in Input.jsx);
// it used to be passed to the DOM and never shown.
export const Select = ({ className, children, options, label, hint, id, style, ...props }) => {
  const auto = useId();
  const fieldId = id || (label ? auto : undefined);
  return (
    <Field label={label} hint={hint} htmlFor={fieldId}>
      <select
        id={fieldId}
        className={clsx('i-input', className)}
        style={{ cursor: 'pointer', appearance: 'auto', ...style }}
        {...props}
      >
        {options
          ? options.map((opt) => (
              <option key={opt.value} value={opt.value} disabled={!opt.value && opt.label?.includes('Select')}>
                {opt.label}
              </option>
            ))
          : children}
      </select>
    </Field>
  );
};
