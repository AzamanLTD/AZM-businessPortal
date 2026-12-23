// The one icon component for the portal. It draws a Hugeicons glyph with the
// same defaults everywhere, so a page never repeats size, stroke or the
// accessibility rule.
//
//   <AzIcon icon={Tick02Icon} />                      decorative: aria-hidden
//   <AzIcon icon={Tick02Icon} label="Done" />         meaning: role="img" + name
//
// Size and stroke default to 24 and 1.5 (the Hugeicons grid); a Tailwind size
// class on the element still wins over the width and height attributes, which
// is how every call site sizes its icons today. Colour is currentColor.
import React, { forwardRef } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';

export const ICON_DEFAULTS = Object.freeze({ size: 24, strokeWidth: 1.5 });

export const AzIcon = forwardRef(function AzIcon(
  { icon, size = ICON_DEFAULTS.size, strokeWidth = ICON_DEFAULTS.strokeWidth, label, ...rest },
  ref,
) {
  // `aria-label` is accepted as well, so the existing call sites keep working.
  const name = label ?? rest['aria-label'];
  const a11y = name
    ? { role: 'img', 'aria-label': name }
    : { 'aria-hidden': rest['aria-hidden'] ?? true };
  return (
    <HugeiconsIcon
      ref={ref}
      icon={icon}
      size={size}
      strokeWidth={strokeWidth}
      focusable="false"
      {...rest}
      {...a11y}
    />
  );
});

/**
 * A named icon component with the call shape the portal already uses
 * (`<Plus className="h-4 w-4" />`, or `icon: Plus` in a list of pages).
 */
export function createIcon(name, glyph) {
  const Icon = forwardRef(function NamedIcon(props, ref) {
    return <AzIcon ref={ref} icon={glyph} {...props} />;
  });
  Icon.displayName = name;
  return Icon;
}
