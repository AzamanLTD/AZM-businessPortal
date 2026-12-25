import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LazyMotion, domAnimation } from 'motion/react';
import { expect, it, vi } from 'vitest';
import BrandKitPanel from './BrandKitPanel';

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ bizProfile: { businessName: 'Market' } }) }));
vi.mock('@/lib/growthShared', () => ({ useMay: () => ({ may: () => true, ready: true }) }));
vi.mock('@/lib/api', () => ({ business: {} }));

function Editor() {
  const [open, setOpen] = useState(false);
  return <LazyMotion features={domAnimation}>
    <button onClick={() => setOpen(true)}>Edit colours</button>
    {open && <BrandKitPanel onClose={() => setOpen(false)} />}
  </LazyMotion>;
}

it('opens a scrollable kit, protects unfinished colours on Escape and restores focus', async () => {
  render(<Editor />);
  const trigger = screen.getByText('Edit colours');
  trigger.focus();
  fireEvent.click(trigger);
  const kit = await screen.findByRole('dialog', { name: 'Brand kit' });
  // The heading stays; what is under it scrolls.
  expect(kit.querySelector('.i-dialog__body').style.overflowY).toBe('auto');
  expect(kit.contains(document.activeElement)).toBe(true);
  fireEvent.click(screen.getByTestId('brand-manual'));
  const field = screen.getByLabelText('Primary hex code');
  fireEvent.change(field, { target: { value: '0077aa' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  fireEvent.click(await screen.findByText('Keep editing'));
  expect(field).toHaveValue('0077aa');
  fireEvent.click(screen.getByText('Close'));
  fireEvent.click(screen.getByText('Discard changes'));
  await waitFor(() => expect(trigger).toHaveFocus());
});
