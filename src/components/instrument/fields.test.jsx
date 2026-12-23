// The shared fields. Pages pass `label` to Input, Select and Textarea (181
// Inputs and 53 Selects when this was written); it was handed to the DOM as
// an attribute and never drawn, so forms were unnamed boxes. And the class
// they all carry, .i-input, had no CSS: no border, no padding.

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import fs from 'node:fs';
import { Search } from '@/components/icons';

import { Input } from './Input';
import { Select } from './Select';
import { Textarea } from './Textarea';
import { Dialog } from './Dialog';
import { LazyMotion, domAnimation } from 'motion/react';

describe('a field with a label', () => {
  it('draws the label and ties it to the input', () => {
    render(<Input label="City" defaultValue="Accra" />);
    const field = screen.getByLabelText('City');
    expect(field.tagName).toBe('INPUT');
    expect(field).toHaveValue('Accra');
    expect(screen.getByText('City').tagName).toBe('LABEL');
  });

  it('does not leak `label` or `hint` onto the DOM element', () => {
    render(<Input label="City" hint="Where the branch is" />);
    const field = screen.getByLabelText('City');
    expect(field).not.toHaveAttribute('label');
    expect(field).not.toHaveAttribute('hint');
    expect(screen.getByText('Where the branch is')).toBeInTheDocument();
  });

  it('keeps an id the page gave it', () => {
    render(<Input id="branch-city" label="City" />);
    expect(screen.getByLabelText('City')).toHaveAttribute('id', 'branch-city');
  });

  it('labels a dropdown and a text area the same way', () => {
    render(<>
      <Select label="Role" options={[{ value: 'WAITER', label: 'Waiter' }, { value: 'CHEF', label: 'Chef' }]} defaultValue="CHEF" />
      <Textarea label="Notes" defaultValue="Allergic to nuts" />
    </>);
    expect(screen.getByLabelText('Role').tagName).toBe('SELECT');
    expect(screen.getByLabelText('Role')).toHaveValue('CHEF');
    expect(screen.getByLabelText('Notes').tagName).toBe('TEXTAREA');
  });
});

describe('a field without a label', () => {
  it('is the bare control, as before: no wrapper to disturb a page\'s layout', () => {
    const { container } = render(<Input placeholder="Search" />);
    expect(container.firstElementChild.tagName).toBe('INPUT');
    expect(container.querySelector('.i-field')).toBeNull();
  });

  it('draws the icon it is given, and leaves room for it', () => {
    const { container } = render(<Input icon={Search} placeholder="Search" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('input').style.paddingLeft).toBe('32px');
  });

  it('keeps a page\'s own style on the control', () => {
    render(<Select aria-label="Table" style={{ height: 40 }} options={[{ value: '', label: 'No table' }]} />);
    const select = screen.getByLabelText('Table');
    expect(select.style.height).toBe('40px');
    expect(select.style.cursor).toBe('pointer');
  });
});

describe('the styles behind them', () => {
  const css = fs.readFileSync('src/styles/instrument.css', 'utf8');

  it('.i-input has a border and padding, in the components layer so a page\'s utilities still win', () => {
    const layer = css.slice(css.indexOf('@layer components'));
    expect(layer).toContain('.i-input:where(');
    expect(layer).toMatch(/border: 1px solid var\(--line-firm\)/);
    expect(layer).toMatch(/padding: 0 12px/);
    expect(layer).toContain('.i-label');
  });

  it('leaves tick boxes, radios, sliders and file pickers native', () => {
    expect(css).toContain("[type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file']");
  });
});

describe('a dialog', () => {
  it('has a width: the smaller of what it asks for and the screen', () => {
    // Math.min(440, '92vw') is NaN, which left every dialog with no width.
    // jsdom cannot hold a CSS min(), so the rule is read from the source;
    // in a browser a 520px dialog measures 520px.
    const source = fs.readFileSync('src/components/instrument/Dialog.jsx', 'utf8');
    expect(source).toContain('width: `min(${Number(width) || 440}px, 92vw)`');
    expect(source).not.toContain("Math.min(width, '92vw')");
  });

  it('still opens with its title and body', () => {
    render(<LazyMotion features={domAnimation}><Dialog open onClose={() => {}} title="Open a tab" width={520}>body text</Dialog></LazyMotion>);
    expect(screen.getByText('Open a tab')).toBeInTheDocument();
    expect(screen.getByText('body text')).toBeInTheDocument();
  });
});
