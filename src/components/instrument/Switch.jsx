/**
 * On or off. `label` names it for a screen reader; it is needed wherever the
 * switch does not sit inside a <label> with words of its own.
 */
export function Switch({ checked, onChange, disabled, label, 'aria-label': ariaLabel }) {
  return (
    <button
      type="button"
      role="switch"
      className="i-switch"
      aria-label={label || ariaLabel}
      aria-checked={Boolean(checked)}
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
    >
      <span className="i-switch__knob" />
    </button>
  );
}
