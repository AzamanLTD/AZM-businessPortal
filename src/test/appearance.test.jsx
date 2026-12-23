import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

// Appearance: a business's look, and a person's comfort. Who may change the
// look, that a change reaches the document at once and is saved for the
// business, that the page says "saved" only once the server has answered,
// and that a failed save says so and can be put back.

const { auth, rights, api } = vi.hoisted(() => ({
  auth: { bizProfile: null, isAdminView: false, refreshProfile: null },
  rights: { isOwner: true, hasPermission: () => false },
  api: { savePortalLook: null, clearPortalLook: null },
}));
api.savePortalLook = vi.fn();
api.clearPortalLook = vi.fn();

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => rights }));
vi.mock('@/lib/api', () => ({ businessOS: api }));

import Appearance from '@/pages/settings/Appearance';
import { ThemeProvider } from '@/lib/theme';
import { contrast } from '@/lib/look/color';
import { presetLook } from '@/lib/look/looks';

const root = document.documentElement;
const token = (name) => root.style.getPropertyValue(name);
const restaurant = (meta = null) => ({ id: 'biz-9', businessName: 'Kente Bites', category: 'RESTAURANT', businessMeta: meta });
const mount = () => render(<ThemeProvider><Appearance /></ThemeProvider>);
const status = () => screen.getByTestId('look-where');

beforeEach(() => {
  window.localStorage.clear();
  root.removeAttribute('style');
  root.className = '';
  auth.bizProfile = restaurant();
  auth.isAdminView = false;
  auth.refreshProfile = vi.fn();
  rights.isOwner = true;
  rights.hasPermission = () => false;
  api.savePortalLook.mockReset().mockImplementation(async (look) => ({ success: true, look }));
  api.clearPortalLook.mockReset().mockResolvedValue({ success: true, look: null });
});

describe('the business’s look', () => {
  it('starts in the neutral Ink look, marks it as the starting look, and says so', () => {
    mount();
    expect(screen.getByTestId('look-ink')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('look-default')).toHaveTextContent(/The starting look/);
    expect(screen.getByTestId('look-ink')).toContainElement(screen.getByTestId('look-default'));
    expect(token('--accent')).toBe('#1a1815');
    expect(status()).toHaveTextContent(/Kente Bites is in its starting look/);
    expect(screen.getByTestId('look-reset')).toBeDisabled();
  });

  it('shows the look the server keeps for the business', () => {
    auth.bizProfile = restaurant({ portalLook: presetLook('atlantic') });
    mount();
    expect(token('--accent')).toBe('#1f5fd0');
    expect(screen.getByTestId('look-atlantic')).toHaveAttribute('aria-pressed', 'true');
    expect(status()).toHaveTextContent(/This is Kente Bites's look: everyone who works there sees it/);
  });

  it('a change shows at once, is saved for the business, and is called saved only once the server answers', async () => {
    let answer;
    api.savePortalLook.mockImplementation((look) => new Promise((resolve) => { answer = () => resolve({ success: true, look }); }));
    mount();
    fireEvent.click(screen.getByTestId('look-atlantic'));
    expect(token('--accent')).toBe('#1f5fd0');
    expect(token('--n-h')).toBe('250'); // its cool paper
    expect(status()).toHaveTextContent(/Saving for everyone at Kente Bites/);

    await waitFor(() => expect(api.savePortalLook).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(api.savePortalLook).toHaveBeenCalledWith(presetLook('atlantic'));
    expect(status()).not.toHaveTextContent(/Saved\./);

    answer();
    await waitFor(() => expect(status()).toHaveTextContent(/Saved\. Everyone at Kente Bites sees this look/));
    expect(auth.refreshProfile).toHaveBeenCalled();
    expect(window.localStorage.getItem('az-look:biz-9')).toBe(null);
  });

  it('quick changes are one save, of the last of them', async () => {
    mount();
    fireEvent.click(screen.getByTestId('look-atlantic'));
    fireEvent.click(screen.getByRole('button', { name: 'Warm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stone' }));
    await waitFor(() => expect(api.savePortalLook).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(api.savePortalLook.mock.calls[0][0]).toMatchObject({ accent: '#1f5fd0', paper: 'stone', preset: null });
  });

  it('a colour of the business’s own leaves the preset, and what is written on it can be read', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Colour as a hex code'), { target: { value: '#ffd400' } });
    expect(token('--accent')).toBe('#ffd400');
    expect(contrast(token('--accent'), token('--accent-text'))).toBeGreaterThanOrEqual(4.5);
    expect(screen.getByTestId('look-ink')).toHaveAttribute('aria-pressed', 'false');
    // Half-typed, it is not a colour and nothing changes.
    fireEvent.change(screen.getByLabelText('Colour as a hex code'), { target: { value: '#12' } });
    expect(token('--accent')).toBe('#ffd400');
    await waitFor(() => expect(api.savePortalLook).toHaveBeenCalledWith(expect.objectContaining({ accent: '#ffd400', preset: null })), { timeout: 2000 });
  });

  it('a save that fails says so, keeps the change on this screen, and can be tried again or put back', async () => {
    // As apiCore throws it: the server's words as the message, the status as statusCode.
    api.savePortalLook.mockRejectedValueOnce(Object.assign(new Error('You do not have permission for this.'), { statusCode: 403 }));
    mount();
    fireEvent.click(screen.getByTestId('look-kakum'));
    await waitFor(() => expect(status()).toHaveAttribute('data-state', 'failed'), { timeout: 2000 });
    expect(status()).toHaveTextContent(/Not saved\. You do not have permission for this\. The change shows on this screen only/);
    expect(token('--accent')).toBe('#1e8a5b');

    fireEvent.click(screen.getByTestId('look-retry'));
    await waitFor(() => expect(status()).toHaveTextContent(/Saved\./));
    expect(api.savePortalLook).toHaveBeenCalledTimes(2);
  });

  it('putting back the saved look drops the change that was not saved', async () => {
    auth.bizProfile = restaurant({ portalLook: presetLook('atlantic') });
    api.savePortalLook.mockRejectedValue(Object.assign(new Error('Not found'), { statusCode: 404 }));
    mount();
    fireEvent.click(screen.getByTestId('look-hibiscus'));
    await waitFor(() => expect(status()).toHaveTextContent(/The server does not keep looks yet/), { timeout: 2000 });
    fireEvent.click(screen.getByTestId('look-revert'));
    expect(token('--accent')).toBe('#1f5fd0');
    expect(status()).not.toHaveAttribute('data-state', 'failed');
  });

  it('the paper changes the document; nothing else is offered', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Cool' }));
    expect(token('--n-h')).toBe('250');
    fireEvent.click(screen.getByRole('button', { name: 'Stone' }));
    expect(token('--n-c')).toBe('0');
    // The rail, corners, backdrop and woven band were taken out of the portal.
    for (const gone of ['Rail', 'Corners', 'Backdrop', 'Woven band']) {
      expect(screen.queryByRole('group', { name: gone })).toBeNull();
    }
    expect(root.hasAttribute('data-backdrop')).toBe(false);
    expect(root.hasAttribute('data-weave')).toBe(false);
  });

  it('going back to the starting look asks the server to forget the business’s look', async () => {
    auth.bizProfile = restaurant({ portalLook: presetLook('indigo') });
    mount();
    expect(screen.getByTestId('look-reset')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('look-reset'));
    await waitFor(() => expect(api.clearPortalLook).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(token('--accent')).toBe('#1a1815'));
    expect(status()).toHaveTextContent(/Saved\./);
  });

  it('a change not yet saved is dropped when another business comes on screen, never saved for it', async () => {
    const view = mount();
    fireEvent.click(screen.getByTestId('look-atlantic'));
    expect(api.savePortalLook).not.toHaveBeenCalled();
    auth.bizProfile = { id: 'biz-10', businessName: 'Volta Stays', category: 'HOTEL', businessMeta: null };
    view.rerender(<ThemeProvider><Appearance /></ThemeProvider>);
    await new Promise((r) => setTimeout(r, 900));
    expect(api.savePortalLook).not.toHaveBeenCalled();
    expect(status()).not.toHaveAttribute('data-state', 'failed');
  });

  it('one business’s look is not another’s', () => {
    auth.bizProfile = restaurant({ portalLook: presetLook('kakum') });
    const first = mount();
    expect(token('--accent')).toBe('#1e8a5b');
    first.unmount();
    auth.bizProfile = { id: 'biz-10', businessName: 'Volta Stays', category: 'HOTEL', businessMeta: null };
    mount();
    expect(token('--accent')).toBe('#1a1815'); // no look saved for this business: the neutral starting look, whatever its trade
  });
});

describe('the neutral starting look', () => {
  it('a business that saved a look keeps it exactly, whatever its trade', () => {
    auth.bizProfile = { id: 'biz-11', businessName: 'Volta Stays', category: 'HOTEL', businessMeta: { portalLook: presetLook('harmattan') } };
    mount();
    expect(token('--accent')).toBe('#d9622b');
    expect(screen.getByTestId('look-harmattan')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('look-ink')).toHaveAttribute('aria-pressed', 'false');
  });

  it('a business can still pick any other look from the starting one', async () => {
    mount();
    for (const id of ['harmattan', 'atlantic', 'kakum', 'hibiscus', 'gold-coast', 'indigo', 'lagoon', 'cocoa', 'azaman', 'ink']) {
      expect(screen.getByTestId(`look-${id}`)).not.toBeDisabled();
    }
    fireEvent.click(screen.getByTestId('look-lagoon'));
    expect(token('--accent')).toBe('#0f9b8e');
    await waitFor(() => expect(api.savePortalLook).toHaveBeenCalledWith(presetLook('lagoon')), { timeout: 2000 });
  });

  it('the starting look is readable in dark as well', () => {
    window.localStorage.setItem('az-comfort', JSON.stringify({ mode: 'dark' }));
    mount();
    expect(contrast(token('--accent'), token('--accent-text'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token('--accent-ink'), '#34312e')).toBeGreaterThanOrEqual(4.5);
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
    expect(api.savePortalLook).not.toHaveBeenCalled();
  });

  it('staff who may manage settings can', async () => {
    rights.isOwner = false;
    rights.hasPermission = (perm) => perm === 'settings.manage';
    mount();
    expect(screen.queryByTestId('look-locked')).toBeNull();
    fireEvent.click(screen.getByTestId('look-lagoon'));
    expect(token('--accent')).toBe('#0f9b8e');
    await waitFor(() => expect(api.savePortalLook).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });

  it('an admin looking in cannot', () => {
    auth.isAdminView = true;
    mount();
    expect(screen.getByTestId('look-locked')).toHaveTextContent(/looking in as an Azaman admin/);
    expect(screen.getByTestId('look-atlantic')).toBeDisabled();
  });
});

describe('your comfort', () => {
  it('movement and the side bar are remembered on this device', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Calm' }));
    expect(root.getAttribute('data-motion')).toBe('calm');
    fireEvent.click(screen.getByRole('button', { name: 'Icons only' }));
    expect(JSON.parse(window.localStorage.getItem('az-comfort'))).toMatchObject({ motion: 'calm', sidenav: 'collapsed' });
  });
});
