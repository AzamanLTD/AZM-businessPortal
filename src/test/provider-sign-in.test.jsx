// Signing in to the portal with Google or Apple, and a first password for the
// people who joined that way. The provider's own window is stood in for; what
// the pages send to our server and do with its answers is the real thing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const popup = vi.hoisted(() => vi.fn());
const made = vi.hoisted(() => ({ signOut: vi.fn(async () => {}), persistence: null }));
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  initializeAuth: (app, options) => { made.persistence = options.persistence; return {}; },
  inMemoryPersistence: 'memory',
  browserPopupRedirectResolver: 'popup',
  GoogleAuthProvider: class { id = 'google'; setCustomParameters() {} },
  OAuthProvider: class { constructor(id) { this.id = id; } addScope() {} },
  signInWithPopup: (auth, way) => popup(way.id),
  signOut: made.signOut,
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));

import { AuthContext } from '@/lib/AuthContext';
import { auth, security } from '@/lib/api';
import { getAccessToken, setAccessToken } from '@/lib/apiCore';
import { askProvider, offeredProviders } from '@/lib/providerSignIn';
import { toast } from '@/lib/toast';
import Login from '@/pages/Login';
import SignIn from '@/pages/settings/SignIn';

const signedIn = (idToken = 'proof-1') => ({ user: { getIdToken: async () => idToken } });
const refused = (code, statusCode = 403, message = code) => Object.assign(new Error(message), { code, statusCode });
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });

function configure(providers) {
  for (const k of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'APP_ID']) vi.stubEnv(`VITE_FIREBASE_${k}`, 'public-value');
  if (providers) vi.stubEnv('VITE_SSO_PROVIDERS', providers);
}
beforeEach(() => { popup.mockReset().mockResolvedValue(signedIn()); made.signOut.mockClear(); toast.go.mockClear(); toast.stop.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); setAccessToken(null); });

describe('which buttons are offered', () => {
  it('none without the Firebase values, Google with them, Apple only when named', () => {
    for (const k of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'APP_ID']) vi.stubEnv(`VITE_FIREBASE_${k}`, '');
    expect(offeredProviders()).toEqual([]);
    configure();
    expect(offeredProviders()).toEqual(['google']);
    configure('google, apple');
    expect(offeredProviders()).toEqual(['google', 'apple']);
  });
});

describe('the provider window', () => {
  beforeEach(() => configure('google,apple'));
  it('gives the proof and keeps nothing in the browser', async () => {
    expect(await askProvider('apple')).toBe('proof-1');
    expect(popup).toHaveBeenCalledWith('apple.com');
    expect(made.persistence).toBe('memory');
    expect(made.signOut).toHaveBeenCalled();
  });
  it('is quiet when the person closes it and plain when the browser blocks it', async () => {
    popup.mockRejectedValueOnce({ code: 'auth/popup-closed-by-user' });
    expect(await askProvider('google')).toBeNull();
    popup.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    await expect(askProvider('google')).rejects.toThrow(/Allow pop-ups/);
  });
});

function login({ loginWithProvider = vi.fn(async () => ({})), login: byEmail = vi.fn() } = {}) {
  render(<MemoryRouter><AuthContext.Provider value={{ login: byEmail, loginWithProvider }}><Login /></AuthContext.Provider></MemoryRouter>);
  return loginWithProvider;
}
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('the sign-in page', () => {
  it('makes no promise the product does not keep, and says what to do without a password', () => {
    for (const k of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'APP_ID']) vi.stubEnv(`VITE_FIREBASE_${k}`, '');
    login();
    expect(document.body.textContent).not.toMatch(/escrow|most trusted|P2P|account manager|moment a customer pays/i);
    expect(screen.queryByRole('button', { name: /Continue with/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Forgot your password?' }).getAttribute('href')).toBe('/reset-password');
  });

  it('sends the proof to the server', async () => {
    configure();
    const sent = login();
    press('Continue with Google');
    await waitFor(() => expect(sent).toHaveBeenCalledWith({ provider: 'google', idToken: 'proof-1' }));
  });

  it('asks for the password and code the server wants, and keeps asking after a wrong one', async () => {
    configure();
    const sent = login({
      loginWithProvider: vi.fn()
        .mockRejectedValueOnce(refused('SSO_LINK_AND_TOTP_REQUIRED', 409))
        .mockRejectedValueOnce(refused('SSO_LINK_DENIED', 403, 'That did not match.'))
        .mockResolvedValueOnce({}),
    });
    press('Continue with Google');
    for (const word of ['wrong', 'right']) {
      fireEvent.change(await screen.findByLabelText('Azaman password'), { target: { value: word } });
      fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '123456' } });
      press('Continue');
      if (word === 'wrong') await screen.findByText('That did not match.');
    }
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(3));
    expect(sent).toHaveBeenLastCalledWith({ provider: 'google', idToken: 'proof-1', password: 'right', totpToken: '123456' });
    expect(popup).toHaveBeenCalledTimes(1);
  });

  it('says so when no account uses it, and when the server has no such route yet', async () => {
    configure();
    login({ loginWithProvider: vi.fn().mockRejectedValueOnce(refused('SSO_NO_ACCOUNT', 404)).mockRejectedValueOnce(refused(undefined, 404, 'Not Found')) });
    press('Continue with Google');
    await screen.findByText(/Create your account in the Azaman app first/);
    press('Continue with Google');
    await screen.findByText(/not ready yet/);
  });
});

describe('email and password on an account with an authenticator', () => {
  const submit = async () => {
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ama@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-long-one' } });
    press('Sign in');
    return screen.findByLabelText('Authenticator code');
  };

  it('asks for the code and sends the same email and password with it', async () => {
    const byEmail = vi.fn().mockRejectedValueOnce(refused('SSO_TOTP_REQUIRED')).mockResolvedValueOnce({});
    login({ login: byEmail });
    fireEvent.change(await submit(), { target: { value: ' 123456 ' } });
    expect(byEmail).toHaveBeenLastCalledWith('ama@example.com', 'a-long-one');
    expect(screen.queryByLabelText('Azaman password')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull(); // being asked is not an error
    press('Continue');
    await waitFor(() => expect(byEmail).toHaveBeenLastCalledWith('ama@example.com', 'a-long-one', '123456'));
  });

  it('keeps asking after a wrong code, and starts again when the account is locked', async () => {
    const byEmail = vi.fn()
      .mockRejectedValueOnce(refused('SSO_TOTP_REQUIRED'))
      .mockRejectedValueOnce(refused('SSO_TOTP_DENIED', 403, 'Use a fresh authenticator code and try again.'))
      .mockRejectedValueOnce(refused(undefined, 423, 'Account temporarily locked.'));
    login({ login: byEmail });
    fireEvent.change(await submit(), { target: { value: '111111' } });
    press('Continue');
    await screen.findByText(/Use a fresh authenticator code/);
    expect(screen.getByLabelText('Authenticator code').value).toBe('');
    fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '222222' } });
    press('Continue');
    await screen.findByText('Account temporarily locked.');
    expect(screen.getByLabelText('Email address').value).toBe('ama@example.com');
    expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  });

  it('says what the server said when the password is wrong', async () => {
    login({ login: vi.fn().mockRejectedValueOnce(refused(undefined, 401, 'Invalid email or password')) });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ama@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope' } });
    press('Sign in');
    await screen.findByText('Invalid email or password');
    expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  });
});

describe('what goes to the server', () => {
  it('email and password: the code only when there is one', async () => {
    const fetch = vi.fn(async () => answer(200, { success: true, accessToken: 'token-a', user: { id: 1 } }));
    vi.stubGlobal('fetch', fetch);
    await auth.login('ama@example.com', 'a-long-one');
    await auth.login('ama@example.com', 'a-long-one', '123456');
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
      { email: 'ama@example.com', password: 'a-long-one' },
      { email: 'ama@example.com', password: 'a-long-one', totpToken: '123456' },
    ]);
  });

  it('sign-in: names the portal and keeps the session it answers', async () => {
    const fetch = vi.fn(async () => answer(200, { success: true, accessToken: 'token-a', user: { id: 1 } }));
    vi.stubGlobal('fetch', fetch);
    await auth.sso({ provider: 'google', idToken: 'proof-1' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toMatch(/\/api\/auth\/business-session\/sso$/);
    expect(init.headers.get('x-auth-client')).toBe('business-portal');
    expect(JSON.parse(init.body)).toEqual({ provider: 'google', idToken: 'proof-1' });
    expect(getAccessToken()).toBe('token-a');
  });

  it('password: takes the new session; a refused confirmation does not sign the person out', async () => {
    setAccessToken('token-a');
    const fetch = vi.fn()
      .mockResolvedValueOnce(answer(401, { code: 'REAUTH_STALE', message: 'Sign in again to confirm.' }))
      .mockResolvedValueOnce(answer(200, { success: true, accessToken: 'token-b' }));
    vi.stubGlobal('fetch', fetch);
    const body = { newPassword: 'a-long-one', provider: 'google', idToken: 'proof-1' };
    await expect(security.setPassword(body)).rejects.toMatchObject({ code: 'REAUTH_STALE' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBe('token-a');
    await security.setPassword(body);
    expect(getAccessToken()).toBe('token-b');
  });
});

describe('Settings, Sign-in', () => {
  const JOINED = { success: true, email: 'ama@example.com', hasPassword: false, google: true, apple: false, canSetPassword: true };
  const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SignIn /></QueryClientProvider>);
  afterEach(() => vi.restoreAllMocks());

  it('sets a first password only with a fresh sign-in and two equal entries', async () => {
    configure('google,apple');
    vi.spyOn(security, 'signInMethods').mockResolvedValue(JOINED);
    const save = vi.spyOn(security, 'setPassword').mockResolvedValue({ success: true, accessToken: 't' });
    mount();
    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'a-long-one' } });
    fireEvent.change(screen.getByLabelText('New password again'), { target: { value: 'another-one' } });
    press('Continue with Google');
    expect(popup).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Continue with Apple' })).toBeNull(); // not linked to this account
    fireEvent.change(screen.getByLabelText('New password again'), { target: { value: 'a-long-one' } });
    press('Continue with Google');
    await waitFor(() => expect(save).toHaveBeenCalledWith({ newPassword: 'a-long-one', provider: 'google', idToken: 'proof-1' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalled());
  });

  it('claims nothing when the window is closed', async () => {
    configure();
    vi.spyOn(security, 'signInMethods').mockResolvedValue(JOINED);
    const save = vi.spyOn(security, 'setPassword');
    popup.mockRejectedValue({ code: 'auth/popup-closed-by-user' });
    mount();
    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'a-long-one' } });
    fireEvent.change(screen.getByLabelText('New password again'), { target: { value: 'a-long-one' } });
    press('Continue with Google');
    await waitFor(() => expect(popup).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue with Google' }).disabled).toBe(false));
    expect(save).not.toHaveBeenCalled();
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('offers no password form to an account that has one or is guarded by an authenticator', async () => {
    configure();
    const methods = vi.spyOn(security, 'signInMethods').mockResolvedValue({ ...JOINED, hasPassword: true, canSetPassword: false });
    mount();
    await screen.findByText(/Change your password in the Azaman app/);
    cleanup();
    methods.mockResolvedValue({ ...JOINED, canSetPassword: false });
    mount();
    await screen.findByText(/protected by an authenticator code/);
    expect(screen.queryByLabelText('New password')).toBeNull();
  });
});
