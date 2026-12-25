import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LazyMotion, domMax } from 'motion/react';
import { Button, Dialog, Input, Switch, Tabs } from '@/components/instrument';

afterEach(cleanup);

function Page({ onClose = () => {}, fieldTakesFocus = false, ...props }) {
  const [open, setOpen] = useState(false);
  return (
    <LazyMotion features={domMax}>
      <Button onClick={() => setOpen(true)}>Open it</Button>
      <Dialog open={open} onClose={() => { onClose(); setOpen(false); }} {...props}>
        <Input label="Name" autoFocus={fieldTakesFocus} />
        <Button onClick={() => setOpen(false)}>Done</Button>
      </Dialog>
    </LazyMotion>
  );
}

const openIt = async () => {
  const opener = screen.getByRole('button', { name: 'Open it' });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: await screen.findByRole('dialog') };
};

describe('Dialog', () => {
  it('is named by its title, takes the focus in, and gives it back when Escape closes it', async () => {
    const onClose = vi.fn();
    render(<Page title="Add a person" onClose={onClose} />);
    const { opener, dialog } = await openIt();
    expect(screen.getByRole('dialog', { name: 'Add a person' })).toBe(dialog);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('gives the focus back even when a field inside took it on opening', async () => {
    render(<Page title="Add a person" fieldTakesFocus />);
    const { opener } = await openIt();
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('keeps the rest of the page out of reach while it is open', async () => {
    render(<Page title="Add a person" />);
    await openIt();
    expect(screen.queryByRole('button', { name: 'Open it' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open it', hidden: true })).toBeTruthy();
  });

  it('is named by its label when it draws its own heading', async () => {
    render(<Page label="Choose a table" />);
    await openIt();
    expect(screen.getByRole('dialog', { name: 'Choose a table' })).toBeTruthy();
  });

  it('stays when the page gives it no way to close', async () => {
    render(<LazyMotion features={domMax}><Dialog open title="Sending"><p>Wait</p></Dialog></LazyMotion>);
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBe(dialog);
  });
});

describe('Tabs from the keyboard', () => {
  function Three() {
    const [value, setValue] = useState('b');
    return <Tabs label="Range" value={value} onValueChange={setValue} options={['a', 'b', 'c'].map((v) => ({ value: v, label: v.toUpperCase() }))} />;
  }

  it('is one stop for Tab, and the arrows choose and go round the ends', () => {
    render(<LazyMotion features={domMax}><Three /></LazyMotion>);
    const tab = (name) => screen.getByRole('tab', { name });
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    tab('B').focus();
    fireEvent.keyDown(tab('B'), { key: 'ArrowRight' });
    expect(tab('C').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('C'));
    fireEvent.keyDown(tab('C'), { key: 'ArrowRight' });
    expect(tab('A').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tab('A'), { key: 'End' });
    expect(tab('C').getAttribute('aria-selected')).toBe('true');
  });
});

describe('Switch', () => {
  it('has a name and says which way it is', () => {
    const onChange = vi.fn();
    render(<Switch label="Pickup" checked={false} onChange={onChange} />);
    const it_ = screen.getByRole('switch', { name: 'Pickup' });
    expect(it_.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(it_);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
