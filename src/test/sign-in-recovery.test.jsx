// Getting back in: a new password from a link or a texted code, and backup
// codes for the authenticator. The server is stood in for at fetch, so what the
// pages send and do with each answer is the real thing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));

import { AuthContext } from '@/lib/AuthContext';
import { AppRoutes } from '@/App';
import { toast } from '@/lib/toast';
import BackupCodes from '@/components/BackupCodes';
import Login from '@/pages/Login';
import ResetPassword from '@/pages/ResetPassword';

const TOKEN = 'a'.repeat(43);
const answer = (status, body) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), statusText: '', json: async () => body, text: async () => JSON.stringify(body) });
let sent;
/** `routes`: 'METHOD /path' -> [status, body] or a list of them, one for each call. */
function server(routes) {
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const { pathname, search } = new URL(url, 'http://portal.test');
    const key = `${init.method || 'GET'} ${pathname}`;
    sent.push({ key, search, body: init.body ? JSON.parse(init.body) : undefined });
    const next = routes[key];
    if (!next) return answer(404, { message: 'Not Found' });
    if (next === 'down') throw new TypeError('network');
    return answer(...(Array.isArray(next[0]) ? next.shift() : next));
  }));
}
const bodies = (key) => sent.filter((s) => s.key === key).map((s) => s.body);
const OPTIONS = 'GET /api/auth/password-reset/options';
const ASK = 'POST /api/auth/password-reset';
const CONFIRM = 'POST /api/auth/password-reset/confirm';
const CODES = '/api/security/2fa/backup-codes';

const show = (page) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>);
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const choose = (password = 'a-new-one-1') => { type('New password', password); type('New password again', password); };

beforeEach(() => { Object.values(toast).forEach((f) => f.mockClear()); window.history.replaceState(null, '', '/reset-password'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('asking for a new password', () => {
  it('says plainly when nothing can be sent, also from a server without the route', async () => {
    for (const routes of [{ [OPTIONS]: [200, { email: false, text: false }] }, {}]) {
      server(routes);
      show(<ResetPassword />);
      await screen.findByText('We cannot send a reset link or a code yet.');
      expect(screen.getByRole('link', { name: 'support@azaman.me' })).toBeTruthy();
      expect(screen.queryByRole('textbox')).toBeNull();
      cleanup();
    }
  });

  it('a failed load is said as one, with a way to try again', async () => {
    server({ [OPTIONS]: 'down' });
    show(<ResetPassword />);
    await screen.findByTestId('reset-failed');
    expect(screen.queryByText(/cannot send a reset link/)).toBeNull();
    server({ [OPTIONS]: [200, { email: true, text: false }] });
    press('Try again');
    await screen.findByLabelText('Email address');
  });

  it('sends the email and repeats what the server said, no more', async () => {
    server({ [OPTIONS]: [200, { email: true, text: false }], [ASK]: [202, { success: true, message: 'If an account uses that email address, we have sent it a message.' }] });
    show(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText('Email address'), { target: { value: ' ama@example.com ' } });
    expect(screen.queryByRole('button', { name: /phone number/ })).toBeNull();
    press('Email me a link');
    await screen.findByText(/If an account uses that email address/);
    expect(bodies(ASK)).toEqual([{ channel: 'email', email: 'ama@example.com', place: 'business' }]);
    expect(sent[0].search).toBe('?place=business');
  });

  it('a texted code: a wrong one can be typed again, and the right one sets the password', async () => {
    server({
      [OPTIONS]: [200, { email: true, text: true }],
      [ASK]: [202, { success: true, requestId: 'req-1', message: 'If an account has that number' }],
      [CONFIRM]: [[400, { code: 'RESET_INVALID', message: 'That link or code is wrong' }], [200, { success: true }]],
    });
    show(<ResetPassword />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use my phone number instead' }));
    type('Phone number', '024 000 0001');
    press('Text me a code');
    await screen.findByLabelText('Code from the text');
    choose();
    type('Code from the text', '11111111');
    press('Save new password');
    await screen.findByText('That link or code is wrong');
    type('Code from the text', '22222222');
    press('Save new password');
    await screen.findByText('Password changed');
    expect(bodies(CONFIRM).at(-1)).toEqual({ requestId: 'req-1', code: '22222222', newPassword: 'a-new-one-1' });
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
  });
});

describe('a reset link', () => {
  beforeEach(() => window.history.replaceState(null, '', `/reset-password#${TOKEN}`));

  it('takes the secret out of the address, and claims nothing before the server confirms', async () => {
    let finish;
    server({});
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { finish = () => resolve(answer(200, { success: true })); })));
    show(<ResetPassword />);
    expect(window.location.href).not.toContain(TOKEN);
    choose();
    press('Save new password');
    await waitFor(() => expect(finish).toBeTruthy());
    expect(screen.queryByText('Password changed')).toBeNull();
    finish();
    await screen.findByText('Password changed');
  });

  it('checks the two entries before sending anything', () => {
    server({});
    show(<ResetPassword />);
    choose('short');
    press('Save new password');
    expect(screen.getByRole('alert').textContent).toMatch(/at least 8/);
    type('New password', 'long-enough-1');
    press('Save new password');
    expect(screen.getByRole('alert').textContent).toMatch(/not the same/);
    expect(sent).toEqual([]);
  });

  it('asks for the authenticator when the server wants it, and takes a backup code', async () => {
    server({ [CONFIRM]: [
      [403, { code: 'RESET_TOTP_REQUIRED', message: 'Enter your authenticator code or a backup code.' }],
      [403, { code: 'RESET_TOTP_DENIED', message: 'That code is not right.' }],
      [200, { success: true }],
    ] });
    show(<ResetPassword />);
    choose();
    press('Save new password');
    await screen.findByLabelText('Authenticator code');
    expect(screen.queryByRole('alert')).toBeNull();
    type('Authenticator code', '000000');
    press('Save new password');
    await screen.findByText('That code is not right.');
    type('Authenticator code', 'K7M2Q-9XR4T');
    press('Save new password');
    await screen.findByText('Password changed');
    expect(bodies(CONFIRM).at(-1)).toEqual({ token: TOKEN, newPassword: 'a-new-one-1', totpToken: 'K7M2Q-9XR4T' });
  });

  it('one that is over offers a new one', async () => {
    server({ [CONFIRM]: [400, { code: 'RESET_INVALID', message: 'That link or code is wrong, was used or is too old.' }], [OPTIONS]: [200, { email: true, text: false }] });
    show(<ResetPassword />);
    choose();
    press('Save new password');
    await screen.findByText(/was used or is too old/);
    expect(screen.queryByLabelText('New password')).toBeNull();
    press('Ask for a new link');
    await screen.findByLabelText('Email address');
  });

  it('opens whoever is signed in, and while the session is still loading', async () => {
    server({});
    for (const state of [{ loading: true }, { authed: true, bizProfile: { id: 'b' } }, { authed: false }]) {
      show(<AuthContext.Provider value={state}><MemoryRouter initialEntries={['/reset-password']}><AppRoutes /></MemoryRouter></AuthContext.Provider>);
      await screen.findByText('Reset your password');
      cleanup();
    }
  });
});

describe('backup codes in Settings', () => {
  const TEN = Array.from({ length: 10 }, (_, i) => `AAAA${i}-BBBBB`);

  it('makes a set from a fresh code, shows it once, and lets the person copy it', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    server({
      [`GET ${CODES}`]: [200, { success: true, authenticatorOn: true, left: 0, total: 10 }],
      [`POST ${CODES}`]: [[400, { message: 'That code is not right.' }], [201, { success: true, backupCodes: TEN }]],
    });
    show(<BackupCodes />);
    fireEvent.click(await screen.findByRole('button', { name: 'Make backup codes' }));
    type('Code from your authenticator app', '111111');
    press('Make codes');
    await screen.findByText('That code is not right.');
    expect(screen.queryByTestId('backup-codes-once')).toBeNull();
    type('Code from your authenticator app', '222222');
    press('Make codes');
    await screen.findByTestId('backup-codes-once');
    for (const code of TEN) expect(screen.getByText(code)).toBeTruthy();
    expect(bodies(`POST ${CODES}`)).toEqual([{ token: '111111' }, { token: '222222' }]);
    press('Copy');
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(TEN.join('\n')));
    press('I have kept them');
    expect(screen.queryByText(TEN[0])).toBeNull();
  });

  it('says how many are left, and to make new ones when few are', async () => {
    server({ [`GET ${CODES}`]: [200, { success: true, authenticatorOn: true, left: 2, total: 10 }] });
    show(<BackupCodes />);
    await screen.findByText(/You have 2 left\..*Make new ones soon\./);
  });

  it('shows nothing from an older server, and a failed load is not shown as none', async () => {
    server({});
    const { container } = show(<BackupCodes />);
    await waitFor(() => expect(container.textContent).toBe(''));
    cleanup();
    server({ [`GET ${CODES}`]: [500, { message: 'x' }] });
    show(<BackupCodes />);
    await screen.findByTestId('backup-codes-failed');
    expect(screen.queryByText(/You have none/)).toBeNull();
  });
});

it('the code question at sign-in takes a backup code', async () => {
  const login = vi.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'SSO_TOTP_REQUIRED', statusCode: 403 })).mockResolvedValueOnce({});
  render(<MemoryRouter><AuthContext.Provider value={{ login, loginWithProvider: vi.fn() }}><Login /></AuthContext.Provider></MemoryRouter>);
  type('Email address', 'ama@example.com');
  type('Password', 'a-long-one');
  press('Sign in');
  const code = await screen.findByLabelText('Authenticator code');
  expect(code.getAttribute('inputmode')).toBeNull();
  expect(screen.getByText(/backup codes/)).toBeTruthy();
  type('Authenticator code', 'k7m2q 9xr4t');
  press('Continue');
  await waitFor(() => expect(login).toHaveBeenLastCalledWith('ama@example.com', 'a-long-one', 'k7m2q 9xr4t'));
});
