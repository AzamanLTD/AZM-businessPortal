import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

// Appearance: a business's look, and a person's comfort. Who may change the
// look, that a change reaches the document at once, and that what was chosen
// is still there on the next visit.

const auth = { bizProfile: { id: 'biz-9', businessName: 'Kente Bites', category: 'RESTAURANT' }, isAdminView: false };
const rights = { isOwner: true, hasPermission: () => false };

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => rights }));

import Appearance from '@/pages/settings/Appearance';
import { ThemeProvider } from '@/lib/theme';
import { contrast } from '@/lib/look/color';

const root = document.documentElement;
const token = (name) => root.style.getPropertyValue(name);
const mount = () => render(<ThemeProvider><Appearance /></ThemeProvider>);

beforeEach(() => {
  window.localStorage.clear();
  root.removeAttribute('style');
  root.className = '';
  auth.isAdminView = false;
  rights.isOwner = true;
  rights.hasPermission = () => false;
});

describe('the business’s look', () => {
  it('starts in the colour of the trade, and names where it is kept', () => {
    mount();
    expect(screen.getByTestId('look-harmattan')).toHaveAttribute('aria-pressed', 'true');
    expect(token('--accent')).toBe('#d9622b');
    expect(screen.getByTestId('look-where')).toHaveTextContent(/kept on this device, for Kente Bites/);
    expect(screen.getByTestId('look-reset')).toBeDisabled();
  });

  it('a ready-made look is on the document as soon as it is pressed, and kept', () => {
    const first = mount();
    fireEvent.click(screen.getByTestId('look-atlantic'));
    expect(token('--accent')).toBe('#1f5fd0');
    expect(root.getAttribute('data-rail')).toBe('tint');
    expect(screen.getByTestId('look-atlantic')).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(window.localStorage.getItem('az-look:biz-9')).preset).toBe('atlantic');

    // The next visit finds it.
    first.unmount();
    root.removeAttribute('style');
    mount();
    expect(token('--accent')).toBe('#1f5fd0');
    expect(screen.getByTestId('look-atlantic')).toHaveAttribute('aria-pressed', 'true');
  });

  it('a colour of the business’s own leaves the preset, and what is written on it can be read', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Colour as a hex code'), { target: { value: '#ffd400' } });
    expect(token('--accent')).toBe('#ffd400');
    expect(contrast(token('--accent'), token('--accent-text'))).toBeGreaterThanOrEqual(4.5);
    expect(screen.getByTestId('look-harmattan')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('look-proof').parentElement).toHaveTextContent(/Writing on your colour is black/);
    // Half-typed, it is not a colour and nothing changes.
    fireEvent.change(screen.getByLabelText('Colour as a hex code'), { target: { value: '#12' } });
    expect(token('--accent')).toBe('#ffd400');
  });

  it('corners, backdrop and the band change the document', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Round' }));
    expect(root.getAttribute('data-shape')).toBe('round');
    fireEvent.click(screen.getByRole('button', { name: 'Grain' }));
    expect(root.getAttribute('data-backdrop')).toBe('grain');
    fireEvent.click(screen.getByRole('button', { name: 'Hidden' }));
    expect(root.getAttribute('data-weave')).toBe('off');
  });

  it('going back to the starting look forgets what was chosen', () => {
    mount();
    fireEvent.click(screen.getByTestId('look-indigo'));
    expect(screen.getByTestId('look-reset')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('look-reset'));
    expect(token('--accent')).toBe('#d9622b');
    expect(window.localStorage.getItem('az-look:biz-9')).toBe(null);
  });

  it('one business’s look is not another’s', () => {
    const first = mount();
    fireEvent.click(screen.getByTestId('look-kakum'));
    first.unmount();
    auth.bizProfile = { id: 'biz-10', businessName: 'Volta Stays', category: 'HOTEL' };
    mount();
    expect(token('--accent')).toBe('#1f5fd0'); // a hotel's starting look, not the restaurant's choice
    auth.bizProfile = { id: 'biz-9', businessName: 'Kente Bites', category: 'RESTAURANT' };
  });
});

describe('who may change it', () => {
  it('staff without the right see it locked, and can still set their own comfort', () => {
    rights.isOwner = false;
    mount();
    expect(screen.getByTestId('look-locked')).toHaveTextContent(/set by the owner/);
    expect(screen.getByTestId('look-atlantic')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(root.classList.contains('dark')).toBe(true);
    expect(JSON.parse(window.localStorage.getItem('az-comfort')).mode).toBe('dark');
  });

  it('staff who may manage settings can', () => {
    rights.isOwner = false;
    rights.hasPermission = (perm) => perm === 'settings.manage';
    mount();
    expect(screen.queryByTestId('look-locked')).toBeNull();
    fireEvent.click(screen.getByTestId('look-lagoon'));
    expect(token('--accent')).toBe('#0f9b8e');
  });

  it('an admin looking in cannot', () => {
    auth.isAdminView = true;
    mount();
    expect(screen.getByTestId('look-locked')).toHaveTextContent(/looking in as an Azaman admin/);
    expect(screen.getByTestId('look-atlantic')).toBeDisabled();
  });
});

describe('your comfort', () => {
  it('movement and the menu are remembered', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Calm' }));
    expect(root.getAttribute('data-motion')).toBe('calm');
    fireEvent.click(screen.getByRole('button', { name: 'Stays open' }));
    expect(JSON.parse(window.localStorage.getItem('az-comfort'))).toMatchObject({ motion: 'calm', menu: 'pinned' });
  });
});
