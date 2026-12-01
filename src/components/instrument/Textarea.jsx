import { useId } from 'react';
import clsx from 'clsx';

import { Field } from './Input';

export const Textarea = ({ className, label, hint, id, style, ...props }) => {
  const auto = useId();
  const fieldId = id || (label ? auto : undefined);
  return (
    <Field label={label} hint={hint} htmlFor={fieldId}>
      <textarea id={fieldId} className={clsx('i-input', className)} style={{ resize: 'vertical', minHeight: 60, ...style }} {...props} />
    </Field>
  );
};
