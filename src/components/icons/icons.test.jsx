import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';
import Tick02Icon from '@hugeicons/core-free-icons/Tick02Icon';

import { AzIcon, ICON_DEFAULTS } from './AzIcon';
import * as icons from './index';

describe('AzIcon', () => {
  it('is decorative by default: hidden from screen readers, 24 px, 1.5 stroke', () => {
    const { container } = render(<AzIcon icon={Tick02Icon} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).not.toHaveAttribute('role');
    expect(svg).toHaveAttribute('width', String(ICON_DEFAULTS.size));
    expect(svg.querySelector('path')).toHaveAttribute('stroke-width', String(ICON_DEFAULTS.strokeWidth));
  });

  it('is named and visible to screen readers when it carries a label', () => {
    const { container } = render(<AzIcon icon={Tick02Icon} label="Done" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('role', 'img');
    expect(svg).toHaveAttribute('aria-label', 'Done');
    expect(svg).not.toHaveAttribute('aria-hidden');
  });

  it('treats a bare aria-label like a label', () => {
    const { container } = render(<icons.Check aria-label="Chosen" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-label', 'Chosen');
    expect(svg).not.toHaveAttribute('aria-hidden');
  });

  it('takes size, stroke, class and style from the call site', () => {
    const { container } = render(<icons.Plus size={16} strokeWidth={2} className="h-4 w-4" style={{ color: 'red' }} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('width', '16');
    expect(svg).toHaveClass('h-4', 'w-4');
    expect(svg.querySelector('path')).toHaveAttribute('stroke-width', '2');
    expect(svg.style.color).toBe('red');
  });
});

describe('the named icon set', () => {
  const entries = Object.entries(icons);
  it('has a component for every name', () => {
    expect(entries.length).toBeGreaterThan(150);
    for (const [name, Icon] of entries) {
      expect(Icon.displayName, name).toBe(name);
    }
  });

  it('draws an svg for every name', () => {
    for (const [name, Icon] of entries) {
      const { container, unmount } = render(<Icon />);
      expect(container.querySelector('svg path, svg circle, svg rect, svg line, svg polyline, svg ellipse'), name).not.toBeNull();
      unmount();
    }
  });
});
